"""The conversation, editable arrangement and immutable takes of one studio session."""
import json
from secrets import randbelow

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select, update
from sqlalchemy.dialects.sqlite import insert

from .config import ROOT
from .db import Conversation, Job, Project, SavedTake, StudioDraft, Version, now
from .jobs import ACTIVE
from .library import active_jobs, create_job, job_info, project_or_404, save_version
from .plans import compile_plan, initial_plan
from .schemas import Composition, Literature, Music, Poem, ProjectInput
from .studio_schemas import Arrangement, DraftChange, Inspiration, MakeTake, Turn


def original_source(body, poems):
    text = body.text
    name = text.strip("《》").replace("静夜思", "靜夜思")
    if name == "水调歌头":
        name = "水调歌头·明月几时有"
    item = next((p for p in poems if p["id"] == body.poem_id or p["title"] == name or
                 p["original_text"] == text), None)
    if item:
        poem = Poem(**{k: item[k] for k in Poem.model_fields})
    else:
        first, _, rest = text.partition("\n")
        has_title = bool(rest.strip() and len(first) <= 32 and not any(c in first for c in "，。！？"))
        poem = Poem(title=first.strip("《》 ") if has_title else first[:16], original_text=rest.strip() if has_title else text)
    return ProjectInput(poem=poem)


def frozen_plan(sheet, config, origin, prompt=None):
    source = ProjectInput(poem=sheet.poem)
    music = Music(genre=sheet.music_style, style_description="", mood=sheet.mood, instruments=sheet.instruments,
                  vocal_style=sheet.vocal_style, bpm=sheet.bpm, key_scale=None, time_signature=None, melody_direction="",
                  rhythm_description="", dynamics="", song_structure=[], emotion_mapping=[],
                  production_notes=sheet.notes if prompt is None else "")
    literature = Literature(summary="", themes=[], imagery=[], emotion_primary=sheet.mood, emotion_secondary=[],
                            emotion_arc=[], rhetorical_features=[], cultural_context=[], uncertainties=[])
    source.user_requirements.vocal_language = sheet.vocal_language
    source.user_requirements.audio_duration = sheet.audio_duration
    source.user_requirements.auto_refrain = sheet.auto_refrain
    performance_caption = None
    if prompt is not None:
        # ACE-Step accepts timbre and instrumentation through its caption, not discrete controls.
        descriptors = "、".join(filter(None, [sheet.music_style, sheet.vocal_style, sheet.mood, *sheet.instruments]))
        performance_caption = prompt + ("\n" + descriptors if descriptors else "")
    plan = initial_plan(source, literature, Composition(music_plan=music, additions=[]), config, origin,
                        singing_lyrics=sheet.lyrics, performance_caption=performance_caption)
    options = plan.generation_spec.provider_parameters
    options.update(inference_steps=sheet.steps, use_random_seed=sheet.seed is None)
    if sheet.seed is not None:
        options["seed"] = sheet.seed
    return plan


def get_draft(db, ident):
    draft = db.get(StudioDraft, ident)
    if not draft:
        raise HTTPException(404, "找不到这份创作草稿。")
    return draft


def latest_job(db, ident):
    return db.scalar(select(Job).where(Job.project_id == ident, Job.experiment_id.is_(None))
                     .order_by(Job.created.desc(), Job.id.desc()).limit(1))


def session_info(db, draft):
    project = project_or_404(db, draft.project_id)
    job = latest_job(db, project.id)
    return {"id": project.id, "poem": project.source["poem"], "messages": draft.messages,
            "arrangement": draft.arrangement, "revision": draft.revision, "planned_messages": draft.planned_messages,
            "latest_job": {"id": job.id, "state": job.state} if job else None}


def check_revision(draft, expected):
    if draft.revision != expected:
        raise HTTPException(409, "草稿已在其他页面更新，请刷新后继续。")


def advance(db, ident, revision, **values):
    changed = db.execute(update(StudioDraft).where(StudioDraft.project_id == ident, StudioDraft.revision == revision)
                         .values(revision=revision + 1, **values))
    if not changed.rowcount:
        raise HTTPException(409, "草稿已更新，请刷新后继续。")


def context_for(db, draft, body):
    check_revision(draft, body.revision)
    if active_jobs(db, project_or_404(db, draft.project_id)):
        raise HTTPException(409, "请等待本次制作结束，或先取消制作。")
    return {"source": db.get(Project, draft.project_id).source, "messages": list(draft.messages),
            "arrangement": body.arrangement.model_dump() if body.arrangement else draft.arrangement,
            "planned_messages": draft.planned_messages}


def get_take(db, ident, job_id):
    job = db.get(Job, job_id)
    if not job or job.project_id != ident or job.experiment_id or not (db.get(StudioDraft, ident) or db.get(Conversation, ident)):
        raise HTTPException(404, "找不到这次制作记录。")
    return job


def take_info(db, job):
    from .timeline import version_plan
    version = db.get(Version, job.version_id)
    sheet = version.note.get("arrangement")
    if sheet is None:
        data = version_plan(version)
        sheet = {**data["params"], "notes": data["prompt"]}
    return {**job_info(db, job), "arrangement": sheet,
            "saved": db.get(SavedTake, job.id) is not None}


