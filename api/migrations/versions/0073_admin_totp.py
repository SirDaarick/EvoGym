"""Add TOTP 2FA columns and backup codes table for admin/owner accounts."""

from alembic import op
import sqlalchemy as sa

revision = "0073_admin_totp"
down_revision = "0072_order_transfer_shortfall"
branch_labels = None
depends_on = None

_OLD_ACTIONS = (
    "'admin_password_login_succeeded', 'admin_password_recovered', 'admin_session_revoked', "
    "'admin_device_approval_requested', 'admin_device_approved', 'admin_trusted_device_revoked', "
    "'admin_session_replaced', 'admin_refresh_reuse_detected', "
    "'enrollment_code_issued', 'enrollment_code_revoked', 'device_pairing_code_issued', 'device_paired', 'device_revoked'"
)
_NEW_ACTIONS = _OLD_ACTIONS + ", 'admin_totp_enabled', 'admin_totp_disabled'"


def upgrade() -> None:
    with op.batch_alter_table("admin_password_credentials") as batch:
        batch.add_column(sa.Column("totp_secret_encrypted", sa.String(length=512), nullable=True))
        batch.add_column(sa.Column("totp_pending_secret_encrypted", sa.String(length=512), nullable=True))
        batch.add_column(sa.Column("totp_enabled_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("totp_last_used_step", sa.BigInteger(), nullable=True))

    op.create_table(
        "admin_totp_backup_codes",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("staff_id", sa.Uuid(as_uuid=True), sa.ForeignKey("staff_users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("code_digest", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("staff_id", "code_digest", name="uq_admin_totp_backup_staff_digest"),
    )

    with op.batch_alter_table("admin_auth_events") as batch:
        batch.drop_constraint("ck_admin_auth_events_action", type_="check")
        batch.create_check_constraint("ck_admin_auth_events_action", f"action IN ({_NEW_ACTIONS})")


def downgrade() -> None:
    with op.batch_alter_table("admin_auth_events") as batch:
        batch.drop_constraint("ck_admin_auth_events_action", type_="check")
        batch.create_check_constraint("ck_admin_auth_events_action", f"action IN ({_OLD_ACTIONS})")

    op.drop_table("admin_totp_backup_codes")

    with op.batch_alter_table("admin_password_credentials") as batch:
        batch.drop_column("totp_last_used_step")
        batch.drop_column("totp_enabled_at")
        batch.drop_column("totp_pending_secret_encrypted")
        batch.drop_column("totp_secret_encrypted")
