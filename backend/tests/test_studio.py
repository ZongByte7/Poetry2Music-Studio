import io
import json
import struct
import wave
import zipfile
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import select

from app.ace import AceStep, Progress, asset_path, playback_fixture
from app.config import Settings
from app.db import Job, Version
from app.main import create_app
from app.plans import compile_plan
from app.providers import ChatPlanner, ServiceError
from app.schemas import Literature, Plan
from app.wavfile import inspect_wave

POEM = {"title": "静夜思", "author": "李白", "dynasty": "唐", "original_text": "床前明月光，疑是地上霜。\n举头望明月，低头思故乡。"}
SOURCE = {"poem": POEM, "user_requirements": {"music_style": "民谣", "instruments": ["古琴"]}}


@pytest.fixture
def studio(tmp_path):
    settings = Settings(_env_file=None, studio_data_dir=tmp_path, llm_provider="mock", ace_step_mode="mock",
                        llm_api_key=SecretStr("private-test-value"), ace_step_api_key=SecretStr("private-ace-value"))
    app = create_app(settings, run_worker=False)
    with TestClient(app) as c:
        yield c, app, settings


def post(c, path, body=None):
    r = c.post(path, json=body)
    assert r.is_success, r.text
    return r.json()


def test_planner_key_file_takes_precedence_and_stays_private(tmp_path):
    key_file = tmp_path / "key.txt"
    key_file.write_text("file-only-test-secret\n", encoding="utf-8-sig")
    settings = Settings(_env_file=None, llm_api_key_file=str(key_file), llm_api_key=SecretStr("other-test-secret"),
                        studio_data_dir=tmp_path, llm_model="gpt-4o", ace_step_enabled=False)
    assert settings.llm_api_key.get_secret_value() == "file-only-test-secret"
    with TestClient(create_app(settings, run_worker=False)) as client:
        response = client.get("/api/services")
        assert response.json()["llm_model"] == "gpt-4o"
        assert "test-secret" not in response.text and str(key_file) not in response.text
    key_file.unlink()
    assert Settings(_env_file=None, llm_provider="mock", llm_api_key_file=str(key_file)).mock_llm
    unavailable = Settings(_env_file=None, llm_api_key_file=str(key_file), llm_api_key=SecretStr("other-test-secret"))
    assert unavailable.mock_llm and "LLM_API_KEY_FILE" in unavailable.key_notice
    key_file.write_text("first\nsecond", encoding="utf-8")
    malformed = Settings(_env_file=None, llm_api_key_file=str(key_file))
    assert malformed.mock_llm and "一行" in malformed.key_notice


def initial(c, source=SOURCE):
    p = post(c, "/api/projects", source)
    root = "/api/projects/" + p["id"]
    p = post(c, root + "/analyze")
    return root, p


def confirm(c, root, p):
    return post(c, root + "/confirm", {"version_id": p["head"]})


def tick(app, n=2):
    for _ in range(n):
        app.state.worker.tick()


def test_duration_change_and_legacy_recording(studio):
    c, app, _ = studio
    notes = "前奏15秒。音轨长度控制在15秒内。"
    root, short = initial(c, {"poem": POEM, "user_requirements": {"audio_duration": 15, "other_requirements": notes}})
    old = confirm(c, root, short)
    edited = post(c, root + "/edit", {"version_id": old["head"], "locked_fields": ["music_plan.production_notes"],
                                     "changes": [{"path": "generation_spec.audio_duration", "value": 180}]})
    new = confirm(c, root, edited)
    payload = new["current"]["note"]["payload"]
    assert payload["audio_duration"] == 180
    assert "前奏15秒。音轨长度控制在180秒内" in payload["prompt"]
    assert new["current"]["plan"]["music_plan"]["production_notes"] == notes
    assert c.get(root + "/versions/" + old["head"]).json()["note"]["payload"]["audio_duration"] == 15

    # A recording made before this fix must still show the exact submission in its archive.
    with app.state.sessions.begin() as db:
        version = db.get(Version, new["head"])
        spec = version.plan["generation_spec"]
        archived = spec["caption"].replace("控制在180秒", "控制在15秒")
        version.plan = {**version.plan, "generation_spec": {**spec, "caption": archived}}
        version.note = {**version.note, "payload": {**payload, "prompt": archived}}
    legacy = c.get(root).json()["current"]
    assert legacy["display_caption"] == payload["prompt"]
    assert legacy["plan"]["generation_spec"]["caption"] == legacy["note"]["payload"]["prompt"] == archived
    repeated = post(c, root + "/generate", {"version_id": new["head"]})
    assert repeated["jobs"][0]["payload"] == legacy["note"]["payload"]


