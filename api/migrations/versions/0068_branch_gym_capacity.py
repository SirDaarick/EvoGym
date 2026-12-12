"""Add gym_capacity to branches so the owner can set each branch's occupancy limit."""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0068_branch_gym_capacity"
down_revision: str | Sequence[str] | None = "0067_shift_closing_draft"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Existing branches keep the capacity the code used until now.
    op.add_column("branches", sa.Column("gym_capacity", sa.Integer(), nullable=False, server_default="50"))


def downgrade() -> None:
    op.drop_column("branches", "gym_capacity")
