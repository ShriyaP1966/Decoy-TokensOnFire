"""Team blind-spot pairing route: GET /api/v1/teams/{code}/pairs."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.engine_adapter import ALL_ERROR_TYPES, best_pair
from app.models import Decision, SessionItem, SessionRecord
from app.routes.sessions import ROUND_ONE_TOTAL
from app.schemas import BestPair, ErrorType, Pairs, Reviewer
from app.scoring import compute_outcome

router = APIRouter()

TEAM_CODE_PATTERN = r"^[A-Z0-9]{4,12}$"


@router.get("/teams/{code}/pairs", response_model=Pairs, operation_id="getPairs")
def get_pairs(
    code: Annotated[str, Path(pattern=TEAM_CODE_PATTERN)],
    db: Session = Depends(get_db),  # noqa: B008
) -> Pairs:
    """Return finished Round 1 reviewers and best complementary pair for a team code."""
    team_sessions = list(
        db.scalars(
            select(SessionRecord)
            .where(SessionRecord.team_code == code)
            .order_by(SessionRecord.created_at.asc(), SessionRecord.id.asc())
        ).all()
    )
    if not team_sessions:
        raise HTTPException(
            status_code=404,
            detail={"code": "not_found", "message": "Not found"},
        )

    session_ids = [sess.id for sess in team_sessions]
    r1_items = list(
        db.scalars(
            select(SessionItem)
            .where(
                SessionItem.session_id.in_(session_ids),
                SessionItem.round == 1,
            )
            .order_by(SessionItem.position.asc())
        ).all()
    )

    items_by_session: dict[str, list[SessionItem]] = {sid: [] for sid in session_ids}
    for item in r1_items:
        items_by_session[item.session_id].append(item)

    r1_item_ids = [item.id for item in r1_items]
    decisions_by_item_id: dict[str, Decision] = {}
    if r1_item_ids:
        decisions = list(
            db.scalars(select(Decision).where(Decision.session_item_id.in_(r1_item_ids))).all()
        )
        decisions_by_item_id = {dec.session_item_id: dec for dec in decisions}

    reviewers: list[Reviewer] = []
    engine_inputs: list[dict[str, Any]] = []

    for sess in team_sessions:
        sess_items = items_by_session[sess.id]
        if len(sess_items) != ROUND_ONE_TOTAL:
            continue
        if not all(item.id in decisions_by_item_id for item in sess_items):
            continue

        caught_set: set[ErrorType] = set()
        false_alarms = 0
        genuine_total = 0

        for item in sess_items:
            decision = decisions_by_item_id[item.id]
            outcome = compute_outcome(item.planted, decision.decision, decision.flagged_field)
            if item.planted is not None:
                if outcome == "caught":
                    caught_set.add(item.planted["error_type"])
            else:
                genuine_total += 1
                if outcome == "false_alarm":
                    false_alarms += 1

        caught_types: list[ErrorType] = [et for et in ALL_ERROR_TYPES if et in caught_set]
        reviewers.append(
            Reviewer(
                reviewer_id=sess.reviewer_id,
                nickname=sess.nickname,
                caught_types=caught_types,
            )
        )
        engine_inputs.append(
            {
                "reviewer_id": sess.reviewer_id,
                "caught_types": caught_types,
                "false_alarms": false_alarms,
                "genuine_total": genuine_total,
            }
        )

    if len(engine_inputs) < 2:
        return Pairs(reviewers=reviewers, best_pair=None)

    raw_pair = best_pair(engine_inputs)
    parsed_pair = BestPair.model_validate(raw_pair) if raw_pair is not None else None
    return Pairs(reviewers=reviewers, best_pair=parsed_pair)
