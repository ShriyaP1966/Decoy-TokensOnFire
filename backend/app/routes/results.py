"""Post-round routes: results, item replay, and Round 2 creation."""

import hashlib
import random
import uuid
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import get_authenticated_session
from app.db import get_db
from app.engine_adapter import MODEL_VERSION, choose_next, explain, plant
from app.features import build_features
from app.models import Claim, Decision, Event, SessionItem, SessionRecord
from app.routes.challenge import get_challenge_claim_id
from app.schemas import (
    Bill,
    DecisionKind,
    ErrorType,
    EventType,
    Planted,
    Reason,
    Replay,
    Results,
    ReviewEvent,
    RoundStarted,
    Section,
    Summary,
)
from app.scoring import build_type_stats, compute_outcome, score_round

router = APIRouter()

ROUND_TWO_TOTAL = 5
ROUND_TWO_PLANTED = 3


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


def _round_seed(session_id: str, round_num: int) -> int:
    digest = hashlib.sha256(f"{session_id}:round-{round_num}".encode()).digest()
    return int.from_bytes(digest[:8], "big")


def _load_round_state(
    db: Session,
    session_id: str,
    round_num: int,
) -> tuple[list[SessionItem], dict[str, Decision]]:
    items = list(
        db.scalars(
            select(SessionItem)
            .where(
                SessionItem.session_id == session_id,
                SessionItem.round == round_num,
            )
            .order_by(SessionItem.position.asc())
        ).all()
    )
    if not items:
        return [], {}

    item_ids = [item.id for item in items]
    decisions = list(
        db.scalars(select(Decision).where(Decision.session_item_id.in_(item_ids))).all()
    )
    return items, {decision.session_item_id: decision for decision in decisions}


def _ensure_round_complete(
    items: list[SessionItem],
    decisions_by_item_id: dict[str, Decision],
) -> None:
    if not items or len(decisions_by_item_id) < len(items):
        raise _conflict("Round is not complete yet")


@router.get("/sessions/{id}/results", response_model=Results, operation_id="getResults")
def get_results(
    round_num: int = Query(alias="round", ge=1, le=2),
    session_record: SessionRecord = Depends(get_authenticated_session),  # noqa: B008
    db: Session = Depends(get_db),  # noqa: B008
) -> Results:
    """Return server-calculated results for a completed round (409 until complete)."""
    round_literal: Literal[1, 2] = 1 if round_num == 1 else 2
    items, decisions_by_item_id = _load_round_state(db, session_record.id, round_literal)
    _ensure_round_complete(items, decisions_by_item_id)

    claim_ids = [item.claim_id for item in items]
    claims = list(db.scalars(select(Claim).where(Claim.id.in_(claim_ids))).all())
    claims_by_id = {claim.id: claim for claim in claims}

    scored = score_round(items, decisions_by_item_id, claims_by_id)
    targeted_types: list[ErrorType] = []
    if round_literal == 2:
        targeted_types = [
            cast(ErrorType, item.planted["error_type"])
            for item in items
            if item.planted is not None
        ]

    return Results(
        session_id=session_record.id,
        round=round_literal,
        team_code=session_record.team_code,
        model_version=MODEL_VERSION,
        catch_rate=scored.catch_rate,
        false_alarm_rate=scored.false_alarm_rate,
        wrong_reason=scored.wrong_reason,
        missed=scored.missed,
        by_type=scored.by_type,
        items=scored.items,
        targeted_types=targeted_types,
    )


