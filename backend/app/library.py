from fastapi import HTTPException
from sqlalchemy import func, select, update

from .db import Asset, Conversation, Job, Project, SavedTake, StudioDraft, Version, now
from .jobs import ACTIVE
from .plans import align_track_duration, differences

BUSY = ("ANALYZING", "REVISING", "GENERATING")


def project_or_404(db, ident):
    project = db.get(Project, ident)
    if not project:
        raise HTTPException(404, "作品不存在。")
    return project


def guard(db, ident, version, state=None):
    project = project_or_404(db, ident)
    values = {"updated": now(), "error": ""}
    if state:
        values["state"] = state
    changed = db.execute(update(Project).where(Project.id == ident, Project.head == version,
                         Project.state.not_in(BUSY)).values(**values))
    if not changed.rowcount:
        raise HTTPException(409, "作品有正在执行的操作或已有新版本，请刷新后再试。")
    return project


def save_version(db, project, plan, kind, note, confirmed=False, move_head=True, parent=None):
    n = db.scalar(select(func.max(Version.number)).where(Version.project_id == project.id)) or 0
    record = Version(project_id=project.id, number=n + 1, parent=parent or project.head,
                     kind=kind, confirmed=confirmed, plan=plan.model_dump(), note=note)
    db.add(record)
    db.flush()
    if move_head:
        project.head, project.updated = record.id, now()
        project.state = "CONFIRMED" if confirmed else "PLAN_READY"
        project.error = ""
        if kind != "studio-take":
            from .timeline import append_archive_event
            append_archive_event(db, project, record)
    return record


def vinfo(v, include=False):
    data = {k: getattr(v, k) for k in ("id", "number", "kind", "parent", "confirmed", "note", "created")}
    if include:
        data["plan"] = v.plan
        spec = v.plan["generation_spec"]
        display = align_track_duration(spec["caption"], spec["audio_duration"])
        if display != spec["caption"]:
            data["display_caption"] = display
    return data


def visible_versions(db, ident):
    return db.scalars(select(Version).where(Version.project_id == ident, ~Version.kind.like("study-%"))
                      .order_by(Version.number.desc())).all()


def job_info(db, j):
    asset = db.scalar(select(Asset).where(Asset.job_id == j.id))
    return {**{k: getattr(j, k) for k in ("id", "version_id", "mode", "model", "state", "created", "started",
                                          "finished", "payload", "result", "error", "remote_id")},
            "asset_id": asset.id if asset else None}


def project_jobs(db, ident):
    return db.scalars(select(Job).where(Job.project_id == ident, Job.experiment_id.is_(None))
                      .order_by(Job.created.desc(), Job.id.desc())).all()


def summary(db, project, collection=False):
    latest = db.get(Version, project.head) if project.head else None
    takes = []
    conversation = db.get(Conversation, project.id)
    studio = db.get(StudioDraft, project.id) is not None or bool(conversation and not conversation.legacy_project)
    if collection and (studio or conversation):
        rows = db.execute(select(Job, Version, SavedTake.saved_at).join(Version, Version.id == Job.version_id)
                          .join(SavedTake, SavedTake.job_id == Job.id).where(Job.project_id == project.id)
                          .order_by(SavedTake.saved_at.desc(), Job.id.desc())).all()
        takes = [{"id": j.id, "title": v.plan["poem"]["title"], "number": v.number, "created": j.created}
                 for j, v, _ in rows]
        if rows and studio:
            latest = rows[0][1]
    return {**{k: getattr(project, k) for k in ("id", "state", "head", "created", "updated", "error")},
            **({"studio": True} if studio else {}), **({"saved_takes": takes} if studio or takes else {}),
            **({"state": "COMPLETED", "head": latest.id} if studio and takes else {}),
            "poem": latest.plan["poem"] if studio and latest else project.source["poem"], "style": (latest.plan["music_plan"]["genre"] if latest else
            project.source["user_requirements"]["music_style"]), "confirmed": bool(latest and latest.confirmed)}


def detail(db, project):
    history = visible_versions(db, project.id)
    head = db.get(Version, project.head) if project.head else None
    return {**summary(db, project), "source": project.source, "current": vinfo(head, True) if head else None,
            "versions": [vinfo(v) for v in history], "jobs": [job_info(db, j) for j in project_jobs(db, project.id)]}


def compare_with(previous, plan, **note):
    return {**note, "diff": differences(previous, plan.model_dump()),
            "locks_before": previous["locked_fields"], "locks_after": plan.locked_fields}


def create_job(db, project, version, settings, payload, experiment_id=None, condition=None):
    if not settings.ace_step_enabled:
        raise HTTPException(409, "音乐服务已停用，请检查 .env 设置。")
    if not version.confirmed:
        raise HTTPException(409, "请先确认音乐规划。")
    job = Job(project_id=project.id, version_id=version.id, mode=settings.ace_step_mode,
              model=payload["model"], payload=payload, experiment_id=experiment_id, condition=condition)
    db.add(job)
    if not experiment_id:
        project.state, project.updated = "GENERATING", now()
    db.flush()
    if not experiment_id and version.kind != "studio-take":
        from .timeline import append_archive_event
        append_archive_event(db, project, version, job)
    return job


def active_jobs(db, project):
    return db.scalar(select(Job.id).where(Job.project_id == project.id, Job.state.in_(ACTIVE)).limit(1))


def checked_head(db, project):
    if not project.head:
        raise HTTPException(409, "请先完成文学解析。")
    return db.get(Version, project.head)


def plan_for(db, ident, version):
    v = db.get(Version, version)
    if not v or v.project_id != ident or v.kind.startswith("study-"):
        raise HTTPException(404, "规划版本不存在。")
    return v

