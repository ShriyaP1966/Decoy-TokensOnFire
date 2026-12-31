"""Core session routes: start session, next item, events batch, and decisions."""

import hashlib
import random
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import generate_session_token, get_authenticated_session, hash_session_token
from app.config import Settings
from app.db import get_db
from app.engine_adapter import ALL_ERROR_TYPES, plant
from app.models import Claim, Decision, Event, SessionItem, SessionRecord
from app.schemas import (
    Bill,
    DecisionRecorded,
    DecisionRequest,
    EventBatch,
    EventsAccepted,
    FlagDecisionRequest,
    NextItem,
    ReviewItem,
    SessionRequest,
    Summary,
)
from app.schemas import Session as SessionSchema

router = APIRouter()

ROUND_ONE_TOTAL = 10
ROUND_ONE_DIFFICULTY = 2


def _conflict(message: str = "Not allowed at this point in the round") -> HTTPException:
    return HTTPException(
        status_code=409,
        detail={"code": "invalid_round_state", "message": message},
    )


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=404,
        detail={"code": "not_found", "message": "Not found"},
    )


def _current_unanswered_item(
    db: Session,
    session_id: str,
    round_num: int,
) -> SessionItem | None:
    decided_item_ids = select(Decision.session_item_id)
    return db.scalar(
        select(SessionItem)
        .where(
            SessionItem.session_id == session_id,
            SessionItem.round == round_num,
            SessionItem.id.not_in(decided_item_ids),
        )
        .order_by(SessionItem.position.asc())
        .limit(1)
    )


def _round_total(db: Session, session_id: str, round_num: int) -> int:
    total = db.scalar(
        select(func.count(SessionItem.id)).where(
            SessionItem.session_id == session_id,
            SessionItem.round == round_num,
        )
    )
    return int(total or 0)


def _remaining_count(db: Session, session_id: str, round_num: int) -> int:
    decided_item_ids = select(Decision.session_item_id)
    remaining = db.scalar(
        select(func.count(SessionItem.id)).where(
            SessionItem.session_id == session_id,
            SessionItem.round == round_num,
            SessionItem.id.not_in(decided_item_ids),
        )
    )
    return int(remaining or 0)


