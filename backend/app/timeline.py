"""The persisted timeline owns order and edits. Audio and progress belong to immutable job IDs."""
from collections import defaultdict
from functools import lru_cache

from sqlalchemy import case, select, update
from sqlalchemy.dialects.sqlite import insert

from .ace import asset_path
from .db import Asset, Conversation, Job, Project, SavedTake, StudioDraft, Version, uid
from .jobs import ACTIVE
from .library import project_jobs, project_or_404, visible_versions
from .plans import REFRAIN_FROM_SECONDS, refrain_lyrics
from .studio_schemas import Arrangement, PlanParams
from .wavfile import waveform


def text_message(role, content, **extra):
    return {"id": uid(), "type": "text", "role": role, "content": content, **extra}


def plan_card(data, state="open"):
    return {"id": uid(), "type": "plan_card", "role": "assistant", "state": state, **data}


def pair(job):
    return {"id": "making-" + job.id, "type": "generating_pair", "role": "assistant", "job_id": job.id}


def append_archive_event(db, project, version, job=None):
    """Edits made in the original version editor also appear in an already-opened timeline."""
    row = db.get(Conversation, project.id)
    if not row or not row.legacy_project:
        return
    messages = list(row.messages)
    if messages[-1].get("state") == "open":
        messages[-1] = {**messages[-1], "state": "confirmed" if job else "adjusted"}
    if job:
        messages.append(pair(job))
    else:
        if version.note.get("instruction"):
            messages.append(text_message("user", version.note["instruction"]))
        messages.append(plan_card(version_plan(version)))
    poem = version.plan["poem"]
    db.execute(update(Conversation).where(Conversation.project_id == project.id).values(messages=messages,
               status="generating" if job else "planning", title=poem["title"], author=poem.get("author", ""),
               revision=Conversation.revision + 1, reply_pending=False))


def split_sheet(sheet):
    return {"params": sheet.model_dump(exclude={"notes"}), "prompt": sheet.notes or "按诗词句读安排旋律，在句末留白。"}


def version_plan(version):
    if "arrangement" in version.note:
        return split_sheet(Arrangement.model_validate(version.note["arrangement"]))
    plan = version.plan
    music, spec = plan["music_plan"], plan["generation_spec"]
    options = spec["provider_parameters"]
    params = PlanParams(poem=plan["poem"], lyrics=plan["lyrics_plan"]["singing_lyrics"], music_style=music["genre"],
                        auto_refrain=plan["user_requirements"].get("auto_refrain", True),
                        vocal_style=music["vocal_style"], mood=music["mood"], instruments=music["instruments"],
                        bpm=music["bpm"], vocal_language=spec["vocal_language"], audio_duration=spec["audio_duration"],
                        seed=options.get("seed"), steps=options.get("inference_steps", 8))
    return {"params": params.model_dump(), "prompt": spec["caption"] or "依诗句自然收束。"}


@lru_cache(maxsize=96)
def archived_waveform(path, modified):
    with path.open("rb") as stream:
        return waveform(stream)


def recording(db, job):
    asset = db.scalar(select(Asset).where(Asset.job_id == job.id))
    peaks = job.result.get("waveform", [])
    if asset and not peaks:
        path = asset_path(db.info["studio_directory"], asset.filename)
        try:
            peaks = archived_waveform(path, path.stat().st_mtime_ns)
        except (OSError, ValueError):
            peaks = []
    delivering = job.state == "COMPLETED" and job.result.get("studio_delivery") in ("pending", "delivering")
    return {**{k: getattr(job, k) for k in ("id", "mode", "version_id", "created", "finished", "error")},
            "state": "DELIVERING" if delivering else job.state,
            "asset_id": asset.id if asset else None, "progress": 1 if job.state == "COMPLETED" else job.result.get("progress"),
            "stage": "制作人正在收录" if delivering else job.result.get("stage", ""), "waveform": peaks,
            "saved": db.get(SavedTake, job.id) is not None, "demo_melody": bool(job.result.get("demo_melody"))}


def materialize(db, messages):
    visible = []
    for message in messages:
        if message["type"] != "generating_pair":
            if message["type"] == "plan_card" and message["state"] == "open":
                params = message["params"]
                script = refrain_lyrics(params["lyrics"], params["vocal_style"], message["prompt"])
                if script:
                    message = {**message, "refrain": {"from_seconds": REFRAIN_FROM_SECONDS, "lyrics": script}}
            visible.append(message)
            continue
        job = db.get(Job, message["job_id"])
        data = version_plan(db.get(Version, job.version_id))
        take = recording(db, job)
        script = job.payload["lyrics"]
        if visible and visible[-1].get("state") == "confirmed" and visible[-1]["type"] == "plan_card":
            visible[-1] = {**visible[-1], "performance_lyrics": script}
        visible.append({**message, **data, "take": take})
        if take["state"] == "COMPLETED" and take["asset_id"]:
            card = job.result.get("producer_card", {"type": "result_card", "content": ""})
            visible.append({"id": "result-" + job.id, **card, "role": "assistant", **data, "take": take,
                            "performance_lyrics": script})
    return visible


def current_channels(messages):
    params, prompt = {}, ""
    for m in messages:
        if "params" in m:
            params.update(m["params"])
        if m.get("prompt"):
            prompt = m["prompt"]
    return params, prompt