def test_unanswered_health_check_distinguishes_running_job(studio, monkeypatch):
    c, app, settings = studio
    root, project = initial(c)
    confirmed = confirm(c, root, project)
    settings.ace_step_mode = "local"
    def unavailable():
        raise ServiceError("检查超时")
    monkeypatch.setattr(app.state.worker.ace, "health", unavailable)
    queued = post(c, root + "/generate", {"version_id": confirmed["head"]})
    assert c.get("/api/services").json()["ace_busy"] is False
    with app.state.sessions.begin() as db:
        db.get(Job, queued["jobs"][0]["id"]).state = "RUNNING"
    status = c.get("/api/services").json()
    assert status["ace_online"] is False and status["ace_busy"] is True
    with app.state.sessions.begin() as db:
        db.get(Job, queued["jobs"][0]["id"]).state = "FAILED"
    assert c.get("/api/services").json()["ace_busy"] is False


def test_full_loop_history_export_and_restart(studio):
    c, app, settings = studio
    root, p = initial(c)
    start = p["head"]
    assert p["state"] == "PLAN_READY" and p["current"]["note"]["mode"] == "mock"
    assert c.post(root+"/generate", json={"version_id": start}).status_code == 409
    p = post(c, root+"/edit", {"version_id":start, "changes":[{"path":"music_plan.bpm","value":87}],
                               "locked_fields":["music_plan.bpm"]})
    edited = p["head"]
    assert p["current"]["plan"]["field_provenance"]["music_plan.bpm"] == "user"
    p = post(c, root+"/revise", {"version_id":edited, "instruction":"速度 100 BPM，情绪温柔，配器古筝和钢琴"})
    plan = Plan.model_validate(p["current"]["plan"])
    assert plan.music_plan.bpm == 87 and plan.music_plan.instruments == ["古筝", "钢琴"]
    assert plan.lyrics_plan.singing_lyrics == POEM["original_text"] == plan.generation_spec.lyrics
    assert p["current"]["note"]["skipped"] == ["music_plan.bpm"]
    assert any(x["path"] == "music_plan.instruments" for x in p["current"]["note"]["diff"])
    assert p["current"]["note"]["conflicts"]
    revised = p["head"]
    assert c.post(root+"/confirm", json={"version_id":edited}).status_code == 409
    p = post(c, root+"/restore", {"version_id":revised,"target_id":start})
    assert p["current"]["plan"]["music_plan"]["bpm"] == 68
    p = post(c, root+"/restore", {"version_id":p["head"],"target_id":revised})
    p = confirm(c,root,p)
    frozen = p["head"]
    p = post(c,root+"/generate",{"version_id":frozen})
    assert p["state"] == "GENERATING" and p["jobs"][0]["state"] == "QUEUED"
    assert c.post(root+"/generate",json={"version_id":frozen}).status_code == 409
    tick(app,1)
    assert c.get(root).json()["jobs"][0]["state"] == "RUNNING"
    tick(app,1)
    p = c.get(root).json()
    job = p["jobs"][0]
    assert p["state"] == "COMPLETED" and job["mode"] == "mock" and job["version_id"] == frozen
    audio = c.get("/api/assets/"+job["asset_id"]+"?download=true")
    assert "mock-tone" in audio.headers["Content-Disposition"]
    with wave.open(io.BytesIO(audio.content)) as w:
        assert w.getnframes()/w.getframerate() == 2
    ranged = c.get("/api/assets/"+job["asset_id"],headers={"Range":"bytes=0-11"})
    assert ranged.status_code == 206 and ranged.content == audio.content[:12]
    for with_audio in (False, True):
        out = c.get(root+"/export",params={"audio":with_audio})
        with zipfile.ZipFile(io.BytesIO(out.content)) as z:
            assert len(z.namelist()) == (2 if with_audio else 1)
            assert json.loads(z.read("project.json"))["current"]["plan"] == p["current"]["plan"]
    with TestClient(create_app(settings, run_worker=False)) as restarted:
        assert restarted.get(root).json()["jobs"] == p["jobs"]
    p2 = post(c, root+"/generate", {"version_id":frozen})
    assert len(p2["jobs"]) == 2
    tick(app)
    assert c.get(root+"/versions/"+frozen).json()["plan"] == p["current"]["plan"]
    assert c.delete(root).status_code == 204
    assert c.get("/api/assets/"+job["asset_id"]).status_code == 404
    assert not list((settings.directory/"audio").glob("*.wav"))


