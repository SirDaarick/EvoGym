"""Add the developer flag, operational monitoring tables and problem reports."""

from alembic import op
import sqlalchemy as sa

revision = "0075_monitoring"
down_revision = "0074_documents"
branch_labels = None
depends_on = None

_TIME = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.add_column("admin_password_credentials",
                  sa.Column("is_developer", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.create_table(
        "request_stats",
        sa.Column("hour", _TIME, primary_key=True),
        sa.Column("method", sa.String(8), primary_key=True),
        sa.Column("route", sa.String(160), primary_key=True),
        sa.Column("status_class", sa.String(8), primary_key=True),
        sa.Column("requests", sa.Integer(), nullable=False),
        sa.Column("duration_ms_total", sa.Float(), nullable=False),
        sa.Column("duration_ms_max", sa.Float(), nullable=False),
        *(sa.Column(f"le_{limit}", sa.Integer(), nullable=False) for limit in (100, 300, 1000, 3000)),
    )
    op.create_table(
        "system_samples",
        sa.Column("minute", _TIME, primary_key=True),
        *(sa.Column(name, sa.Float()) for name in (
            "load_percent", "memory_percent", "disk_percent", "process_memory_mb", "database_mb")),
        sa.Column("database_connections", sa.Integer()),
        sa.Column("database_ping_ms", sa.Float()),
    )
    op.create_table(
        "ai_usage",
        sa.Column("day", _TIME, primary_key=True),
        sa.Column("model", sa.String(80), primary_key=True),
        *(sa.Column(name, sa.Integer(), nullable=False) for name in (
            "calls", "failures", "prompt_tokens", "completion_tokens")),
    )
    op.create_table(
        "error_groups",
        sa.Column("fingerprint", sa.String(64), primary_key=True),
        sa.Column("source", sa.String(8), nullable=False),
        sa.Column("kind", sa.String(160), nullable=False),
        sa.Column("location", sa.String(200), nullable=False),
        sa.Column("trace", sa.Text(), nullable=False),
        sa.Column("occurrences", sa.Integer(), nullable=False),
        sa.Column("first_seen_at", _TIME, nullable=False),
        sa.Column("last_seen_at", _TIME, nullable=False),
        sa.Column("last_request_id", sa.String(36)),
        sa.Column("resolved_at", _TIME),
        sa.CheckConstraint("source IN ('api', 'browser')", name="ck_error_groups_source"),
    )
    op.create_index("ix_error_groups_last_seen", "error_groups", ["last_seen_at"])
    op.create_table(
        "system_events",
        sa.Column("id", sa.BigInteger().with_variant(sa.Integer(), "sqlite"), primary_key=True, autoincrement=True),
        sa.Column("occurred_at", _TIME, nullable=False),
        sa.Column("level", sa.String(8), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("method", sa.String(8)),
        sa.Column("route", sa.String(160)),
        sa.Column("status", sa.Integer()),
        sa.Column("duration_ms", sa.Float()),
        sa.Column("request_id", sa.String(36)),
        sa.CheckConstraint("level IN ('info', 'warning', 'error')", name="ck_system_events_level"),
    )
    op.create_index("ix_system_events_occurred", "system_events", ["occurred_at", "id"])
    op.create_table(
        "problem_reports",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("created_at", _TIME, nullable=False, server_default=sa.func.now()),
        sa.Column("reporter_id", sa.Uuid(as_uuid=True), sa.ForeignKey("staff_users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("reporter_role", sa.String(16), nullable=False),
        sa.Column("branch_id", sa.Uuid(as_uuid=True), sa.ForeignKey("branches.id", ondelete="RESTRICT")),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("page", sa.String(200), nullable=False),
        sa.Column("description", sa.String(2000), nullable=False),
        sa.Column("browser", sa.String(300), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="new"),
        sa.Column("reply", sa.String(1000)),
        sa.Column("updated_at", _TIME),
        sa.CheckConstraint("kind IN ('error', 'duda', 'idea')", name="ck_problem_reports_kind"),
        sa.CheckConstraint("status IN ('new', 'in_progress', 'resolved')", name="ck_problem_reports_status"),
    )
    op.create_index("ix_problem_reports_created", "problem_reports", ["created_at"])


def downgrade() -> None:
    for table in ("problem_reports", "system_events", "error_groups", "ai_usage", "system_samples", "request_stats"):
        op.drop_table(table)
    with op.batch_alter_table("admin_password_credentials") as batch:
        batch.drop_column("is_developer")
