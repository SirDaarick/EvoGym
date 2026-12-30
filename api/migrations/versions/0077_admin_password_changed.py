"""Allow the audit action for an Admin who changes their own password."""

from alembic import op

revision = "0077_admin_password_changed"
down_revision = "0076_trusted_device_attempts"
branch_labels = None
depends_on = None

_OLD_ACTIONS = (
    "'admin_password_login_succeeded', 'admin_password_recovered', 'admin_session_revoked', "
    "'admin_device_approval_requested', 'admin_device_approved', 'admin_trusted_device_revoked', "
    "'admin_session_replaced', 'admin_refresh_reuse_detected', "
    "'enrollment_code_issued', 'enrollment_code_revoked', 'device_pairing_code_issued', 'device_paired', 'device_revoked', "
    "'admin_totp_enabled', 'admin_totp_disabled'"
)


def _replace(actions: str) -> None:
    with op.batch_alter_table("admin_auth_events") as batch:
        batch.drop_constraint("ck_admin_auth_events_action", type_="check")
        batch.create_check_constraint("ck_admin_auth_events_action", f"action IN ({actions})")


def upgrade() -> None:
    _replace(_OLD_ACTIONS + ", 'admin_password_changed'")


def downgrade() -> None:
    # Fails on purpose once such an event exists: audit rows are never rewritten.
    _replace(_OLD_ACTIONS)
