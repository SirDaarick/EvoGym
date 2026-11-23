"""Preserve declared amounts on rejected and partially accepted transfers."""

import sqlalchemy as sa
from alembic import op

revision = "0069_rental_transfer_decisions"
down_revision = "0068_branch_gym_capacity"
branch_labels = None
depends_on = None

_METHOD_STATUS = (
    "(method = 'cash' AND status = 'confirmed') OR "
    "(method = 'transfer' AND status IN ({transfer_statuses})) OR "
    "(method = 'card' AND status IN ('pending', 'confirmed', 'failed')) OR "
    "(method = 'credit' AND status = 'confirmed')"
)
_LEGACY_STATUSES = "'pending', 'under_review', 'confirmed'"
_DECLARED = (
    "declared_transfer_minor IS NULL OR "
    "(method = 'transfer' AND declared_transfer_minor > amount_minor "
    "AND ((status = 'confirmed' AND amount_minor > 0) OR (status = 'rejected' AND amount_minor = 0)))"
)
_LEGACY_TRANSITIONS = (
    "(from_status IS NULL AND to_status = 'under_review') OR "
    "(from_status IN ('under_review', 'pending', 'confirmed') AND to_status IN ('pending', 'confirmed'))"
)


def upgrade() -> None:
    with op.batch_alter_table("payments") as batch:
        batch.add_column(sa.Column("declared_transfer_minor", sa.BigInteger(), nullable=True))
        batch.drop_constraint("ck_payments_method_status", type_="check")
        batch.create_check_constraint(
            "ck_payments_method_status", _METHOD_STATUS.format(transfer_statuses=_LEGACY_STATUSES + ", 'rejected'")
        )
        batch.create_check_constraint("ck_payments_declared_transfer", _DECLARED)
    with op.batch_alter_table("payment_review_events") as batch:
        batch.drop_constraint("ck_payment_review_events_transition", type_="check")
        batch.create_check_constraint(
            "ck_payment_review_events_transition",
            _LEGACY_TRANSITIONS + " OR (from_status IN ('under_review', 'pending') AND to_status = 'rejected')",
        )


def downgrade() -> None:
    connection = op.get_bind()
    if connection.execute(sa.text(
        "SELECT 1 FROM payments WHERE declared_transfer_minor IS NOT NULL OR status = 'rejected' LIMIT 1"
    )).first() or connection.execute(sa.text(
        "SELECT 1 FROM payment_review_events WHERE to_status = 'rejected' LIMIT 1"
    )).first():
        raise RuntimeError("Cannot discard recorded rental transfer decisions.")
    with op.batch_alter_table("payment_review_events") as batch:
        batch.drop_constraint("ck_payment_review_events_transition", type_="check")
        batch.create_check_constraint("ck_payment_review_events_transition", _LEGACY_TRANSITIONS)
    with op.batch_alter_table("payments") as batch:
        batch.drop_constraint("ck_payments_declared_transfer", type_="check")
        batch.drop_constraint("ck_payments_method_status", type_="check")
        batch.drop_column("declared_transfer_minor")
        batch.create_check_constraint("ck_payments_method_status", _METHOD_STATUS.format(transfer_statuses=_LEGACY_STATUSES))
