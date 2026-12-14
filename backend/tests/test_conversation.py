import json
import time
from datetime import datetime, timedelta, timezone

import httpx
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.ace import AceStep
from app.config import Settings
from app.db import Job
from app.main import create_app
from app.providers import ChatPlanner, MockPlanner
from app.studio_schemas import DiscussionReply


def post(client, path, value):
    response = client.post("/api/" + path, json=value)
    assert response.is_success, response.text
    return response.json()


def cmd(record, **values):
    return {"session_id": record["id"], "revision": record["revision"], **values}


def test_long_song_score_uses_the_confirmed_lyrics(tmp_path):
    settings = Settings(_env_file=None, studio_data_dir=tmp_path, llm_provider="mock", ace_step_mode="mock")
    app = create_app(settings, run_worker=False)
    verses = ["江风送晚舟，", "清露落汀洲。", "细雨遮山影，", "微灯映水流。", "远客闻归棹，", "长歌过小楼。"]
    with TestClient(app) as c:
        r = post(c, "sessions", {"text": "江雪", "mode": "demo"})
        r = post(c, "chat", cmd(r, action="preview"))
        card = r["messages"][-1]
        data = {"params": {**card["params"], "lyrics": "".join(verses), "audio_duration": 179}, "prompt": card["prompt"]}
        saved = c.put("/api/sessions/" + r["id"] + "/plan",
                      json=cmd(r, card_id=card["id"], plan=data)).json()
        score = saved["messages"][-1]["refrain"]["lyrics"]
        assert all(score.count(line) == (3 if i < 2 else 1) for i, line in enumerate(verses))
        made = post(c, "generate", cmd(saved, plan=data))
        job = c.get("/api/projects/" + r["id"]).json()["jobs"][0]
        assert job["payload"]["lyrics"] == made["messages"][-2]["performance_lyrics"] == score
        assert made["messages"][-1]["params"]["poem"] == card["params"]["poem"]
        assert made["messages"][-1]["params"]["lyrics"] == "".join(verses)


def test_refrain_respects_single_pass_and_authored_sections():
    from app.plans import compile_plan
    from app.studio import frozen_plan
    from app.studio_schemas import Arrangement

    text = "春云入小楼，细雨落汀洲。晚照随舟远，清风到渡头。"
    settings = Settings(_env_file=None, llm_provider="mock", ace_step_mode="mock")
    sheet = Arrangement(poem={"title": "春渡", "original_text": text}, lyrics=text, music_style="民谣",
                        vocal_style="独唱", mood="宁静", instruments=["古琴"], vocal_language="zh",
                        steps=8, seed=8, audio_duration=120, notes="人声与古琴应答。")
    def score(s, direction=None):
        return compile_plan(frozen_plan(s, settings, "mock", prompt=direction))["lyrics"]
    arranged = score(sheet)
    assert arranged.splitlines().count("春云入小楼，") == arranged.splitlines().count("清风到渡头。") == 3
    assert "[Chorus]" in arranged and "[Final Chorus]" in arranged
    for edit in ({"audio_duration": 119}, {"auto_refrain": False}, {"vocal_style": "纯器乐"},
                 {"lyrics": "[Verse]\n春云入小楼\n[Chorus]\n雨落汀洲"}, {"lyrics": "[Instrumental]"}):
        modified = sheet.model_copy(update=edit)
        assert score(modified) == modified.lyrics
    assert score(sheet, "全曲只唱一遍") == text
    assert score(sheet.model_copy(update={"lyrics": arranged})) == arranged