def test_validation_path_and_secrets(studio):
    c,_,settings=studio
    assert c.post("/api/projects",json={"poem":{**POEM,"original_text":" "}}).status_code == 422
    root,p=initial(c)
    for path,value in (("poem.original_text","篡改"),("music_plan.bpm","99"),("music_plan.bpm",1000),
                       ("lyrics_plan.additions",["新句"]),("generation_spec.audio_duration",-1)):
        assert c.post(root+"/edit",json={"version_id":p["head"],"changes":[{"path":path,"value":value}],"locked_fields":[]}).status_code == 422
    assert c.get(root).json()["head"] == p["head"]
    public=c.get("/api/services").text+c.get(root).text
    assert "private-test-value" not in public and "private-ace-value" not in public
    assert c.get("/api/assets/nonexistent").status_code == 404
    with pytest.raises(ServiceError):
        asset_path(settings.directory, "../secrets.wav")
    with pytest.raises(ValidationError):
        Plan.model_validate({**p["current"]["plan"],"unknown":None})


def test_expansion_and_revoke(studio):
    c,_,_=studio
    root,p=initial(c)
    p=post(c,root+"/edit",{"version_id":p["head"],"changes":[{"path":"lyrics_plan.lyrics_mode","value":"expand"},
         {"path":"lyrics_plan.additions","value":["一缕月光落在窗前"]}],"locked_fields":[]})
    lyric=p["current"]["plan"]["lyrics_plan"]
    assert lyric["singing_lyrics"] == POEM["original_text"]+"\n\n一缕月光落在窗前"
    p=post(c,root+"/edit",{"version_id":p["head"],"changes":[{"path":"lyrics_plan.lyrics_mode","value":"verbatim"}],"locked_fields":[]})
    assert p["current"]["plan"]["lyrics_plan"]["singing_lyrics"] == POEM["original_text"]


def test_blind_trials_share_controls_and_gate_reveal(studio):
    c,app,_=studio
    root,p=initial(c)
    p=confirm(c,root,p)
    assert c.get(root+"/study-preview").status_code == 409
    p=post(c,root+"/revise",{"version_id":p["head"],"instruction":"温柔一些，钢琴与古筝"})
    p=confirm(c,root,p)
    preview=c.get(root+"/study-preview").json()
    assert [x["condition"] for x in preview] == list("ABC")
    exp=post(c,root+"/studies",{"version_id":p["head"]})
    route="/api/studies/"+exp["id"]
    assert c.get(route+"/export").status_code == 409
    assert not any("condition" in s for s in exp["samples"])
    assert not c.get(root).json()["jobs"]
    tick(app,6)
    for i,s in enumerate(exp["samples"]):
        assert c.put(route+"/ratings/"+s["code"],json={"scores":[6]*5}).status_code == 422
        d=c.put(route+"/ratings/"+s["code"],json={"scores":[3,2,5,4,1]}).json()
        assert d["revealed"] == (i==2)
    assert c.put(route+"/ratings/"+s["code"],json={"scores":[4]*5}).status_code == 409
    records=c.get(route+"/export?format=json").json()
    assert sorted(r["condition"] for r in records) == list("ABC")
    assert all(r["evidence"]=="workflow_only" for r in records)
    assert len({r["job"]["payload"]["prompt"] for r in records}) == 3
    controls=[{k:v for k,v in r["job"]["payload"].items() if k!="prompt"} for r in records]
    assert controls[0]==controls[1]==controls[2]
    assert "诗意契合度" in c.get(route+"/export?format=csv").text


