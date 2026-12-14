import json
from contextlib import asynccontextmanager
from tempfile import SpooledTemporaryFile
from typing import Literal
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import ValidationError
from sqlalchemy import select

from . import study
from .ace import AceStep, asset_path
from .config import ROOT, Settings
from .conversations import conversation_router
from .db import Asset, Conversation, Experiment, Job, Project, SavedTake, StudioDraft, Version, database
from .health import ModelHealth
from .jobs import JobWorker
from .library import (active_jobs, checked_head, compare_with, create_job, detail, guard,
                      plan_for, project_or_404, save_version, summary, vinfo, visible_versions)
from .plans import align_track_duration, change_plan, compile_plan, initial_plan
from .providers import ChatPlanner, MockPlanner, ServiceError
from .schemas import BaseVersion, Edit, Plan, ProjectInput, Rating, Restore, Revise
from .studio import studio_router


def create_app(settings=None, planner=None, ace=None, run_worker=True):
    config = settings or Settings()
    sessions = database(config.directory)
    llm = planner or (MockPlanner() if config.mock_llm else ChatPlanner(config))
    music = ace or AceStep(config)
    worker = JobWorker(sessions, config, music, producer=llm)
    readiness = ModelHealth(config, llm, music)
    origin = "mock" if config.mock_llm else "llm"

    @asynccontextmanager
    async def lifespan(_app):
        if run_worker:
            worker.start()
        yield
        if run_worker:
            worker.stop()
        readiness.close()
        music.client.close()
        sessions.kw["bind"].dispose()

    app = FastAPI(title="Poetry2Music Studio", version="1.0", lifespan=lifespan)
    app.state.sessions, app.state.worker = sessions, worker

    def session():
        with sessions() as db:
            yield db

    app.include_router(studio_router(session, llm, config, worker))
    app.include_router(conversation_router(session, llm, config, worker, readiness))

    @app.exception_handler(ServiceError)
    async def service_error(_request: Request, error: ServiceError):
        return JSONResponse({"detail": str(error)}, status_code=502)

    @app.exception_handler(ValueError)
    async def invalid_plan(_request: Request, error: ValueError):
        detail_msg = "字段内容不符合规划格式，请检查数字、调式、拍号及长度。" if isinstance(error, ValidationError) else str(error)
        return JSONResponse({"detail": detail_msg}, status_code=422)

    @app.get("/api/health")
    def health():
        return readiness.snapshot()

    @app.get("/api/services")
    def services(db=Depends(session)):
        online, version = False, ""
        if config.ace_step_enabled:
            try:
                version, online = music.health(), True
            except ServiceError:
                pass
        busy = config.ace_step_enabled and config.ace_step_mode == "local" and db.scalar(
            select(Job.id).where(Job.mode == "local", Job.state.in_(("SUBMITTING", "RUNNING"))).limit(1)
        ) is not None
        return {"llm_mode": origin, "llm_model": llm.name, "llm_configured": not config.mock_llm, "llm_notice": config.key_notice,
                "ace_mode": config.ace_step_mode, "ace_enabled": config.ace_step_enabled, "ace_online": online,
                "ace_busy": busy, "ace_model": config.ace_step_model, "ace_version": version, "creative": config.ace_step_creative}

    @app.get("/api/poems")
    def poems():
        return json.loads((ROOT / "data" / "poems.json").read_text("utf-8"))

    @app.get("/api/projects")
    def projects(scope: Literal["library", "research"] = "library", db=Depends(session)):
        query = select(Project)
        if scope == "library":
            saved = select(Job.project_id).join(SavedTake, SavedTake.job_id == Job.id)
            dialogues = select(Conversation.project_id).where(Conversation.legacy_project.is_(False))
            query = query.where((Project.id.not_in(select(StudioDraft.project_id)) & Project.id.not_in(dialogues))
                                | Project.id.in_(saved))
        return [summary(db, p, collection=scope == "library") for p in db.scalars(query.order_by(Project.updated.desc()))]

    @app.get("/api/recent-jobs")
    def recent(db=Depends(session)):
        rows = db.scalars(select(Job).where(Job.experiment_id.is_(None)).order_by(Job.created.desc()).limit(6))
        return [{"id": j.id, "project_id": j.project_id, "state": j.state, "mode": j.mode, "created": j.created,
                 "title": db.get(Project, j.project_id).source["poem"]["title"]} for j in rows]

    @app.post("/api/projects", status_code=201)
    def create(source: ProjectInput, db=Depends(session)):
        project = Project(source=source.model_dump())
        db.add(project)
        db.commit()
        return detail(db, project)

    @app.get("/api/projects/{ident}")
    def get_project(ident: str, db=Depends(session)):
        return detail(db, project_or_404(db, ident))

    @app.post("/api/projects/{ident}/analyze")
    def analyze(ident: str, db=Depends(session)):
        project = guard(db, ident, None, "ANALYZING")
        db.commit()
        try:
            source = ProjectInput.model_validate(project.source)
            analysis, comp = llm.initial(source)
            plan = initial_plan(source, analysis, comp, config, origin)
            save_version(db, project, plan, "initial", {"summary": "首次文学解析与音乐规划", "provider": llm.name, "mode": origin})
        except (ServiceError, ValueError) as error:
            project.state, project.error = "FAILED", str(error) if isinstance(error, ServiceError) else "规划格式校验失败。"
            db.commit()
            raise
        db.commit()
        return detail(db, project)

    @app.post("/api/projects/{ident}/edit")
    def edit(ident: str, body: Edit, db=Depends(session)):
        project = guard(db, ident, body.version_id)
        old = checked_head(db, project)
        plan, _ = change_plan(ProjectInput.model_validate(project.source), old.plan, body.changes, body.locked_fields, "user")
        note = compare_with(old.plan, plan, summary="手动编辑规划")
        if not note["diff"] and old.plan["locked_fields"] == plan.locked_fields:
            raise HTTPException(409, "内容尚未改变。")
        save_version(db, project, plan, "manual", note)
        db.commit()
        return detail(db, project)

    @app.post("/api/projects/{ident}/revise")
    def revise(ident: str, body: Revise, db=Depends(session)):
        project = guard(db, ident, body.version_id, "REVISING")
        old = checked_head(db, project)
        db.commit()
        try:
            source = ProjectInput.model_validate(project.source)
            revision = llm.revise(source, old.plan, body.instruction)
            plan, skipped = change_plan(source, old.plan, revision.changes, old.plan["locked_fields"], origin)
            note = compare_with(old.plan, plan, **revision.model_dump(exclude={"changes"}),
                                instruction=body.instruction, skipped=skipped, provider=llm.name, mode=origin)
            save_version(db, project, plan, "revision", note)
        except (ServiceError, ValueError) as error:
            project.state, project.error = "FAILED", str(error) if isinstance(error, ServiceError) else "修改结果未通过格式校验。"
            db.commit()
            raise
        db.commit()
        return detail(db, project)

    @app.get("/api/projects/{ident}/versions/{version_id}")
    def version(ident: str, version_id: str, db=Depends(session)):
        return vinfo(plan_for(db, ident, version_id), True)

    @app.post("/api/projects/{ident}/restore")
    def restore(ident: str, body: Restore, db=Depends(session)):
        project = guard(db, ident, body.version_id)
        target = plan_for(db, ident, body.target_id)
        plan = Plan.model_validate(target.plan)
        old = checked_head(db, project)
        note = compare_with(old.plan, plan, summary=f"恢复第 {target.number} 版", restored_from=target.id)
        save_version(db, project, plan, "restore", note)
        db.commit()
        return detail(db, project)

    @app.post("/api/projects/{ident}/confirm")
    def confirm(ident: str, body: BaseVersion, db=Depends(session)):
        project = guard(db, ident, body.version_id)
        old = checked_head(db, project)
        if not old.confirmed:
            plan = Plan.model_validate(old.plan)
            spec = plan.generation_spec
            spec.caption = align_track_duration(spec.caption, spec.audio_duration)
            save_version(db, project, plan, "confirm", {"summary": "确认并冻结生成方案", "payload": compile_plan(plan)}, True)
        db.commit()
        return detail(db, project)

    @app.post("/api/projects/{ident}/generate", status_code=202)
    def generate(ident: str, body: BaseVersion, db=Depends(session)):
        project = guard(db, ident, body.version_id)
        if active_jobs(db, project):
            raise HTTPException(409, "已有生成任务，请等待完成。")
        v = checked_head(db, project)
        payload = v.note.get("payload") or compile_plan(Plan.model_validate(v.plan))
        create_job(db, project, v, config, payload)
        db.commit()
        return detail(db, project)

    @app.get("/api/assets/{ident}")
    def audio(ident: str, download: bool = False, db=Depends(session)):
        record = db.get(Asset, ident)
        if not record:
            raise HTTPException(404, "找不到音频。")
        path = asset_path(config.directory, record.filename)
        if not path.is_file():
            raise HTTPException(404, "本地音频文件已丢失。")
        job = db.get(Job, record.job_id)
        prefix = "demo-melody-" if job.result.get("demo_melody") else "mock-tone-" if job.mode == "mock" else "poetry-"
        name = prefix + ident[:8] + ".wav"
        return FileResponse(path, media_type=record.mime, filename=name if download else None)

    @app.get("/api/projects/{ident}/export")
    def export_project(ident: str, audio: bool = False, db=Depends(session)):
        project = project_or_404(db, ident)
        data = detail(db, project)
        draft = db.get(StudioDraft, ident)
        if draft:
            data["conversation"] = draft.messages
            data["arrangement"] = draft.arrangement
            data["saved_takes"] = list(db.scalars(select(SavedTake.job_id).join(Job, Job.id == SavedTake.job_id)
                                                  .where(Job.project_id == ident)))
        conversation = db.get(Conversation, ident)
        if conversation:
            from .timeline import record
            data["session"] = record(db, conversation)
        data["versions"] = [vinfo(v, True) for v in visible_versions(db, ident)]
        spool = SpooledTemporaryFile(max_size=2 * 1024 * 1024)
        try:
            with ZipFile(spool, "w", ZIP_DEFLATED) as archive:
                for job in data["jobs"]:
                    if audio and job["asset_id"]:
                        asset = db.get(Asset, job["asset_id"])
                        path = asset_path(config.directory, asset.filename)
                        if not path.is_file():
                            raise HTTPException(409, "一条音频记录的本地文件缺失，无法包含音频。")
                        name = ("mock-tone-" if job["mode"] == "mock" else "song-") + job["id"] + ".wav"
                        job["archive_audio"] = "audio/" + name
                        archive.write(path, job["archive_audio"])
                archive.writestr("project.json", json.dumps(data, ensure_ascii=False, indent=2))
            spool.seek(0)
        except BaseException:
            spool.close()
            raise

        def chunks():
            with spool:
                while block := spool.read(65536):
                    yield block
        return StreamingResponse(chunks(), media_type="application/zip",
                                 headers={"Content-Disposition": f'attachment; filename="poetry-{ident[:8]}.zip"'})

    @app.delete("/api/projects/{ident}", status_code=204)
    def delete(ident: str, db=Depends(session)):
        project = project_or_404(db, ident)
        guard(db, ident, project.head)
        if active_jobs(db, project):
            raise HTTPException(409, "生成任务正在执行。")
        assets = db.scalars(select(Asset).join(Job).where(Job.project_id == ident)).all()
        paths = [asset_path(config.directory, a.filename) for a in assets]
        db.delete(project)
        db.commit()
        for path in paths:
            path.unlink(missing_ok=True)
        return Response(status_code=204)

    @app.get("/api/projects/{ident}/study-preview")
    def preview(ident: str, version_id: str | None = None, db=Depends(session)):
        conds = study.study_plans(db, project_or_404(db, ident), version_id)
        return [{"condition": label, "payload": compile_plan(plan)} for label, _, plan in conds]

    @app.post("/api/projects/{ident}/study-preview")
    def prepare_preview(ident: str, body: BaseVersion, db=Depends(session)):
        session_row = db.get(Conversation, ident)
        demo = session_row and session_row.mode == "demo"
        study.prepare_baseline(db, project_or_404(db, ident), body.version_id, MockPlanner() if demo else llm,
                               config.for_demo() if demo else config, "mock" if demo else origin)
        return preview(ident, body.version_id, db)

    @app.post("/api/projects/{ident}/studies", status_code=201)
    def create_experiment(ident: str, body: BaseVersion, db=Depends(session)):
        session_row = db.get(Conversation, ident)
        settings = config.for_demo() if session_row and session_row.mode == "demo" else config
        exp = study.create_study(db, project_or_404(db, ident), body.version_id, settings)
        db.commit()
        return study.describe(db, exp)

    @app.get("/api/studies")
    def experiments(db=Depends(session)):
        return [{"id": exp.id, "project_id": exp.project_id, "created": exp.created,
                 "title": db.scalar(select(Version.plan["poem"]["title"].as_string()).join(Job, Job.version_id == Version.id)
                                    .where(Job.experiment_id == exp.id).limit(1)),
                 "rated": len(exp.ratings)} for exp in db.scalars(select(Experiment).order_by(Experiment.created.desc()))]

    @app.get("/api/studies/{ident}")
    def experiment(ident: str, db=Depends(session)):
        return study.describe(db, study.get_study(db, ident))

    @app.put("/api/studies/{ident}/ratings/{code}")
    def rating(ident: str, code: str, body: Rating, db=Depends(session)):
        result = study.rate(db, ident, code, body.scores)
        db.commit()
        return result

    @app.get("/api/studies/{ident}/export")
    def experiment_export(ident: str, format: Literal["csv", "json"] = "csv", db=Depends(session)):
        exp = study.get_study(db, ident)
        result = study.export_study(db, exp, project_or_404(db, exp.project_id), format)
        return Response(result, media_type="text/csv" if format == "csv" else "application/json",
                        headers={"Content-Disposition": f'attachment; filename="experiment-{ident[:8]}.{format}"'})
    return app