@router.get(
    "/sessions/{id}/items/{item_id}/replay",
    response_model=Replay,
    operation_id="getReplay",
)
def get_replay(
    item_id: str,
    session_record: SessionRecord = Depends(get_authenticated_session),  # noqa: B008
    db: Session = Depends(get_db),  # noqa: B008
) -> Replay:
    """Return replay timeline and explanation for one item (409 until its round completes)."""
    item = db.scalar(
        select(SessionItem).where(
            SessionItem.id == item_id,
            SessionItem.session_id == session_record.id,
        )
    )
    if item is None:
        raise _not_found()

    round_items, decisions_by_item_id = _load_round_state(db, session_record.id, item.round)
    _ensure_round_complete(round_items, decisions_by_item_id)

    claim = db.get(Claim, item.claim_id)
    if claim is None:
        raise _not_found()

    decision = decisions_by_item_id[item.id]
    events = list(
        db.scalars(
            select(Event)
            .where(Event.session_item_id == item.id)
            .order_by(Event.t_ms.asc(), Event.created_at.asc(), Event.id.asc())
        ).all()
    )

    outcome = compute_outcome(item.planted, decision.decision, decision.flagged_field)
    planted_model = Planted.model_validate(item.planted) if item.planted is not None else None

    if item.planted is None:
        miss_probability: float | None = None
        reasons: list[Reason] = []
        model_version = MODEL_VERSION
    else:
        features = build_features(item, events, decision, round_items, decisions_by_item_id)
        raw_prob, raw_reasons, model_version = explain(features)
        miss_probability = max(0.0, min(1.0, float(raw_prob)))
        reasons = [Reason.model_validate(entry) for entry in raw_reasons]

    return Replay(
        item_id=item.id,
        bill=Bill.model_validate(claim.bill),
        summary=Summary.model_validate(item.shown_summary),
        events=[
            ReviewEvent(
                type=cast(EventType, evt.type),
                t_ms=evt.t_ms,
                target=cast(Section | None, evt.target),
            )
            for evt in events
        ],
        decision=cast(DecisionKind, decision.decision),
        flagged_field=cast(Section | None, decision.flagged_field),
        outcome=outcome,
        planted=planted_model,
        miss_probability=miss_probability,
        reasons=reasons,
        model_version=model_version,
    )


@router.post(
    "/sessions/{id}/round-two",
    response_model=RoundStarted,
    status_code=status.HTTP_201_CREATED,
    operation_id="startRoundTwo",
)
def start_round_two(
    session_record: SessionRecord = Depends(get_authenticated_session),  # noqa: B008
    db: Session = Depends(get_db),  # noqa: B008
) -> RoundStarted:
    """Start adaptive Round 2 (5 claims: 3 planted via choose_next, 2 genuine).

    Returns 409 until Round 1 is complete. Idempotent when Round 2 already exists.
    """
    r1_items, r1_decisions = _load_round_state(db, session_record.id, 1)
    _ensure_round_complete(r1_items, r1_decisions)

    existing_r2_items, _ = _load_round_state(db, session_record.id, 2)
    if existing_r2_items:
        return RoundStarted(round=2, total=len(existing_r2_items))

    r1_claim_ids = {item.claim_id for item in r1_items}
    challenge_claim_id = get_challenge_claim_id(db)
    excluded_ids = set(r1_claim_ids)
    if challenge_claim_id is not None:
        excluded_ids.add(challenge_claim_id)

    unused_claims = list(
        db.scalars(
            select(Claim)
            .where(Claim.id.not_in(excluded_ids))
            .order_by(Claim.claim_ref.asc())
            .limit(ROUND_TWO_TOTAL)
        ).all()
    )
    if len(unused_claims) < ROUND_TWO_TOTAL:
        raise _conflict("Not enough unused claims available to start Round 2")

    seed = _round_seed(session_record.id, 2)
    rng = random.Random(seed)

    selected_claims: list[Claim] = list(unused_claims)
    rng.shuffle(selected_claims)
    type_stats = build_type_stats(r1_items, r1_decisions)

    available_claims: list[Claim] = list(selected_claims)
    assignments: list[tuple[Claim, dict[str, Any], dict[str, Any] | None]] = []
    for idx in range(ROUND_TWO_PLANTED):
        error_type, difficulty = choose_next(type_stats, seed + idx + 1)
        if error_type == "missing_exclusion":
            pick_idx = next(
                (i for i, c in enumerate(available_claims) if bool(c.bill.get("exclusions"))),
                None,
            )
            if pick_idx is None:
                raise _conflict("No unused claim with exclusions available for Round 2")
            claim = available_claims.pop(pick_idx)
        else:
            claim = available_claims.pop(0)

        claim_input = {**claim.bill, "genuine_summary": claim.genuine_summary}
        shown_summary, planted = plant(
            claim_input,
            error_type,
            difficulty,
            seed + 100 + idx,
        )
        assignments.append((claim, shown_summary, planted))

    for claim in available_claims:
        assignments.append((claim, dict(claim.genuine_summary), None))

    rng.shuffle(assignments)

    for position, (claim, assigned_summary, assigned_planted) in enumerate(assignments, start=1):
        db.add(
            SessionItem(
                id=str(uuid.uuid4()),
                session_id=session_record.id,
                claim_id=claim.id,
                round=2,
                position=position,
                shown_summary=assigned_summary,
                planted=assigned_planted,
            )
        )
    session_record.current_round = 2

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raced_r2_items, _ = _load_round_state(db, session_record.id, 2)
        if raced_r2_items:
            return RoundStarted(round=2, total=len(raced_r2_items))
        raise

    return RoundStarted(round=2, total=ROUND_TWO_TOTAL)