def test_service_failure_timeout_and_retry(studio):
    c,app,settings=studio
    root,p=initial(c)
    p=confirm(c,root,p)
    settings.ace_step_mode="local"
    app.state.worker.ace.client.close()
    def offline(request): raise httpx.ConnectError("offline",request=request)
    app.state.worker.ace=AceStep(settings,httpx.MockTransport(offline))
    post(c,root+"/generate",{"version_id":p["head"]})
    tick(app,1)
    d=c.get(root).json()
    assert d["state"]=="FAILED" and not d["jobs"][0]["asset_id"] and d["head"]==p["head"]
    settings.ace_step_mode="mock"
    post(c,root+"/generate",{"version_id":p["head"]})
    tick(app,1)
    with app.state.sessions.begin() as db:
        j=db.scalar(select(Job).where(Job.state=="RUNNING"))
        j.started=(datetime.now(timezone.utc)-timedelta(hours=2)).isoformat()
    tick(app,1)
    assert "超时" in c.get(root).json()["jobs"][0]["error"]
    post(c,root+"/generate",{"version_id":p["head"]})
    tick(app)
    assert c.get(root).json()["state"]=="COMPLETED"


def test_openai_compatible_fallback_and_bounded_retry(studio):
    c,_,settings=studio
    _,p=initial(c)
    settings.llm_base_url="https://provider.invalid/v1"
    settings.llm_model="test-planner"
    settings.llm_json_mode="json_schema"
    requests=[]
    def serve(req):
        requests.append(json.loads(req.content))
        assert req.url.path=="/v1/chat/completions"
        if len(requests)==1:return httpx.Response(400,json={"error":{"message":"response_format unsupported"}})
        if len(requests)==2:return httpx.Response(429)
        return httpx.Response(200,json={"choices":[{"message":{"content":json.dumps(p["current"]["plan"]["literary_analysis"])}}]})
    planner=ChatPlanner(settings,httpx.MockTransport(serve))
    result=planner.request("poetry_analysis",SOURCE,Literature)
    assert result.summary and "response_format" in requests[0] and "response_format" not in requests[1]
    settings.llm_max_retries=0
    planner.transport=httpx.MockTransport(lambda _:httpx.Response(401,text="private-test-value"))
    with pytest.raises(ServiceError) as error:planner.request("poetry_analysis",SOURCE,Literature)
    assert "401" in str(error.value) and "private-test-value" not in str(error.value)


def test_ace_http_contract_and_audio(studio,tmp_path):
    c,_,settings=studio
    _,p=initial(c)
    payload=compile_plan(Plan.model_validate(p["current"]["plan"]))
    assert payload["lyrics"]==POEM["original_text"] and payload["time_signature"]=="3"
    wav=tmp_path/"fixture.wav"
    playback_fixture(wav)
    polls=[]
    def respond(req):
        path=req.url.path
        assert req.headers["Authorization"]=="Bearer private-ace-value"
        if path=="/openapi.json":
            return httpx.Response(200,json={"paths":{"/release_task":{"post":{}},"/query_result":{"post":{}},"/v1/audio":{"get":{}}}})
        if path=="/health":data={"status":"ok","version":"1.0"}
        elif path=="/release_task":
            assert json.loads(req.content)==payload
            data={"task_id":"remote-1"}
        elif path=="/query_result":
            assert json.loads(req.content)=={"task_id_list":["remote-1"]}
            data=([{"task_id":"remote-1","status":0,"result":json.dumps([{"progress":0.42,"stage":"sampling"}])}]
                  if not polls else [{"task_id":"remote-1","status":1,"result":json.dumps([{"status":1,"file":"/v1/audio?path=abc.wav"}])}])
            polls.append(True)
        elif path=="/v1/audio":
            assert req.url.params["path"]=="abc.wav"
            return httpx.Response(200,content=wav.read_bytes())
        else:raise AssertionError(path)
        return httpx.Response(200,json={"code":200,"data":data})
    adapter=AceStep(settings,httpx.MockTransport(respond))
    remote, api_version=adapter.submit(payload)
    assert api_version=="1.0"
    assert adapter.result(remote)==Progress(0.42,"sampling")
    out=tmp_path/"result.wav"
    adapter.download(adapter.result(remote)["file"],out)
    assert out.read_bytes()==wav.read_bytes()
    for invalid in ("https://foreign.invalid/v1/audio?path=abc","/private?path=abc"):
        with pytest.raises(ServiceError):adapter.download(invalid,out)
    adapter.client.close()


