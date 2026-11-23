"""Allow completed outbound product refunds to be recorded as bank transfers."""

import sqlalchemy as sa
from alembic import op

revision = "0070_product_refund_payout"
down_revision = "0069_rental_transfer_decisions"
branch_labels = None
depends_on = None
_CONSTRAINT = "ck_product_refunds_payout_method"


def upgrade() -> None:
    with op.batch_alter_table("product_refunds") as batch:
        batch.drop_constraint(_CONSTRAINT, type_="check")
        batch.create_check_constraint(_CONSTRAINT, "payout_method IN ('cash', 'card', 'transfer')")


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM product_refunds WHERE payout_method = 'transfer' LIMIT 1")).first():
        raise RuntimeError("Cannot discard recorded transfer payouts.")
    with op.batch_alter_table("product_refunds") as batch:
        batch.drop_constraint(_CONSTRAINT, type_="check")
        batch.create_check_constraint(_CONSTRAINT, "payout_method IN ('cash', 'card')")