def test_live_gate_separate_planning_and_real_delivery_contract(tmp_path):
    settings = Settings(_env_file=None, studio_data_dir=tmp_path, llm_provider="openai_compatible",
                        llm_api_key=SecretStr("test"), llm_api_key_file="", llm_model="producer",
                        llm_base_url="http://literature.test/v1", ace_step_mode="local")
    calls = []
    ready = {"literature": False, "music": False}
    def provider(request):
        if request.method == "GET":
            assert request.url.path == "/v1/models"
            return httpx.Response(200, json={"data": [{"id": "producer"}] if ready["literature"] else []})
        messages = json.loads(request.content)["messages"]
        ctx = json.loads(messages[1]["content"])
        if "DeliveryCard" in messages[0]["content"]:
            calls.append("delivery")
            assert ctx["prompt"] == "起句像从远处传来。"
            output = {"type": "result_card", "content": "听听起句的距离感。"}
        elif "DiscussionReply" in messages[0]["content"]:
            calls.append("chat")
            output = DiscussionReply(reply="先让笛声从远处进入。", readyToPlan=False,
                                     params={"bpm": 88}, prompt="起句像从远处传来。").model_dump()
        else:
            calls.append("summary")
            sheet = MockPlanner().summarize(ctx)
            sheet.bpm, sheet.notes = ctx["params"]["bpm"], ctx["prompt"]
            output = sheet.model_dump()
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(output, ensure_ascii=False)}}]})
    def music(request):
        assert request.url.path == "/health"
        return httpx.Response(200, json={"code": 200, "data": {"status": "ok", "models_initialized": ready["music"],
                              "loaded_model": settings.ace_step_model}})
    planner = ChatPlanner(settings, httpx.MockTransport(provider))
    adapter = AceStep(settings, httpx.MockTransport(music))
    app = create_app(settings, planner=planner, ace=adapter, run_worker=False)
    with TestClient(app) as c:
        assert c.post("/api/sessions", json={"text": "江雪", "mode": "live"}).status_code == 409
        # Exercise the two actual read-only probes independently, then let the HTTP cache see both.
        from app.health import ModelHealth
        probes = ModelHealth(settings, planner, adapter)
        try:
            assert probes.probe("llm2")[0] is False
            ready["literature"] = True
            assert probes.probe("llm1")[0] is True and probes.probe("llm2")[0] is False
            ready["music"] = True
            assert probes.probe("llm2")[0] is True
        finally:
            probes.close()
        deadline = time.monotonic() + 9
        while not c.get("/api/health").json()["ready"]:
            assert time.monotonic() < deadline
            time.sleep(.08)
        r = post(c, "sessions", {"text": "江雪", "mode": "live"})
        for n in range(5):
            r = post(c, "chat", cmd(r, message="再留一些空间" if n else None))
            assert sum(m["type"] == "plan_card" for m in r["messages"]) == int(n == 4)
        assert calls == ["chat"] * 5 + ["summary"]
        assert r["params"]["bpm"] == 88 and r["prompt"] == "起句像从远处传来。"
        last = r["messages"][-1]
        made = post(c, "generate", cmd(r, plan={k: last[k] for k in ("params", "prompt")}))
        assert c.post("/api/generate", json=cmd(r, plan={k: last[k] for k in ("params", "prompt")})).status_code == 409
        job_id = made["messages"][-1]["take"]["id"]
        # Stub only the hardware transport. The worker writes an actual PCM file and invokes the real producer adapter.
        from app.ace import playback_fixture
        adapter.submit = lambda payload: ("remote", "fixture")
        adapter.result = lambda remote: {"file": "fixture", "seed_value": 23}
        adapter.download = lambda location, path: playback_fixture(path)
        for _ in range(3):
            app.state.worker.tick()
        result = c.get("/api/sessions/" + r["id"]).json()["messages"][-1]
        assert result["type"] == "result_card" and result["content"] == "听听起句的距离感。"
        assert c.get("/api/generate/" + job_id).json()["asset_id"] == result["take"]["asset_id"]
        assert calls.count("delivery") == 1


