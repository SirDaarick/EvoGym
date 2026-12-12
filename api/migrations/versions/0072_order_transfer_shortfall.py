"""Allow a debt whose entire principal came from a finalized transfer."""

from alembic import op
import sqlalchemy as sa

revision = "0072_order_transfer_shortfall"
down_revision = "0071_order_payment_components"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("membership_debts") as batch:
        batch.drop_constraint("ck_membership_debts_positive_amount", type_="check")
        batch.create_check_constraint("ck_membership_debts_nonnegative_amount", "initial_outstanding_minor >= 0")


def downgrade() -> None:
    if op.get_bind().execute(sa.text("SELECT 1 FROM membership_debts WHERE initial_outstanding_minor = 0 LIMIT 1")).first():
        raise RuntimeError("Cannot discard debts created by transfer decisions.")
    with op.batch_alter_table("membership_debts") as batch:
        batch.drop_constraint("ck_membership_debts_nonnegative_amount", type_="check")
        batch.create_check_constraint("ck_membership_debts_positive_amount", "initial_outstanding_minor > 0")