def studio_router(session, llm, config, worker):
    router = APIRouter(prefix="/api/studio")
    poems = json.loads((ROOT / "data" / "poems.json").read_text("utf-8"))
    origin = "mock" if config.mock_llm else "llm"

    @router.post("", status_code=201)
    def start(body: Inspiration, db=Depends(session)):
        source = original_source(body, poems)
        project = Project(source=source.model_dump())
        db.add(project)
        db.flush()
        draft = StudioDraft(project_id=project.id, messages=[{"role": "user", "content": body.text}])
        db.add(draft)
        db.commit()
        return session_info(db, draft)

    @router.get("/{ident}")
    def read(ident: str, db=Depends(session)):
        return session_info(db, get_draft(db, ident))

    @router.post("/{ident}/chat")
    def chat(ident: str, body: Turn, db=Depends(session)):
        draft = get_draft(db, ident)
        ctx = context_for(db, draft, body)
        messages = ctx["messages"]
        if body.message:
            messages.append({"role": "user", "content": body.message})
        elif messages[-1]["role"] != "user":
            last = messages[-1]
            return {"reply": last["content"], "readyToPlan": last["readyToPlan"], "revision": draft.revision}
        db.commit()  # No database lock while the producer is thinking.
        reply = llm.converse(ctx)
        messages.append({"role": "assistant", "content": reply.reply, "readyToPlan": reply.readyToPlan})
        advance(db, ident, body.revision, messages=messages, arrangement=ctx["arrangement"])
        db.commit()
        return {**reply.model_dump(), "revision": draft.revision}

    @router.post("/{ident}/plan")
    def summarize(ident: str, body: DraftChange, db=Depends(session)):
        draft = get_draft(db, ident)
        ctx = context_for(db, draft, body)
        db.commit()
        if ctx["arrangement"] and ctx["planned_messages"] == len(ctx["messages"]):
            sheet = Arrangement.model_validate(ctx["arrangement"])
        else:
            sheet = llm.summarize(ctx)
            original = ctx["source"]["poem"]
            if ctx["arrangement"]:
                sheet.poem.original_text = ctx["arrangement"]["poem"]["original_text"]
            elif any(p["original_text"] == original["original_text"] for p in poems):
                sheet.poem.original_text = original["original_text"]
        advance(db, ident, body.revision, arrangement=sheet.model_dump(), planned_messages=len(ctx["messages"]))
        db.commit()
        return {"arrangement": draft.arrangement, "planned_messages": draft.planned_messages, "revision": draft.revision}

    @router.post("/{ident}/takes", status_code=202)
    def generate(ident: str, body: MakeTake, db=Depends(session)):
        draft = get_draft(db, ident)
        check_revision(draft, body.revision)
        project = project_or_404(db, ident)
        if not draft.arrangement or active_jobs(db, project):
            raise HTTPException(409, "请先汇总方案，并等待现有任务结束。")
        sheet = body.arrangement
        if body.reroll_from:
            old = get_take(db, ident, body.reroll_from)
            if old.state != "COMPLETED":
                raise HTTPException(409, "请从已完成的录音重抽。")
            sheet = Arrangement.model_validate(db.get(Version, old.version_id).note["arrangement"])
            previous = {str(sheet.seed), str(old.result.get("seed_value"))}
            seed = randbelow(2147483648)
            while str(seed) in previous:
                seed = (seed + 1) % 2147483648
            sheet.seed = seed
        advance(db, ident, body.revision, arrangement=sheet.model_dump())
        plan = frozen_plan(sheet, config, origin)
        payload = compile_plan(plan)
        note = {"summary": "确认编曲策划单", "arrangement": sheet.model_dump(), "payload": payload,
                "message_count": len(draft.messages), "mode": origin, "provider": llm.name}
        version = save_version(db, project, plan, "studio-take", note, confirmed=True)
        job = create_job(db, project, version, config, payload)
        db.commit()
        return {"session": session_info(db, draft), "take": take_info(db, job)}

    @router.get("/{ident}/takes/{job_id}")
    def take(ident: str, job_id: str, db=Depends(session)):
        return take_info(db, get_take(db, ident, job_id))

    @router.post("/{ident}/takes/{job_id}/cancel")
    def cancel(ident: str, job_id: str, db=Depends(session)):
        with worker.task_lock:
            job = get_take(db, ident, job_id)
            if job.state in ACTIVE:
                if job.mode == "local" and job.remote_id:
                    worker.ace.cancel(job.remote_id)
                worker.finish(db, job, "CANCELLED")
                db.commit()
            return take_info(db, job)

    @router.put("/{ident}/takes/{job_id}/save")
    def save(ident: str, job_id: str, db=Depends(session)):
        job = get_take(db, ident, job_id)
        if job.state != "COMPLETED" or not job_info(db, job)["asset_id"]:
            raise HTTPException(409, "录音完成后可以保存。")
        db.execute(insert(SavedTake).values(job_id=job.id).on_conflict_do_nothing(index_elements=["job_id"]))
        db.get(Project, ident).updated = now()
        db.commit()
        return take_info(db, job)

    return router
