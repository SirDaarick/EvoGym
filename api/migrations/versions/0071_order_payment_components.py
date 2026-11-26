"""Keep one primary tender per order while permitting a cash component beside a transfer."""

import sqlalchemy as sa
from alembic import op

revision = "0071_order_payment_components"
down_revision = "0070_product_refund_payout"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("payments") as batch:
        batch.add_column(sa.Column("is_primary", sa.Boolean(), nullable=False, server_default=sa.true()))
        batch.add_column(sa.Column("transfer_reference", sa.String(128), nullable=True))
        batch.drop_constraint("uq_payments_order", type_="unique")
        batch.create_unique_constraint("uq_payments_order_primary", ["order_id", "is_primary"])
        batch.create_check_constraint("ck_payments_secondary_cash", "is_primary OR (order_id IS NOT NULL AND method = 'cash')")
        batch.create_check_constraint(
            "ck_payments_transfer_reference",
            "transfer_reference IS NULL OR (method = 'transfer' AND length(trim(transfer_reference)) BETWEEN 1 AND 128)",
        )


def downgrade() -> None:
    if op.get_bind().execute(sa.text(
        "SELECT 1 FROM payments WHERE NOT is_primary OR transfer_reference IS NOT NULL LIMIT 1"
    )).first():
        raise RuntimeError("Cannot discard recorded order tender components or transfer references.")
    with op.batch_alter_table("payments") as batch:
        batch.drop_constraint("ck_payments_transfer_reference", type_="check")
        batch.drop_constraint("ck_payments_secondary_cash", type_="check")
        batch.drop_constraint("uq_payments_order_primary", type_="unique")
        batch.create_unique_constraint("uq_payments_order", ["order_id"])
        batch.drop_column("transfer_reference")
        batch.drop_column("is_primary")