def resolved_status(status, job_state):
    if status == "generating" and job_state not in (*ACTIVE, "DELIVERING"):
        return "completed" if job_state == "COMPLETED" else "planning"
    return status


def record(db, row):
    messages = materialize(db, row.messages)
    last = messages[-1]
    status = resolved_status(row.status, last.get("take", {}).get("state"))
    params, prompt = current_channels(messages)
    return {"id": row.project_id, "title": row.title, "author": row.author, "mode": row.mode, "status": status,
            "revision": row.revision, "reply_pending": row.reply_pending,
            "updated": db.get(Project, row.project_id).updated, "messages": messages,
            "params": params, "prompt": prompt}


def legacy_events(db, project, draft):
    jobs = list(reversed(project_jobs(db, project.id)))
    if draft:
        events = [text_message(m["role"], m["content"]) for m in draft.messages]
        slots = defaultdict(list)
        for job in jobs:
            version = db.get(Version, job.version_id)
            position = min(len(events), version.note.get("message_count", len(events)))
            slots[position].extend([plan_card(version_plan(version), "confirmed"), pair(job)])
        latest = db.get(Version, jobs[-1].version_id).note if jobs else {}
        position = min(draft.planned_messages, len(events))
        if draft.arrangement and (not jobs or position > latest.get("message_count", 0) or
                jobs[-1].state in ("CANCELLED", "FAILED") or draft.arrangement != latest.get("arrangement")):
            state = "open" if position == len(events) else "adjusted"
            slots[position].append(plan_card(split_sheet(Arrangement.model_validate(draft.arrangement)), state))
        timeline = list(slots[0])
        for i, msg in enumerate(events, 1):
            timeline.append(msg)
            timeline.extend(slots[i])
        return timeline
    poem = project.source["poem"]
    timeline = [text_message("user", poem["title"] + "\n" + poem["original_text"])]
    by_version = defaultdict(list)
    for job in jobs:
        by_version[job.version_id].append(job)
    for v in reversed(visible_versions(db, project.id)):
        if v.note.get("instruction"):
            timeline.append(text_message("user", v.note["instruction"]))
        state = "confirmed" if v.confirmed else "adjusted"
        timeline.append(plan_card(version_plan(v), state))
        timeline.extend(pair(job) for job in by_version[v.id])
    if timeline[-1]["type"] == "plan_card":
        timeline[-1]["state"] = "open"
    return timeline


def get_session(db, ident, config):
    row = db.get(Conversation, ident)
    if row:
        return row
    project = project_or_404(db, ident)
    draft = db.get(StudioDraft, ident)
    messages = legacy_events(db, project, draft)
    tail = messages[-1]
    last = next((m for m in reversed(messages) if m["type"] == "plan_card"), None)
    poem = last["params"]["poem"] if last else project.source["poem"]
    job = next((db.get(Job, m["job_id"]) for m in reversed(messages) if m["type"] == "generating_pair"), None)
    mode = ("demo" if job.mode == "mock" else "live") if job else config.default_studio_mode
    status = "generating" if tail["type"] == "generating_pair" else (
        "planning" if tail.get("state") == "open" else "discussing")
    db.execute(insert(Conversation).values(project_id=ident, messages=messages, mode=mode, status=status,
               title=poem["title"], author=poem.get("author", ""), legacy_project=draft is None)
               .on_conflict_do_nothing(index_elements=["project_id"]))
    db.commit()
    return db.get(Conversation, ident)


def session_list(db, config):
    # Only list metadata for current sessions. Old records are converted on first open.
    state = case(((Job.state == "COMPLETED") & Job.result["studio_delivery"].as_string().in_(["pending", "delivering"]),
                  "DELIVERING"), else_=Job.state)
    latest = select(state).where(Job.project_id == Project.id, Job.experiment_id.is_(None)).order_by(
        Job.created.desc(), Job.id.desc()).limit(1).scalar_subquery()
    rows = db.execute(select(Project, Conversation.title, Conversation.author, Conversation.status, Conversation.mode,
                      latest).outerjoin(Conversation).order_by(Project.updated.desc(), Project.id))
    result = []
    for project, title, author, status, mode, job_state in rows:
        if status is None:
            draft = db.get(StudioDraft, project.id)
            version = db.get(Version, project.head) if project.head else None
            poem = (draft.arrangement if draft and draft.arrangement else version.plan if version else project.source)["poem"]
            title, author = poem["title"], poem.get("author", "")
            job = db.scalar(select(Job).where(Job.project_id == project.id, Job.experiment_id.is_(None)).order_by(
                Job.created.desc(), Job.id.desc()).limit(1)) if job_state else None
            mode = ("demo" if job.mode == "mock" else "live") if job else config.default_studio_mode
            if job_state in ACTIVE:
                status = "generating"
            elif draft:
                status = "planning" if draft.arrangement and draft.planned_messages == len(draft.messages) else "discussing"
                if job:
                    note = db.get(Version, job.version_id).note
                    if note.get("message_count") == len(draft.messages) and draft.arrangement == note.get("arrangement"):
                        status = "generating"
            elif job and project.head == job.version_id:
                status = "generating"
            else:
                status = "planning" if version else "discussing"
        result.append({"id": project.id, "title": title, "author": author, "mode": mode, "updated": project.updated,
                       "status": resolved_status(status, job_state)})
    return result