def test_cold_model_poll_and_restart_do_not_resubmit(studio):
    c,app,settings=studio
    from app.ace import TemporaryServiceError
    class ColdModel:
        submissions = 0
        polls = 0

        def submit(self, payload):
            self.submissions += 1
            return "known-remote-id", "1.0"

        def result(self, remote_id):
            assert remote_id == "known-remote-id"
            self.polls += 1
            if self.polls == 1:
                raise TemporaryServiceError("模型加载中")
            return {"file": "/v1/audio?path=fixture.wav", "dit_model": "contract-fixture"}

        def download(self, location, target):
            playback_fixture(target)

    remote = ColdModel()
    app.state.worker.ace = remote
    settings.ace_step_mode = "local"
    root,p=initial(c)
    p=confirm(c,root,p)
    post(c,root+"/generate",{"version_id":p["head"]})
    tick(app,2)
    assert c.get(root).json()["jobs"][0]["state"] == "RUNNING"
    other=create_app(settings, run_worker=False)
    with TestClient(other) as restarted:
        other.state.worker.ace=remote
        tick(other,1)
        job=restarted.get(root).json()["jobs"][0]
        assert job["state"]=="COMPLETED" and job["result"]["api_version"]=="1.0"
        assert remote.submissions==1


def test_float_wav_and_incomplete_download():
    fmt = struct.pack("<HHIIHH", 3, 1, 16000, 64000, 4, 32)
    data = struct.pack("<ff", 0.0, 0.25)
    chunks = b"fmt " + struct.pack("<I",len(fmt)) + fmt + b"data" + struct.pack("<I",len(data)) + data
    wav = b"RIFF" + struct.pack("<I",len(chunks)+4) + b"WAVE" + chunks
    info = inspect_wave(io.BytesIO(wav))
    assert info.codec == 3 and info.seconds == 2/16000
    with pytest.raises(ValueError):
        inspect_wave(io.BytesIO(wav[:-1]))
    with pytest.raises(ValueError):
        inspect_wave(io.BytesIO(b"RIFF" + struct.pack("<I", 4) + b"WAVE"))


def test_producer_has_distinct_chat_and_single_summary_requests(tmp_path):
    from app.providers import MockPlanner
    from app.studio_schemas import ProducerReply

    config = Settings(_env_file=None, studio_data_dir=tmp_path, llm_model="test-producer",
                      llm_base_url="http://planner.test/v1", llm_api_key=SecretStr("fixture"), ace_step_mode="mock")
    calls = []
    def respond(request):
        system, user = json.loads(request.content)["messages"]
        context = json.loads(user["content"])
        if "readyToPlan" in system["content"]:
            calls.append("chat")
            output = {"reply": "先让古琴应答诗的末句，再让人声进入。", "readyToPlan": True}
        else:
            calls.append("plan")
            output = MockPlanner().summarize(context).model_dump()
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(output, ensure_ascii=False)}}]})

    planner = ChatPlanner(config, httpx.MockTransport(respond))
    with TestClient(create_app(config, planner=planner, run_worker=False)) as c:
        draft = post(c, "/api/studio", {"text": "《静夜思》"})
        path = "/api/studio/" + draft["id"]
        reply = post(c, path + "/chat", {"revision": 0})
        assert set(reply) == {"reply", "readyToPlan", "revision"} and reply["readyToPlan"]
        assert calls == ["chat"] and c.get(path).json()["arrangement"] is None
        assert c.post(path + "/plan", json={"revision": 0}).status_code == 409
        summary = post(c, path + "/plan", {"revision": reply["revision"]})
        assert summary["arrangement"]["poem"]["author"] == "李白"
        sheet = {**summary["arrangement"], "lyrics": "月光照故乡。", "steps": 11, "seed": 0}
        repeated = post(c, path + "/plan", {"revision": summary["revision"], "arrangement": sheet})
        assert repeated["arrangement"] == sheet and calls == ["chat", "plan"]
    for structured in ('{"seed":1}', '风格：民谣\n配器：古琴'):
        with pytest.raises(ValidationError):
            ProducerReply(reply=structured, readyToPlan=True)


