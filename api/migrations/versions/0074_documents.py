"""Add documents shared by the administrator with reception."""

from alembic import op
import sqlalchemy as sa

revision = "0074_documents"
down_revision = "0073_admin_totp"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "documents",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column("category", sa.String(length=40), nullable=False),
        sa.Column("file_name", sa.String(length=180), nullable=False),
        sa.Column("content_type", sa.String(length=120), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.Column("uploaded_by", sa.Uuid(as_uuid=True), sa.ForeignKey("staff_users.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("length(trim(title)) > 0", name="ck_documents_title"),
        sa.CheckConstraint("size_bytes > 0 AND size_bytes <= 10485760", name="ck_documents_size"),
    )


def downgrade() -> None:
    op.drop_table("documents")
