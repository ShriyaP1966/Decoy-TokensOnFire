"""Add round_two_targeted_types column to sessions.

Revision ID: 0002_add_round_two_targeted_types
Revises: 0001_initial_schema
Create Date: 2026-12-31 16:42:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0002_add_round_two_targeted_types"
down_revision: str | Sequence[str] | None = "0001_initial_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NULLABLE_JSON_PAYLOAD = sa.JSON(none_as_null=True).with_variant(
    postgresql.JSONB(none_as_null=True),
    "postgresql",
)


def upgrade() -> None:
    op.add_column(
        "sessions",
        sa.Column("round_two_targeted_types", _NULLABLE_JSON_PAYLOAD, nullable=True),
    )


def downgrade() -> None:
    op.drop_column("sessions", "round_two_targeted_types")