def _session_seed(session_id: str) -> int:
    digest = hashlib.sha256(session_id.encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


@router.post(
    "/sessions",
    response_model=SessionSchema,
    status_code=status.HTTP_201_CREATED,
    operation_id="createSession",
)
def create_session(
    payload: SessionRequest,
    request: Request,
    db: Session = Depends(get_db),  # noqa: B008
) -> SessionSchema:
    """Create a Round 1 session with 4 planted (one per ErrorType) and 6 genuine claims."""
    claims = list(
        db.scalars(select(Claim).order_by(Claim.claim_ref.asc()).limit(ROUND_ONE_TOTAL)).all()
    )
    if len(claims) < ROUND_ONE_TOTAL:
        raise _conflict("Not enough claims available to start Round 1")

    settings: Settings = request.app.state.settings
    session_id = str(uuid.uuid4())
    raw_token = generate_session_token()
    token_hash = hash_session_token(raw_token, settings.token_hash_secret)

    session_record = SessionRecord(
        id=session_id,
        reviewer_id=str(uuid.uuid4()),
        nickname=payload.nickname,
        team_code=payload.team_code,
        token_hash=token_hash,
        current_round=1,
    )
    db.add(session_record)
    db.flush()

    seed = _session_seed(session_id)
    rng = random.Random(seed)

    # Shuffle claim order so planted errors are spread deterministically per session.
    shuffled_claims = list(claims)
    rng.shuffle(shuffled_claims)

    # First 4 shuffled claims receive one planted error per ErrorType; remaining 6 are genuine.
    assignments: list[tuple[Claim, dict[str, Any], dict[str, Any] | None]] = []
    for idx, claim in enumerate(shuffled_claims):
        if idx < len(ALL_ERROR_TYPES):
            error_type = ALL_ERROR_TYPES[idx]
            claim_input = {**claim.bill, "genuine_summary": claim.genuine_summary}
            shown_summary, planted = plant(
                claim_input,
                error_type,
                ROUND_ONE_DIFFICULTY,
                seed + idx + 1,
            )
            assignments.append((claim, shown_summary, planted))
        else:
            assignments.append((claim, dict(claim.genuine_summary), None))

    rng.shuffle(assignments)

    for position, (claim, assigned_summary, assigned_planted) in enumerate(assignments, start=1):
        db.add(
            SessionItem(
                id=str(uuid.uuid4()),
                session_id=session_id,
                claim_id=claim.id,
                round=1,
                position=position,
                shown_summary=assigned_summary,
                planted=assigned_planted,
            )
        )

    db.commit()
    return SessionSchema(
        session_id=session_id,
        token=raw_token,
        round=1,
        total=ROUND_ONE_TOTAL,
    )


@router.get("/sessions/{id}/next", response_model=NextItem, operation_id="getNextItem")
def get_next_item(
    session_record: SessionRecord = Depends(get_authenticated_session),  # noqa: B008
    db: Session = Depends(get_db),  # noqa: B008
) -> NextItem:
    """Return the current unanswered claim. Safe to call repeatedly on refresh."""
    current_round = 1 if session_record.current_round == 1 else 2
    current = _current_unanswered_item(db, session_record.id, current_round)
    if current is None:
        return NextItem(round=current_round, done=True, item=None)

    claim = db.get(Claim, current.claim_id)
    if claim is None:
        raise _not_found()

    total = _round_total(db, session_record.id, current_round)
    return NextItem(
        round=current_round,
        done=False,
        item=ReviewItem(
            item_id=current.id,
            position=current.position,
            total=total,
            round=current_round,
            bill=Bill.model_validate(claim.bill),
            summary=Summary.model_validate(current.shown_summary),
        ),
    )


@router.post(
    "/sessions/{id}/events",
    response_model=EventsAccepted,
    status_code=status.HTTP_202_ACCEPTED,
    operation_id="recordEvents",
)
def record_events(
    payload: EventBatch,
    session_record: SessionRecord = Depends(get_authenticated_session),  # noqa: B008
    db: Session = Depends(get_db),  # noqa: B008
) -> EventsAccepted:
    """Save review events for the current item, silently ignoring exact duplicates."""
    item = db.scalar(
        select(SessionItem).where(
            SessionItem.id == payload.item_id,
            SessionItem.session_id == session_record.id,
        )
    )
    if item is None:
        raise _not_found()

    current = _current_unanswered_item(db, session_record.id, session_record.current_round)
    if current is None or current.id != item.id:
        raise _conflict("Events can only be recorded for the current claim")

    dialect_name = db.get_bind().dialect.name
    inserted = 0

    for event_in in payload.events:
        values = {
            "id": str(uuid.uuid4()),
            "session_item_id": item.id,
            "type": event_in.type,
            "t_ms": event_in.t_ms,
            "target": event_in.target,
        }
        if dialect_name == "postgresql":
            result = db.execute(pg_insert(Event).values(**values).on_conflict_do_nothing())
        else:
            result = db.execute(sqlite_insert(Event).values(**values).on_conflict_do_nothing())
        if isinstance(result, CursorResult) and result.rowcount and result.rowcount > 0:
            inserted += result.rowcount

    db.commit()
    return EventsAccepted(accepted=inserted)


@router.post(
    "/sessions/{id}/decisions",
    response_model=DecisionRecorded,
    operation_id="recordDecision",
)
def record_decision(
    payload: DecisionRequest,
    session_record: SessionRecord = Depends(get_authenticated_session),  # noqa: B008
    db: Session = Depends(get_db),  # noqa: B008
) -> DecisionRecorded:
    """Record approve/flag decision for the current item. Never reveals correctness."""
    item = db.scalar(
        select(SessionItem).where(
            SessionItem.id == payload.item_id,
            SessionItem.session_id == session_record.id,
        )
    )
    if item is None:
        raise _not_found()

    flagged_field = payload.flagged_field if isinstance(payload, FlagDecisionRequest) else None

    existing = db.scalar(select(Decision).where(Decision.session_item_id == item.id))
    if existing is not None:
        if existing.decision == payload.decision and existing.flagged_field == flagged_field:
            remaining = _remaining_count(db, session_record.id, session_record.current_round)
            return DecisionRecorded(recorded=True, remaining=remaining)
        raise _conflict("A different decision has already been recorded for this claim")

    current = _current_unanswered_item(db, session_record.id, session_record.current_round)
    if current is None or current.id != item.id:
        raise _conflict("Decision can only be recorded for the current claim")

    db.add(
        Decision(
            id=str(uuid.uuid4()),
            session_item_id=item.id,
            decision=payload.decision,
            flagged_field=flagged_field,
            duration_ms=payload.duration_ms,
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raced = db.scalar(select(Decision).where(Decision.session_item_id == item.id))
        if (
            raced is not None
            and raced.decision == payload.decision
            and raced.flagged_field == flagged_field
        ):
            remaining = _remaining_count(db, session_record.id, session_record.current_round)
            return DecisionRecorded(recorded=True, remaining=remaining)
        raise _conflict("A different decision has already been recorded for this claim") from None

    remaining = _remaining_count(db, session_record.id, session_record.current_round)
    return DecisionRecorded(recorded=True, remaining=remaining)
