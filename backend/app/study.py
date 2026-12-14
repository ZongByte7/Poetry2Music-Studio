import csv
import io
import json
from random import SystemRandom

from fastapi import HTTPException
from sqlalchemy import select

from .db import Asset, Experiment, Job, Version, uid
from .library import active_jobs, checked_head, create_job, guard, job_info, plan_for, save_version, visible_versions
from .plans import assemble, compile_plan, initial_plan
from .schemas import Literature, Music, Plan, ProjectInput

DIMENSIONS = ["诗意契合度", "情感表达", "风格符合度", "歌词适配度", "整体音乐性"]


def baseline_for(db, project_id, version_id):
    return db.scalar(select(Version).where(Version.project_id == project_id, Version.kind == "study-baseline",
                                          Version.parent == version_id))


def prepare_baseline(db, project, version_id, llm, config, origin):
    version = plan_for(db, project.id, version_id)
    if version.kind != "studio-take" or baseline_for(db, project.id, version_id):
        return
    # Condition B only sees the poem, never the conversation or the final arrangement.
    source = ProjectInput(poem=version.plan["poem"])
    analysis, composition = llm.initial(source)
    plan = initial_plan(source, analysis, composition, config, origin)
    guard(db, project.id, project.head)
    if not baseline_for(db, project.id, version_id):
        save_version(db, project, plan, "study-baseline", {"mode": origin}, move_head=False, parent=version_id)
    db.commit()


def study_plans(db, project, version_id=None):
    current = plan_for(db, project.id, version_id) if version_id else checked_head(db, project)
    if not current.confirmed:
        raise HTTPException(409, "请先确认交互修改后的规划。")
    history = visible_versions(db, project.id)
    by_id = {v.id: v for v in history}
    ancestor = current
    revised = False
    while ancestor:
        if ancestor.kind == "revision" and ancestor.note.get("diff"):
            revised = True
            break
        ancestor = by_id.get(ancestor.note.get("restored_from") or ancestor.parent)
    if current.kind == "studio-take":
        initial = baseline_for(db, project.id, current.id)
        if not initial:
            raise HTTPException(409, "请先预览三组方案，以便独立规划初始对照。")
        source = ProjectInput(poem=current.plan["poem"])
    elif not revised:
        raise HTTPException(409, "条件 C 需要一次实际改变了规划的文字修改，请修改并再次确认。")
    else:
        initial = history[-1]
        source = ProjectInput.model_validate(project.source)
    final = Plan.model_validate(current.plan)
    # All three conditions arrange the original manuscript under the same repetition policy.
    source.user_requirements.auto_refrain = final.user_requirements.auto_refrain
    req, common = source.user_requirements, final.generation_spec
    empty_lit = Literature(summary="", themes=[], imagery=[], emotion_primary="", emotion_secondary=[],
                           emotion_arc=[], rhetorical_features=[], cultural_context=[], uncertainties=[])
    base = Music(genre=req.music_style, style_description="", mood=req.mood, instruments=req.instruments,
                 vocal_style=req.vocal_preference, melody_direction="", rhythm_description="", dynamics="",
                 song_structure=[], emotion_mapping=[], production_notes=req.other_requirements,
                 bpm=None, key_scale=None, time_signature=None)
    conds = []
    for name, version, analysis, music in (
        ("A", None, empty_lit, base),
        ("B", initial, Literature.model_validate(initial.plan["literary_analysis"]), Music.model_validate(initial.plan["music_plan"])),
        ("C", current, final.literary_analysis, final.music_plan)
    ):
        music = music.model_copy(update={k: getattr(final.music_plan, k) for k in ("bpm", "key_scale", "time_signature")})
        plan = assemble(source, analysis, music, "verbatim", [], common.vocal_language, common.audio_duration,
                        common.provider_parameters, [], version.plan["field_provenance"] if version else {},
                        refrain_context=(final.music_plan.vocal_style, common.caption))
        conds.append((name, version, plan))
    return conds


