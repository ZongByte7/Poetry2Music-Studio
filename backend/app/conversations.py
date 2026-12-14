"""Single-page studio API. Mutations compare revisions; generating never holds a planner transaction."""
import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import update

from .config import ROOT
from .db import Conversation, Job, Project, Version, now
from .jobs import ACTIVE
from .library import active_jobs, create_job, save_version
from .plans import compile_plan
from .providers import MockPlanner, ServiceError
from .schemas import Plan
from .studio import frozen_plan, original_source
from .studio_schemas import Arrangement, ChatCommand, EditCard, GenerateCommand, NewSession, PlanCardData
from .timeline import (current_channels, get_session, pair, plan_card, record, recording, session_list, split_sheet,
                       text_message, version_plan)

MAX_DISCUSSION_TURNS = 5


def write(db, row, revision, messages, status):
    params, _ = current_channels(messages)
    poem = params.get("poem") or db.get(Project, row.project_id).source["poem"]
    changed = db.execute(update(Conversation).where(Conversation.project_id == row.project_id,
                         Conversation.revision == revision).values(messages=messages, revision=revision + 1,
                         status=status, title=poem["title"], author=poem.get("author", "")))
    if changed.rowcount != 1:
        raise HTTPException(409, "这份对话已更新，请重新载入最新记录。")
    db.get(Project, row.project_id).updated = now()


def checked(db, body, config):
    row = get_session(db, body.session_id, config)
    if row.reply_pending:
        raise HTTPException(409, "制作人正在回复，这一轮对话会自动更新。")
    if row.revision != body.revision or active_jobs(db, db.get(Project, row.project_id)):
        raise HTTPException(409, "对话已更新或音乐仍在制作，请查看最新进度。")
    return row


def open_plan(messages):
    last = messages[-1]
    return last["type"] == "plan_card" and last["state"] == "open"


def context(db, row, messages):
    turns, checkpoint, sheet = [], 0, None
    for m in messages:
        if m["type"] == "text":
            turns.append({"role": m["role"], "content": m["content"]})
        elif m["type"] == "plan_card":
            checkpoint = len(turns)
            sheet = {**m["params"], "notes": m["prompt"]}
    params, prompt = current_channels(messages)
    return {"source": db.get(Project, row.project_id).source, "messages": turns, "arrangement": sheet,
            "planned_messages": checkpoint, "params": params, "prompt": prompt}


def summarize(producer, ctx, poems):
    if ctx["arrangement"] and len(ctx["messages"]) == ctx["planned_messages"]:
        return split_sheet(Arrangement.model_validate(ctx["arrangement"]))
    sheet = producer.summarize(ctx)
    original = ctx["source"]["poem"]
    if ctx["arrangement"]:
        sheet.poem.original_text = ctx["arrangement"]["poem"]["original_text"]
    elif any(p["original_text"] == original["original_text"] for p in poems):
        sheet.poem.original_text = original["original_text"]
    if isinstance(producer, MockPlanner) and ctx["prompt"]:
        sheet.notes = ctx["prompt"]
    if sheet.bpm is None:
        sheet.bpm = ctx["params"].get("bpm")
    return split_sheet(sheet)


def session_job(db, row, ident):
    job = db.get(Job, ident)
    if not job or job.project_id != row.project_id or job.experiment_id:
        raise HTTPException(404, "找不到这次制作。")
    return job