def test_demo_when_services_disabled_and_historical_restore(tmp_path):
    settings = Settings(_env_file=None, studio_data_dir=tmp_path, llm_provider="mock", ace_step_enabled=False,
                        ace_step_mode="local", llm_api_key_file="")
    app = create_app(settings, run_worker=False)
    with TestClient(app) as c:
        old = post(c, "studio", {"text": "《江雪》"})
        path = "studio/" + old["id"]
        reply = post(c, path + "/chat", {"revision": 0})
        old_plan = post(c, path + "/plan", {"revision": reply["revision"]})
        r = c.get("/api/sessions/" + old["id"]).json()
        assert [m["type"] for m in r["messages"]] == ["text", "text", "plan_card"]
        assert r["messages"][-1]["params"]["lyrics"] == old_plan["arrangement"]["lyrics"]
        r = post(c, "sessions", {"text": "《水调歌头》", "mode": "demo"})
        r = post(c, "chat", cmd(r))
        assert r["params"]["instruments"] and r["prompt"]
        r = post(c, "chat", cmd(r, action="preview"))
        data = {k: r["messages"][-1][k] for k in ("params", "prompt")}
        r = post(c, "generate", cmd(r, plan=data))
        ident = r["messages"][-1]["take"]["id"]
        app.state.worker.tick()
        assert c.get("/api/generate/" + ident).json()["state"] == "RUNNING"
        cancelled = post(c, "generate/" + ident + "/cancel", {})
        assert cancelled["messages"][-1]["type"] == "plan_card"
        assert cancelled["messages"][-2]["take"]["state"] == "CANCELLED"
        r = post(c, "generate", cmd(cancelled, plan=data))
        ident = r["messages"][-1]["take"]["id"]
        app.state.worker.tick()
        with app.state.sessions.begin() as db:
            db.get(Job, ident).started = (datetime.now(timezone.utc) - timedelta(seconds=11)).isoformat()
        app.state.worker.tick()
        r = c.get("/api/sessions/" + r["id"]).json()
        assert r["status"] == "completed" and r["messages"][-1]["content"]
        assert r["messages"][-1]["take"]["state"] == "COMPLETED"
        assert len([m for m in r["messages"] if m["type"] == "result_card"]) == 1
        with app.state.sessions.begin() as db:
            job = db.get(Job, ident)
            job.result = {k: v for k, v in job.result.items() if k != "waveform"}
        restored = c.get("/api/sessions/" + r["id"]).json()
        peaks = restored["messages"][-1]["take"]["waveform"]
        assert len(peaks) == 112 and max(peaks) == 1
        assert settings.ace_step_enabled is False and settings.ace_step_mode == "local"
        summaries = c.get("/api/sessions").json()
        assert {s["id"]: s["status"] for s in summaries} == {old["id"]: "planning", r["id"]: "completed"}


def test_version_editor_keeps_opened_archive_timeline_current(tmp_path):
    settings = Settings(_env_file=None, studio_data_dir=tmp_path, llm_provider="mock", ace_step_mode="mock")
    app = create_app(settings, run_worker=False)
    with TestClient(app) as c:
        project = post(c, "projects", {"poem": {"title": "听泉", "original_text": "空山听清泉。"}})
        ident = project["id"]
        assert c.get("/api/sessions/" + ident).json()["status"] == "discussing"
        p = post(c, "projects/" + ident + "/analyze", {})
        p = post(c, "projects/" + ident + "/revise", {"version_id": p["head"], "instruction": "古琴，速度 80 BPM"})
        p = post(c, "projects/" + ident + "/confirm", {"version_id": p["head"]})
        post(c, "projects/" + ident + "/generate", {"version_id": p["head"]})
        app.state.worker.tick()
        app.state.worker.tick()
        r = c.get("/api/sessions/" + ident).json()
        assert r["status"] == "completed" and r["messages"][-1]["params"]["bpm"] == 80
        assert any(m.get("content") == "古琴，速度 80 BPM" for m in r["messages"])
        job = r["messages"][-1]["take"]["id"]
        assert c.put("/api/studio/" + ident + "/takes/" + job + "/save").is_success
        assert c.get("/api/projects").json()[0]["saved_takes"][0]["id"] == job
