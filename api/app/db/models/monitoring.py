"""Operational data for the developer profile. None of these tables holds request bodies or exception messages."""
from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Float, ForeignKey, Index, Integer, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

_BigId = BigInteger().with_variant(Integer, "sqlite")


class RequestStat(Base):
    """One row per hour, route and status class; `le_*` are the latency histogram buckets."""

    __tablename__ = "request_stats"

    hour: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    method: Mapped[str] = mapped_column(String(8), primary_key=True)
    route: Mapped[str] = mapped_column(String(160), primary_key=True)
    status_class: Mapped[str] = mapped_column(String(8), primary_key=True)
    requests: Mapped[int] = mapped_column(Integer, nullable=False)
    duration_ms_total: Mapped[float] = mapped_column(Float, nullable=False)
    duration_ms_max: Mapped[float] = mapped_column(Float, nullable=False)
    le_100: Mapped[int] = mapped_column(Integer, nullable=False)
    le_300: Mapped[int] = mapped_column(Integer, nullable=False)
    le_1000: Mapped[int] = mapped_column(Integer, nullable=False)
    le_3000: Mapped[int] = mapped_column(Integer, nullable=False)


class SystemSample(Base):
    """One heartbeat per minute while the API runs: the missing minutes are the downtime."""

    __tablename__ = "system_samples"

    minute: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    load_percent: Mapped[float | None] = mapped_column(Float)
    memory_percent: Mapped[float | None] = mapped_column(Float)
    disk_percent: Mapped[float | None] = mapped_column(Float)
    process_memory_mb: Mapped[float | None] = mapped_column(Float)
    database_mb: Mapped[float | None] = mapped_column(Float)
    database_connections: Mapped[int | None] = mapped_column(Integer)
    database_ping_ms: Mapped[float | None] = mapped_column(Float)


class AiUsage(Base):
    """Daily consumption of the assistant's language model."""

    __tablename__ = "ai_usage"

    day: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    model: Mapped[str] = mapped_column(String(80), primary_key=True)
    calls: Mapped[int] = mapped_column(Integer, nullable=False)
    failures: Mapped[int] = mapped_column(Integer, nullable=False)
    prompt_tokens: Mapped[int] = mapped_column(Integer, nullable=False)
    completion_tokens: Mapped[int] = mapped_column(Integer, nullable=False)


class ErrorGroup(Base):
    """Repeated failures collapse into one row; `trace` lists code locations, never values."""

    __tablename__ = "error_groups"
    __table_args__ = (
        CheckConstraint("source IN ('api', 'browser')", name="ck_error_groups_source"),
        Index("ix_error_groups_last_seen", "last_seen_at"),
    )

    fingerprint: Mapped[str] = mapped_column(String(64), primary_key=True)
    source: Mapped[str] = mapped_column(String(8), nullable=False)
    kind: Mapped[str] = mapped_column(String(160), nullable=False)
    location: Mapped[str] = mapped_column(String(200), nullable=False)
    trace: Mapped[str] = mapped_column(Text, nullable=False)
    occurrences: Mapped[int] = mapped_column(Integer, nullable=False)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_request_id: Mapped[str | None] = mapped_column(String(36))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class SystemEvent(Base):
    """Log lines worth keeping: restarts, failed requests and slow requests."""

    __tablename__ = "system_events"
    __table_args__ = (
        CheckConstraint("level IN ('info', 'warning', 'error')", name="ck_system_events_level"),
        Index("ix_system_events_occurred", "occurred_at", "id"),
    )

    id: Mapped[int] = mapped_column(_BigId, primary_key=True, autoincrement=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    level: Mapped[str] = mapped_column(String(8), nullable=False)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    method: Mapped[str | None] = mapped_column(String(8))
    route: Mapped[str | None] = mapped_column(String(160))
    status: Mapped[int | None] = mapped_column(Integer)
    duration_ms: Mapped[float | None] = mapped_column(Float)
    request_id: Mapped[str | None] = mapped_column(String(36))


class ProblemReport(Base):
    """What a person at the gym wrote in "Reportar un problema"."""

    __tablename__ = "problem_reports"
    __table_args__ = (
        CheckConstraint("kind IN ('error', 'duda', 'idea')", name="ck_problem_reports_kind"),
        CheckConstraint("status IN ('new', 'in_progress', 'resolved')", name="ck_problem_reports_status"),
        Index("ix_problem_reports_created", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True, default=uuid4)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    reporter_id: Mapped[UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("staff_users.id", ondelete="RESTRICT"), nullable=False)
    reporter_role: Mapped[str] = mapped_column(String(16), nullable=False)
    branch_id: Mapped[UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("branches.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    page: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(String(2000), nullable=False)
    browser: Mapped[str] = mapped_column(String(300), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="new", server_default="new")
    reply: Mapped[str | None] = mapped_column(String(1000))
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