def conversation_router(session, llm, config, worker, health):
    router = APIRouter(prefix="/api")
    poems = json.loads((ROOT / "data" / "poems.json").read_text("utf-8"))
    demo = MockPlanner()

    @router.get("/sessions")
    def history(db=Depends(session)):
        return session_list(db, config)

    @router.post("/sessions", status_code=201)
    def start(body: NewSession, db=Depends(session)):
        if body.mode == "live" and not health.snapshot()["ready"]:
            raise HTTPException(409, "模型启动中，请等两个模型就绪后发送。")
        source = original_source(body, poems)
        project = Project(source=source.model_dump())
        db.add(project)
        db.flush()
        row = Conversation(project_id=project.id, mode=body.mode, title=source.poem.title, author=source.poem.author,
                           messages=[text_message("user", body.text)], status="discussing")
        db.add(row)
        db.commit()
        return record(db, row)

    @router.get("/sessions/{ident}")
    def read(ident: str, db=Depends(session)):
        return record(db, get_session(db, ident, config))

    @router.put("/sessions/{ident}/plan")
    def save_edit(ident: str, body: EditCard, db=Depends(session)):
        if ident != body.session_id:
            raise HTTPException(422, "对话编号不一致。")
        row = checked(db, body, config)
        messages = list(row.messages)
        if not open_plan(messages) or messages[-1]["id"] != body.card_id:
            raise HTTPException(409, "这张方案已归档。")
        messages[-1] = {**messages[-1], **body.plan.model_dump()}
        write(db, row, body.revision, messages, "planning")
        db.commit()
        return record(db, row)

    @router.post("/chat")
    def chat(body: ChatCommand, db=Depends(session)):
        row = checked(db, body, config)
        producer = demo if row.mode == "demo" else llm
        if row.mode == "live" and isinstance(producer, MockPlanner):
            raise HTTPException(409, "线上文学模型尚未配置。")
        messages = list(row.messages)
        if open_plan(messages):
            if body.plan:
                messages[-1] = {**messages[-1], **body.plan.model_dump()}
            if body.action == "adjust" or body.message or body.from_job:
                messages[-1] = {**messages[-1], "state": "adjusted"}
        elif body.plan or body.action == "adjust":
            raise HTTPException(409, "请使用当前可编辑的方案。")
        if body.action == "adjust":
            write(db, row, body.revision, messages, "discussing")
            db.commit()
            return record(db, row)
        ctx = context(db, row, messages)
        if body.action == "preview":
            if body.from_job:
                job = session_job(db, row, body.from_job)
                data = version_plan(db.get(Version, job.version_id))
            elif open_plan(messages):
                return record(db, row)
            else:
                db.commit()
                data = summarize(producer, ctx, poems)
            messages.append(plan_card(data))
            write(db, row, body.revision, messages, "planning")
            db.commit()
            return record(db, row)

        revision = body.revision
        if body.message:
            messages.append(text_message("user", body.message))
            write(db, row, revision, messages, "discussing")
            revision += 1
            ctx["messages"].append({"role": "user", "content": body.message})
        elif messages[-1]["type"] != "text" or messages[-1]["role"] != "user":
            return record(db, row)
        ident = row.project_id
        claim = db.execute(update(Conversation).where(Conversation.project_id == ident, Conversation.revision == revision,
                           Conversation.reply_pending.is_(False)).values(reply_pending=True))
        if not claim.rowcount:
            raise HTTPException(409, "这一轮已有新回复，请查看最新记录。")
        db.commit()  # The user's turn survives provider errors, timeouts and reloads.
        try:
            reply = producer.discuss(ctx)
            messages.append(text_message("assistant", reply.reply, params=reply.params.model_dump(exclude_none=True),
                                         prompt=reply.prompt))
            ctx["messages"].append({"role": "assistant", "content": reply.reply})
            ctx["params"], ctx["prompt"] = current_channels(messages)
            turns = sum(m["role"] == "user" for m in ctx["messages"][ctx["planned_messages"]:])
            notice = ""
            if reply.readyToPlan or turns >= MAX_DISCUSSION_TURNS:
                try:
                    messages.append(plan_card(summarize(producer, ctx, poems)))
                except (ServiceError, ValueError):
                    notice = "讨论已保存。方案汇总暂未完成，可以点击「直接预览方案」重试。"
            write(db, row, revision, messages, "planning" if open_plan(messages) else "discussing")
            row.reply_pending = False
            db.commit()
        except Exception:
            db.rollback()
            db.execute(update(Conversation).where(Conversation.project_id == ident, Conversation.revision == revision)
                       .values(reply_pending=False))
            db.commit()
            raise
        return {**record(db, row), "notice": notice}

    @router.post("/generate", status_code=202)
    def generate(body: GenerateCommand, db=Depends(session)):
        row = checked(db, body, config)
        demo_mode = row.mode == "demo"
        if not demo_mode and not health.snapshot()["llm2"]["ready"]:
            raise HTTPException(409, "本地音乐模型尚未就绪。")
        settings = config.for_demo() if demo_mode else config
        messages = list(row.messages)
        if body.from_job:
            previous = session_job(db, row, body.from_job)
            if previous.state != "COMPLETED":
                raise HTTPException(409, "请从已完成的录音发起同参数重做。")
            previous_version = db.get(Version, previous.version_id)
            data = PlanCardData.model_validate(version_plan(previous_version))
            plan = Plan.model_validate(previous_version.plan)
            payload = dict(previous.payload)
            if open_plan(messages):
                messages[-1] = {**messages[-1], **(body.plan.model_dump() if body.plan else {}), "state": "adjusted"}
            messages.append(plan_card(data.model_dump(), "confirmed"))
        elif body.plan and open_plan(messages):
            data = body.plan
            messages[-1] = {**messages[-1], **data.model_dump(), "state": "confirmed"}
            plan = frozen_plan(data.arrangement(), settings, "mock" if demo_mode else "llm", prompt=data.prompt)
            payload = compile_plan(plan)
        else:
            raise HTTPException(409, "请先确认当前编曲方案。")
        write(db, row, body.revision, messages, "generating")
        project = db.get(Project, row.project_id)
        origin = "mock" if demo_mode else "llm"
        sheet = data.arrangement()
        version = save_version(db, project, plan, "studio-take", {"summary": "对话中确认制作", "mode": origin,
                               "arrangement": sheet.model_dump(), "payload": payload}, confirmed=True)
        job = create_job(db, project, version, settings, payload)
        job.result = {"studio_delivery": "pending", "demo_melody": demo_mode}
        row.messages = [*messages, pair(job)]
        db.commit()
        return record(db, row)

    @router.get("/generate/{ident}")
    def progress(ident: str, db=Depends(session)):
        job = db.get(Job, ident)
        if not job or job.experiment_id:
            raise HTTPException(404, "找不到这次制作。")
        return recording(db, job)

    @router.post("/generate/{ident}/cancel")
    def cancel(ident: str, db=Depends(session)):
        with worker.task_lock:
            job = db.get(Job, ident)
            if not job or job.experiment_id:
                raise HTTPException(404, "找不到这次制作。")
            row = get_session(db, job.project_id, config)
            if job.state in ACTIVE:
                if job.mode == "local" and job.remote_id:
                    worker.ace.cancel(job.remote_id)
                worker.finish(db, job, "CANCELLED")
                data = version_plan(db.get(Version, job.version_id))
                write(db, row, row.revision, [*row.messages, plan_card(data)], "planning")
                db.commit()
            return record(db, row)

    return router