def test_studio_cancel_requires_model_acknowledgement_and_keeps_snapshot(studio):
    c, app, settings = studio
    draft = post(c, "/api/studio", {"text": "《江雪》"})
    path = "/api/studio/" + draft["id"]
    summary = post(c, path + "/plan", {"revision": 0})
    sheet = {**summary["arrangement"], "lyrics": "孤舟入梦", "seed": 42}
    submit = {"revision": summary["revision"], "arrangement": sheet}
    first = post(c, path + "/takes", submit)
    job = path + "/takes/" + first["take"]["id"]
    assert c.post(path + "/takes", json=submit).status_code == 409
    assert c.put(job + "/save").status_code == 409
    assert post(c, job + "/cancel")["state"] == "CANCELLED"
    tick(app, 2)
    assert c.get(job).json()["asset_id"] is None

    class Model:
        offline = True
        def submit(self, payload):
            assert payload["seed"] == 42
            return "local-test-id", "fixture"
        def cancel(self, task_id):
            assert task_id == "local-test-id"
            if self.offline:
                raise ServiceError("连接中断")

    model = Model()
    settings.ace_step_mode = "local"
    app.state.worker.ace = model
    second = post(c, path + "/takes", {**submit, "revision": first["session"]["revision"]})
    job = path + "/takes/" + second["take"]["id"]
    tick(app, 1)
    assert c.post(job + "/cancel").status_code == 502
    assert c.get(job).json()["state"] == "RUNNING"
    model.offline = False
    cancelled = post(c, job + "/cancel")
    assert cancelled["state"] == "CANCELLED" and cancelled["arrangement"] == sheet
    assert post(c, job + "/cancel")["state"] == "CANCELLED"
    assert c.get("/api/projects").json() == []


def test_studio_study_uses_the_selected_recording_after_a_remake(studio):
    c, app, _ = studio
    draft = post(c, "/api/studio", {"text": "《江雪》"})
    path = "/api/studio/" + draft["id"]
    project = "/api/projects/" + draft["id"]
    plan = post(c, path + "/plan", {"revision": 0})
    sheet = plan["arrangement"]
    sheet["poem"]["title"] = "寒江初录"
    sheet["lyrics"] = "孤舟入梦"
    first = post(c, path + "/takes", {"revision": plan["revision"], "arrangement": sheet})
    tick(app, 2)
    frozen = {"version_id": first["take"]["version_id"]}
    sheet["poem"]["title"] = "寒江再录"
    sheet["audio_duration"] = 120
    second = post(c, path + "/takes", {"revision": first["session"]["revision"], "arrangement": sheet})
    tick(app, 2)
    preview = post(c, project + "/study-preview", frozen)
    assert all(row["payload"]["lyrics"] == sheet["poem"]["original_text"] for row in preview)
    long_preview = post(c, project + "/study-preview", {"version_id": second["take"]["version_id"]})
    long_scores = {row["payload"]["lyrics"] for row in long_preview}
    assert len(long_scores) == 1
    score = long_scores.pop()
    words = "".join(line for line in score.splitlines() if line and not line.startswith("["))
    assert "[Chorus]" in score and words == "".join(sheet["poem"]["original_text"].split()) * 3
    experiment = post(c, project + "/studies", frozen)
    assert c.get("/api/studies").json()[0]["title"] == "寒江初录"
    tick(app, 6)
    url = "/api/studies/" + experiment["id"]
    for sample in experiment["samples"]:
        assert c.put(url + "/ratings/" + sample["code"], json={"scores": [4] * 5}).status_code == 200
    rows = c.get(url + "/export?format=json").json()
    assert all(row["poem"]["title"] == "寒江初录" and row["evidence"] == "workflow_only" for row in rows)
    baseline = next(row for row in rows if row["condition"] == "B")
    assert [change["kind"] for change in baseline["changes"]] == ["study-baseline"]

