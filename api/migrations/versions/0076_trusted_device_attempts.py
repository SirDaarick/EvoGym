"""Count wrong passwords per trusted Admin device, apart from the account."""

from alembic import op
import sqlalchemy as sa

revision = "0076_trusted_device_attempts"
down_revision = "0075_monitoring"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("admin_trusted_devices",
                  sa.Column("failed_attempts", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("admin_trusted_devices", "failed_attempts")
