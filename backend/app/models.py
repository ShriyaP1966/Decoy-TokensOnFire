"""SQLAlchemy 2 ORM models for Decoy."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

JsonPayload = JSON().with_variant(JSONB(), "postgresql")
NullableJsonPayload = JSON(none_as_null=True).with_variant(
    JSONB(none_as_null=True),
    "postgresql",
)

VALID_SECTIONS = ("patient", "dates", "amounts", "exclusions")
VALID_EVENT_TYPES = (
    "item_shown",
    "bill_opened",
    "section_opened",
    "summary_scrolled",
    "decision_made",
)
VALID_DECISIONS = ("approve", "flag")


def _new_id() -> str:
    return str(uuid.uuid4())


def _sql_in_list(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{item}'" for item in values)


class Claim(Base):
    """Source claim bill and genuine AI summary loaded from the database."""

    __tablename__ = "claims"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    claim_ref: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    bill: Mapped[dict[str, Any]] = mapped_column(JsonPayload, nullable=False)
    genuine_summary: Mapped[dict[str, Any]] = mapped_column(JsonPayload, nullable=False)
    data_version: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class SessionRecord(Base):
    """Reviewer session with no expiry and hashed token storage."""

    __tablename__ = "sessions"
    __table_args__ = (
        CheckConstraint("current_round IN (1, 2)", name="ck_sessions_current_round"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    reviewer_id: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        unique=True,
        default=_new_id,
    )
    nickname: Mapped[str] = mapped_column(String(20), nullable=False)
    team_code: Mapped[str | None] = mapped_column(String(12), nullable=True, index=True)
    token_hash: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)
    current_round: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default=text("1"),
    )
    round_two_targeted_types: Mapped[list[str] | None] = mapped_column(
        NullableJsonPayload,
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class SessionItem(Base):
    """Assigned claim shown at a round position within a reviewer session."""

    __tablename__ = "session_items"
    __table_args__ = (
        UniqueConstraint(
            "session_id",
            "round",
            "position",
            name="uq_session_items_session_round_position",
        ),
        CheckConstraint("round IN (1, 2)", name="ck_session_items_round"),
        CheckConstraint("position >= 1", name="ck_session_items_position"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    session_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("sessions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    claim_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("claims.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    round: Mapped[int] = mapped_column(Integer, nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    shown_summary: Mapped[dict[str, Any]] = mapped_column(JsonPayload, nullable=False)
    planted: Mapped[dict[str, Any] | None] = mapped_column(NullableJsonPayload, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


class Event(Base):
    """Interaction event recorded during review; duplicates ignored via unique index."""

    __tablename__ = "events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    session_item_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("session_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    t_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    target: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    __table_args__ = (
        CheckConstraint(f"type IN ({_sql_in_list(VALID_EVENT_TYPES)})", name="ck_events_type"),
        CheckConstraint("t_ms >= 0", name="ck_events_t_ms"),
        CheckConstraint(
            f"target IS NULL OR target IN ({_sql_in_list(VALID_SECTIONS)})",
            name="ck_events_target",
        ),
        Index(
            "uq_events_item_type_tms_target",
            session_item_id,
            type,
            t_ms,
            func.coalesce(target, ""),
            unique=True,
        ),
    )


class Decision(Base):
    """Reviewer decision for a session item (at most one per item)."""

    __tablename__ = "decisions"
    __table_args__ = (
        CheckConstraint(
            f"decision IN ({_sql_in_list(VALID_DECISIONS)})",
            name="ck_decisions_decision",
        ),
        CheckConstraint("duration_ms >= 0", name="ck_decisions_duration_ms"),
        CheckConstraint(
            "(decision = 'approve' AND flagged_field IS NULL) OR "
            f"(decision = 'flag' AND flagged_field IN ({_sql_in_list(VALID_SECTIONS)}))",
            name="ck_decisions_flagged_field_matches_decision",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_new_id)
    session_item_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("session_items.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    decision: Mapped[str] = mapped_column(String(16), nullable=False)
    flagged_field: Mapped[str | None] = mapped_column(String(32), nullable=True)
    duration_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
