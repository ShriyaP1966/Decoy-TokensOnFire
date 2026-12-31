"""Anonymous admin export route: GET /api/v1/admin/export."""

import secrets
from collections import defaultdict
from typing import Annotated, Literal, cast

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import get_db
from app.features import build_features
from app.models import Decision, Event, SessionItem
from app.schemas import ErrorType, ExportRow
from app.scoring import compute_outcome

router = APIRouter()

_EXPORT_NUMERIC_FEATURE_KEYS = (
    "bill_opened",
    "target_section_opened",
    "time_ratio",
    "position",
    "approvals_streak",
)


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail={"code": "missing_or_wrong_token", "message": "Missing or wrong token"},
    )


def _require_admin_key(
    request: Request,
    x_admin_key: Annotated[str | None, Header(alias="X-Admin-Key")] = None,
) -> None:
    if not x_admin_key or not x_admin_key.strip():
        raise _unauthorized()
    settings: Settings = request.app.state.settings
    if not secrets.compare_digest(
        x_admin_key.strip().encode("utf-8"),
        settings.admin_key.encode("utf-8"),
    ):
        raise _unauthorized()


@router.get(
    "/admin/export",
    response_model=list[ExportRow],
    operation_id="exportReviews",
    dependencies=[Depends(_require_admin_key)],
)
def export_reviews(
    db: Session = Depends(get_db),  # noqa: B008
) -> list[ExportRow]:
    """Export anonymous planted-item rows from completed rounds only."""
    all_items = list(
        db.scalars(
            select(SessionItem).order_by(
                SessionItem.session_id.asc(),
                SessionItem.round.asc(),
                SessionItem.position.asc(),
            )
        ).all()
    )
    if not all_items:
        return []

    item_ids = [item.id for item in all_items]
    decisions = list(
        db.scalars(select(Decision).where(Decision.session_item_id.in_(item_ids))).all()
    )
    decisions_by_item_id = {dec.session_item_id: dec for dec in decisions}

    events = list(
        db.scalars(
            select(Event)
            .where(Event.session_item_id.in_(item_ids))
            .order_by(Event.t_ms.asc(), Event.created_at.asc(), Event.id.asc())
        ).all()
    )
    events_by_item_id: dict[str, list[Event]] = defaultdict(list)
    for evt in events:
        events_by_item_id[evt.session_item_id].append(evt)

    items_by_round: dict[tuple[str, int], list[SessionItem]] = defaultdict(list)
    for item in all_items:
        items_by_round[(item.session_id, item.round)].append(item)

    # Fresh random anonymous IDs per export response (never DB session_id or reviewer_id).
    anon_ids: dict[str, str] = {}
    rows: list[ExportRow] = []

    for (session_id, round_num), round_items in items_by_round.items():
        if not all(item.id in decisions_by_item_id for item in round_items):
            continue

        round_literal: Literal[1, 2] = 1 if round_num == 1 else 2
        for item in round_items:
            if item.planted is None:
                continue

            decision = decisions_by_item_id[item.id]
            outcome = compute_outcome(item.planted, decision.decision, decision.flagged_field)
            if outcome not in ("caught", "missed", "wrong_reason"):
                continue

            full_features = build_features(
                item,
                events_by_item_id[item.id],
                decision,
                round_items,
                decisions_by_item_id,
            )
            numeric_features: dict[str, int | float] = {
                key: full_features[key] for key in _EXPORT_NUMERIC_FEATURE_KEYS
            }

            anon_id = anon_ids.get(session_id)
            if anon_id is None:
                anon_id = f"anon-{secrets.token_hex(8)}"
                anon_ids[session_id] = anon_id

            rows.append(
                ExportRow(
                    reviewer_id=anon_id,
                    round=round_literal,
                    error_type=cast(ErrorType, item.planted["error_type"]),
                    difficulty=int(item.planted["difficulty"]),
                    features=numeric_features,
                    outcome=outcome,
                )
            )

    return rows
