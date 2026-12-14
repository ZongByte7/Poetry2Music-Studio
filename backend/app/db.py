from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, ForeignKey, Integer, String, UniqueConstraint, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def uid():
    return uuid4().hex


class Base(DeclarativeBase):
    pass


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    source: Mapped[dict] = mapped_column(JSON)
    state: Mapped[str] = mapped_column(default="EMPTY")
    head: Mapped[str | None]
    error: Mapped[str] = mapped_column(default="")
    created: Mapped[str] = mapped_column(default=now)
    updated: Mapped[str] = mapped_column(default=now)


class Version(Base):
    __tablename__ = "plan_versions"
    __table_args__ = (UniqueConstraint("project_id", "number"),)
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    number: Mapped[int]
    parent: Mapped[str | None]
    kind: Mapped[str]
    confirmed: Mapped[bool]
    plan: Mapped[dict] = mapped_column(JSON)
    note: Mapped[dict] = mapped_column(JSON)
    created: Mapped[str] = mapped_column(default=now)


class Experiment(Base):
    __tablename__ = "research_experiments"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    samples: Mapped[list] = mapped_column(JSON)
    ratings: Mapped[dict] = mapped_column(JSON, default=dict)
    seed: Mapped[int] = mapped_column(Integer)
    created: Mapped[str] = mapped_column(default=now)


class Job(Base):
    __tablename__ = "generation_jobs"
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    version_id: Mapped[str] = mapped_column(ForeignKey("plan_versions.id", ondelete="CASCADE"))
    experiment_id: Mapped[str | None] = mapped_column(ForeignKey("research_experiments.id", ondelete="CASCADE"))
    condition: Mapped[str | None]
    mode: Mapped[str]
    payload: Mapped[dict] = mapped_column(JSON)
    model: Mapped[str]
    state: Mapped[str] = mapped_column(default="QUEUED", index=True)
    remote_id: Mapped[str | None]
    result: Mapped[dict] = mapped_column(JSON, default=dict)
    error: Mapped[str] = mapped_column(default="")
    created: Mapped[str] = mapped_column(default=now)
    started: Mapped[str | None]
    finished: Mapped[str | None]


class Asset(Base):
    __tablename__ = "generation_assets"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=uid)
    job_id: Mapped[str] = mapped_column(ForeignKey("generation_jobs.id", ondelete="CASCADE"), unique=True)
    filename: Mapped[str]
    mime: Mapped[str]


class StudioDraft(Base):
    __tablename__ = "studio_drafts"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    messages: Mapped[list] = mapped_column(JSON)
    arrangement: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    planned_messages: Mapped[int] = mapped_column(default=0)
    revision: Mapped[int] = mapped_column(default=0)


class SavedTake(Base):
    __tablename__ = "saved_takes"
    job_id: Mapped[str] = mapped_column(ForeignKey("generation_jobs.id", ondelete="CASCADE"), primary_key=True)
    saved_at: Mapped[str] = mapped_column(default=now)


class Conversation(Base):
    __tablename__ = "studio_conversations"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    mode: Mapped[str]
    legacy_project: Mapped[bool] = mapped_column(default=False)
    reply_pending: Mapped[bool] = mapped_column(default=False)
    title: Mapped[str]
    author: Mapped[str]
    status: Mapped[str]
    messages: Mapped[list] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(default=0)


def database(directory):
    directory.mkdir(parents=True, exist_ok=True)
    engine = create_engine("sqlite:///" + (directory / "studio.sqlite3").as_posix(),
                           connect_args={"check_same_thread": False, "timeout": 12})

    @event.listens_for(engine, "connect")
    def enable_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA journal_mode=WAL")

    Base.metadata.create_all(engine)
    return sessionmaker(engine, expire_on_commit=False, info={"studio_directory": directory})

