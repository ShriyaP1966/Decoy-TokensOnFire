"""Shared behavioral feature extraction for Replay and Admin Export.

Computes strictly the 7 agreed keys (never decision, flagged_field, or nickname):
- bill_opened (0 or 1)
- target_section_opened (0 or 1)
- time_ratio (item duration_ms / median duration_ms across completed items in round; 1.0 if 0)
- position (1-10 in Round 1, 1-5 in Round 2)
- approvals_streak (consecutive approvals immediately preceding this item in the round)
- error_type (ErrorType string)
- difficulty (1, 2, or 3)
"""

import statistics
from collections.abc import Mapping, Sequence
from typing import Any

from app.models import Decision, Event, SessionItem


def build_features(
    item: SessionItem,
    events: Sequence[Event],
    decision: Decision,
    round_items: Sequence[SessionItem],
    decisions_by_item_id: Mapping[str, Decision],
) -> dict[str, Any]:
    """Extract the 7 behavioral features for a planted item after its round ends."""
    if item.planted is None:
        raise ValueError("Features are only defined for planted items.")

    target_field = str(item.planted["field"])
    bill_opened = 1 if any(evt.type == "bill_opened" for evt in events) else 0
    target_section_opened = (
        1
        if any(evt.type == "section_opened" and evt.target == target_field for evt in events)
        else 0
    )

    ordered_round = sorted(round_items, key=lambda row: row.position)
    all_durations = [
        decisions_by_item_id[row.id].duration_ms
        for row in ordered_round
        if row.id in decisions_by_item_id
    ]
    if not all_durations:
        time_ratio = 1.0
    else:
        median_duration = float(statistics.median(all_durations))
        time_ratio = (
            1.0 if median_duration <= 0 else round(decision.duration_ms / median_duration, 4)
        )

    approvals_streak = 0
    preceding = [row for row in ordered_round if row.position < item.position]
    for prev_item in reversed(preceding):
        prev_decision = decisions_by_item_id.get(prev_item.id)
        if prev_decision is not None and prev_decision.decision == "approve":
            approvals_streak += 1
        else:
            break

    return {
        "bill_opened": bill_opened,
        "target_section_opened": target_section_opened,
        "time_ratio": time_ratio,
        "position": int(item.position),
        "approvals_streak": approvals_streak,
        "error_type": str(item.planted["error_type"]),
        "difficulty": int(item.planted["difficulty"]),
    }
