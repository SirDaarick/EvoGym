"""Store whether Admin accounts must set up the authenticator before using the panel."""

from alembic import op
import sqlalchemy as sa

revision = "0078_admin_access_settings"
down_revision = "0077_admin_password_changed"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "admin_access_settings",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("totp_required", sa.Boolean(), nullable=False),
        sa.Column("updated_by", sa.Uuid(as_uuid=True), sa.ForeignKey("staff_users.id"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("id = 1", name="ck_admin_access_settings_single"),
    )


def downgrade() -> None:
    op.drop_table("admin_access_settings")
