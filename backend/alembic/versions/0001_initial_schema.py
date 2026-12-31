"""Create initial schema for claims, sessions, session_items, events, and decisions.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-31 00:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial_schema"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_JSON_PAYLOAD = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "claims",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("claim_ref", sa.String(length=128), nullable=False),
        sa.Column("bill", _JSON_PAYLOAD, nullable=False),
        sa.Column("genuine_summary", _JSON_PAYLOAD, nullable=False),
        sa.Column("data_version", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("claim_ref"),
    )

    op.create_table(
        "sessions",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("reviewer_id", sa.String(length=64), nullable=False),
        sa.Column("nickname", sa.String(length=20), nullable=False),
        sa.Column("team_code", sa.String(length=12), nullable=True),
        sa.Column("token_hash", sa.String(length=128), nullable=False),
        sa.Column("current_round", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("current_round IN (1, 2)", name="ck_sessions_current_round"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("reviewer_id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index("ix_sessions_team_code", "sessions", ["team_code"], unique=False)

    op.create_table(
        "session_items",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("session_id", sa.String(length=64), nullable=False),
        sa.Column("claim_id", sa.String(length=64), nullable=False),
        sa.Column("round", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("shown_summary", _JSON_PAYLOAD, nullable=False),
        sa.Column("planted", _JSON_PAYLOAD, nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("position >= 1", name="ck_session_items_position"),
        sa.CheckConstraint("round IN (1, 2)", name="ck_session_items_round"),
        sa.ForeignKeyConstraint(["claim_id"], ["claims.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["session_id"], ["sessions.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "session_id",
            "round",
            "position",
            name="uq_session_items_session_round_position",
        ),
    )
    op.create_index("ix_session_items_claim_id", "session_items", ["claim_id"], unique=False)
    op.create_index("ix_session_items_session_id", "session_items", ["session_id"], unique=False)

    op.create_table(
        "events",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("session_item_id", sa.String(length=64), nullable=False),
        sa.Column("type", sa.String(length=32), nullable=False),
        sa.Column("t_ms", sa.Integer(), nullable=False),
        sa.Column("target", sa.String(length=32), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "target IS NULL OR target IN ('patient', 'dates', 'amounts', 'exclusions')",
            name="ck_events_target",
        ),
        sa.CheckConstraint("t_ms >= 0", name="ck_events_t_ms"),
        sa.CheckConstraint(
            "type IN ('item_shown', 'bill_opened', 'section_opened', "
            "'summary_scrolled', 'decision_made')",
            name="ck_events_type",
        ),
        sa.ForeignKeyConstraint(["session_item_id"], ["session_items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_events_session_item_id", "events", ["session_item_id"], unique=False)
    op.create_index(
        "uq_events_item_type_tms_target",
        "events",
        ["session_item_id", "type", "t_ms", sa.text("COALESCE(target, '')")],
        unique=True,
    )

    op.create_table(
        "decisions",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("session_item_id", sa.String(length=64), nullable=False),
        sa.Column("decision", sa.String(length=16), nullable=False),
        sa.Column("flagged_field", sa.String(length=32), nullable=True),
        sa.Column("duration_ms", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint("decision IN ('approve', 'flag')", name="ck_decisions_decision"),
        sa.CheckConstraint("duration_ms >= 0", name="ck_decisions_duration_ms"),
        sa.CheckConstraint(
            "(decision = 'approve' AND flagged_field IS NULL) OR "
            "(decision = 'flag' AND flagged_field IN "
            "('patient', 'dates', 'amounts', 'exclusions'))",
            name="ck_decisions_flagged_field_matches_decision",
        ),
        sa.ForeignKeyConstraint(["session_item_id"], ["session_items.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("session_item_id"),
    )


def downgrade() -> None:
    op.drop_table("decisions")
    op.drop_index("uq_events_item_type_tms_target", table_name="events")
    op.drop_index("ix_events_session_item_id", table_name="events")
    op.drop_table("events")
    op.drop_index("ix_session_items_session_id", table_name="session_items")
    op.drop_index("ix_session_items_claim_id", table_name="session_items")
    op.drop_table("session_items")
    op.drop_index("ix_sessions_team_code", table_name="sessions")
    op.drop_table("sessions")
    op.drop_table("claims")
