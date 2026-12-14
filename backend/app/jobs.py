from datetime import datetime, timezone
from threading import Event, Lock, Thread

from sqlalchemy import select, update

from .ace import Progress, TemporaryServiceError, asset_path, demo_melody, playback_fixture
from .db import Asset, Conversation, Job, Project, Version, now
from .providers import MockPlanner, ServiceError
from .wavfile import waveform

ACTIVE = ("QUEUED", "SUBMITTING", "RUNNING")


class JobWorker:
    def __init__(self, sessions, settings, ace, producer=None):
        self.sessions, self.config, self.ace = sessions, settings, ace
        self.producer = producer
        self.stop_event = Event()
        self.task_lock = Lock()
        self.thread = Thread(target=self.run, daemon=True, name="studio-audio")
        (settings.directory / "audio").mkdir(exist_ok=True)

    def start(self):
        with self.sessions.begin() as db:
            db.execute(update(Conversation).where(Conversation.reply_pending.is_(True)).values(reply_pending=False))
            for job in db.scalars(select(Job).where(Job.result["studio_delivery"].as_string() == "delivering")):
                job.result = {**job.result, "studio_delivery": "ready"}
            for project in db.scalars(select(Project).where(Project.state.in_(["ANALYZING", "REVISING"]))):
                project.state, project.error = "FAILED", "工作室已重启，保留了上次保存的内容。"
            for job in db.scalars(select(Job).where(Job.state == "SUBMITTING")):
                self.finish(db, job, "FAILED", "提交时服务中断，请核对音乐服务记录后手动重试。")
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        self.thread.join(timeout=70)

    def run(self):
        while not self.stop_event.is_set():
            self.tick()
            self.stop_event.wait(0.65)

    def finish(self, db, job, state, error=""):
        job.state, job.error, job.finished = state, error, now()
        if not job.experiment_id:
            project = db.get(Project, job.project_id)
            project.state, project.error, project.updated = state, error, now()

    def tick(self):
        self.process_music()
        self.deliver_recording()

    def deliver_recording(self):
        with self.sessions() as db:
            job = db.scalar(select(Job).where(Job.state == "COMPLETED",
                            Job.result["studio_delivery"].as_string() == "pending").order_by(Job.finished).limit(1))
            if not job:
                return
            sheet = db.get(Version, job.version_id).note["arrangement"]
            context = {"title": sheet["poem"]["title"], "params": {k: v for k, v in sheet.items()
                       if k not in ("poem", "lyrics", "notes")}, "prompt": sheet["notes"], "state": "completed"}
            job.result = {**job.result, "studio_delivery": "delivering"}
            db.commit()
            producer = MockPlanner() if job.mode == "mock" else self.producer
            try:
                card = producer.deliver(context).model_dump()
            except (ServiceError, ValueError):
                card = {"type": "result_card", "content": "录音已就绪，可以试听或导出。"}
            job.result = {**job.result, "studio_delivery": "ready", "producer_card": card}
            db.commit()

    def process_music(self):
        with self.task_lock, self.sessions() as db:
            job = db.scalar(select(Job).where(Job.state.in_(ACTIVE))
                            .order_by(Job.started.is_(None), Job.created, Job.id).limit(1))
            if not job:
                return
            try:
                if job.state == "QUEUED":
                    claimed = db.execute(update(Job).where(Job.id == job.id, Job.state == "QUEUED")
                                         .values(state="SUBMITTING", started=now()))
                    db.commit()
                    if not claimed.rowcount:
                        return
                    if job.mode == "mock":
                        job.remote_id = "mock-" + job.id
                    else:
                        job.remote_id, api_version = self.ace.submit(job.payload)
                        job.result = {**job.result, "api_version": api_version, "adapter_release": "v0.1.8",
                                      "configured_model_revision": self.config.ace_step_model_revision}
                    job.state = "RUNNING"
                    db.commit()
                    return
                elapsed = (datetime.now(timezone.utc) - datetime.fromisoformat(job.started)).total_seconds()
                demo = job.mode == "mock" and job.result.get("demo_melody")
                if demo and elapsed < 10:
                    stage = "词韵解析" if elapsed < 2 else "声学扩散生成" if elapsed < 8 else "波形渲染"
                    job.result = {**job.result, "progress": round(elapsed / 10, 2), "stage": stage}
                    db.commit()
                    return
                if elapsed > self.config.ace_step_timeout:
                    raise ServiceError("等待音乐服务超时。远端任务可能仍在运行，请核对后重试。")
                try:
                    result = {"mock": True, "description": "2 秒播放测试音，无真实歌曲"} if job.mode == "mock" else self.ace.result(job.remote_id)
                except TemporaryServiceError:
                    # The service may block status reads while loading weights on the first job.
                    return
                if result is None:
                    return
                if isinstance(result, Progress):
                    if job.result.get("progress") != result.value or job.result.get("stage") != result.stage:
                        job.result = {**job.result, "progress": result.value, "stage": result.stage}
                        db.commit()
                    return
                target = asset_path(self.config.directory, job.id + ".wav")
                partial = target.with_suffix(".part")
                try:
                    if demo:
                        seed = job.payload.get("seed", int(job.id[:8], 16))
                        demo_melody(partial, job.payload, seed)
                        result = {"mock": True, "description": "本地合成的五声音阶演示旋律", "seed_value": seed}
                    elif job.mode == "mock":
                        playback_fixture(partial)
                    else:
                        self.ace.download(result["file"], partial)
                    with partial.open("rb") as stream:
                        peaks = waveform(stream)
                    partial.replace(target)
                finally:
                    partial.unlink(missing_ok=True)
                metadata = {k: result[k] for k in ("mock", "description", "metas", "dit_model", "lm_model",
                                                   "seed_value", "prompt", "lyrics", "generation_info", "progress", "stage") if k in result}
                job.result = {**{k: v for k, v in job.result.items() if k not in ("progress", "stage")}, **metadata,
                              "waveform": peaks}
                db.add(Asset(job_id=job.id, filename=target.name, mime="audio/wav"))
                self.finish(db, job, "COMPLETED")
            except (ServiceError, OSError, ValueError, TypeError) as error:
                self.finish(db, job, "FAILED", str(error) if isinstance(error, ServiceError) else "音乐结果无法保存或解析。")
            db.commit()