def create_study(db, project, version_id, settings):
    version = plan_for(db, project.id, version_id)
    guard(db, project.id, project.head if version.kind == "studio-take" else version_id)
    if active_jobs(db, project):
        raise HTTPException(409, "请等待现有生成任务结束。")
    conditions = study_plans(db, project, version_id)
    rng = SystemRandom()
    rng.shuffle(conditions)
    seed = rng.randrange(1, 2147483647)
    exp = Experiment(project_id=project.id, seed=seed, samples=[], ratings={})
    db.add(exp)
    db.flush()
    samples = []
    for label, source_version, plan in conditions:
        plan.generation_spec.provider_parameters.update({"seed": seed, "use_random_seed": False})
        frozen = save_version(db, project, plan, f"study-{label}", {"source_version": source_version.id if source_version else None},
                              confirmed=True, move_head=False)
        job = create_job(db, project, frozen, settings, compile_plan(plan), exp.id, label)
        samples.append({"code": uid()[:8], "job": job.id})
    rng.shuffle(samples)
    exp.samples = samples
    return exp


def get_study(db, ident):
    exp = db.get(Experiment, ident)
    if not exp:
        raise HTTPException(404, "实验不存在。")
    return exp


def describe(db, exp):
    revealed = len(exp.ratings) == len(exp.samples)
    rows = []
    for ref in exp.samples:
        job = db.get(Job, ref["job"])
        asset = db.scalar(select(Asset).where(Asset.job_id == job.id))
        rows.append({"code": ref["code"], "state": job.state, "asset_id": asset.id if asset else None,
                     "mode": job.mode, "error": job.error, "scores": exp.ratings.get(ref["code"]),
                     **({"condition": job.condition} if revealed else {})})
    return {"id": exp.id, "project_id": exp.project_id, "created": exp.created, "samples": rows,
            "revealed": revealed, "dimensions": DIMENSIONS}


def rate(db, ident, code, scores):
    # Acquire SQLite's writer lock before reading the ratings from concurrent browser tabs.
    from sqlalchemy import update
    db.execute(update(Experiment).where(Experiment.id == ident).values(seed=Experiment.seed))
    exp = get_study(db, ident)
    sample = next((s for s in exp.samples if s["code"] == code), None)
    if not sample or db.get(Job, sample["job"]).state != "COMPLETED":
        raise HTTPException(409, "该样本尚不能评分。")
    if len(exp.ratings) == len(exp.samples):
        raise HTTPException(409, "组别已揭示，评分已冻结。")
    exp.ratings = {**exp.ratings, code: scores}
    return describe(db, exp)


def export_study(db, exp, project, fmt):
    if len(exp.ratings) != len(exp.samples):
        raise HTTPException(409, "请先完成全部盲听评分。")
    records = []
    modes = set()
    for sample in exp.samples:
        job = db.get(Job, sample["job"])
        if job.condition in ("B", "C"):
            frozen = db.get(Version, job.version_id)
            modes.update(set(frozen.plan["field_provenance"].values()) & {"llm", "mock"})
            source_version = db.get(Version, frozen.note["source_version"])
            if source_version.note.get("mode") in ("llm", "mock"):
                modes.add(source_version.note["mode"])
    planning_mode = "mixed" if len(modes) > 1 else next(iter(modes), "unknown")
    for sample in exp.samples:
        job = db.get(Job, sample["job"])
        version = db.get(Version, job.version_id)
        source_id = version.note.get("source_version")
        trace = []
        while source_id:
            source_version = db.get(Version, source_id)
            if not source_version:
                break
            trace.append({"id": source_id, "kind": source_version.kind, "note": source_version.note})
            if source_version.kind == "study-baseline":
                break
            source_id = source_version.note.get("restored_from") or source_version.parent
        info = job_info(db, job)
        records.append({"experiment_id": exp.id, "condition": job.condition, "blind_id": sample["code"],
                        "project_id": project.id, "poem": version.plan["poem"],
                        "requirements": version.plan["user_requirements"], "plan_version": version.id,
                        "plan": version.plan, "changes": trace[::-1], "seed": exp.seed, "job": info,
                        "audio_url": "/api/assets/" + info["asset_id"], "planning_mode": planning_mode,
                        "evidence": "workflow_only" if job.mode == "mock" or planning_mode != "llm" else "single_listener",
                        **dict(zip(DIMENSIONS, exp.ratings[sample["code"]]))})
    if fmt == "json":
        return json.dumps(records, ensure_ascii=False, indent=2)
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=records[0].keys())
    writer.writeheader()
    for row in records:
        writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v for k, v in row.items()})
    return "\ufeff" + out.getvalue()

