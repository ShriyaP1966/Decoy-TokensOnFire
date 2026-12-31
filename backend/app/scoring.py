"""Server-side scoring and adaptive type statistics derived strictly from DB rows."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal, cast

from app.engine_adapter import ALL_ERROR_TYPES
from app.models import Claim, Decision, SessionItem
from app.schemas import (
    DecisionKind,
    ErrorType,
    ItemResult,
    Outcome,
    Planted,
    Rate,
    Section,
    TypeResult,
)

DEFAULT_STARTING_DIFFICULTY = 2
PlantedOutcome = Literal["caught", "missed", "wrong_reason"]


@dataclass(frozen=True)
class RoundScore:
    """Aggregated scoring results for a single completed round."""

    catch_rate: Rate
    false_alarm_rate: Rate
    wrong_reason: int
    missed: int
    by_type: list[TypeResult]
    items: list[ItemResult]


def compute_rate(count: int, total: int) -> Rate:
    """Build a Rate with raw counts and value=None when total is 0."""
    if total == 0:
        return Rate(count=count, total=0, value=None)
    return Rate(count=count, total=total, value=round(count / total, 4))


def compute_outcome(
    planted: Mapping[str, Any] | None,
    decision: str,
    flagged_field: str | None,
) -> Outcome:
    """Classify a single saved decision against whether an error was planted."""
    if planted is not None:
        if decision == "approve":
            return "missed"
        if flagged_field == planted["field"]:
            return "caught"
        return "wrong_reason"

    if decision == "flag":
        return "false_alarm"
    return "correct_approval"


def score_round(
    items: Sequence[SessionItem],
    decisions_by_item_id: Mapping[str, Decision],
    claims_by_id: Mapping[str, Claim],
) -> RoundScore:
    """Compute round scores, per-type counts, and per-item results from DB state."""
    ordered_items = sorted(items, key=lambda item: item.position)

    type_counts: dict[ErrorType, dict[str, int]] = {
        error_type: {"planted": 0, "caught": 0, "wrong_reason": 0, "missed": 0}
        for error_type in ALL_ERROR_TYPES
    }

    planted_total = 0
    caught_total = 0
    wrong_reason_total = 0
    missed_total = 0
    genuine_total = 0
    false_alarm_total = 0

    item_results: list[ItemResult] = []
    for item in ordered_items:
        decision = decisions_by_item_id[item.id]
        claim = claims_by_id[item.claim_id]
        outcome = compute_outcome(item.planted, decision.decision, decision.flagged_field)

        planted_model = Planted.model_validate(item.planted) if item.planted is not None else None
        if planted_model is not None:
            planted_total += 1
            bucket = type_counts[planted_model.error_type]
            bucket["planted"] += 1
            if outcome == "caught":
                caught_total += 1
                bucket["caught"] += 1
            elif outcome == "wrong_reason":
                wrong_reason_total += 1
                bucket["wrong_reason"] += 1
            elif outcome == "missed":
                missed_total += 1
                bucket["missed"] += 1
        else:
            genuine_total += 1
            if outcome == "false_alarm":
                false_alarm_total += 1

        item_results.append(
            ItemResult(
                item_id=item.id,
                position=item.position,
                claim_ref=str(claim.bill["claim_ref"]),
                decision=cast(DecisionKind, decision.decision),
                flagged_field=cast(Section | None, decision.flagged_field),
                outcome=outcome,
                planted=planted_model,
            )
        )

    by_type = [
        TypeResult(
            error_type=error_type,
            planted=type_counts[error_type]["planted"],
            caught=type_counts[error_type]["caught"],
            wrong_reason=type_counts[error_type]["wrong_reason"],
            missed=type_counts[error_type]["missed"],
        )
        for error_type in ALL_ERROR_TYPES
    ]

    return RoundScore(
        catch_rate=compute_rate(caught_total, planted_total),
        false_alarm_rate=compute_rate(false_alarm_total, genuine_total),
        wrong_reason=wrong_reason_total,
        missed=missed_total,
        by_type=by_type,
        items=item_results,
    )


def build_type_stats(
    round_one_items: Sequence[SessionItem],
    decisions_by_item_id: Mapping[str, Decision],
) -> dict[str, dict[str, Any]]:
    """Build the 4-type stats mapping expected by engine.choose_next(type_stats, seed)."""
    type_stats: dict[str, dict[str, Any]] = {
        error_type: {
            "caught": 0,
            "missed": 0,
            "wrong_reason": 0,
            "difficulty": DEFAULT_STARTING_DIFFICULTY,
            "last_outcome": None,
        }
        for error_type in ALL_ERROR_TYPES
    }

    for item in sorted(round_one_items, key=lambda row: row.position):
        if item.planted is None:
            continue
        decision = decisions_by_item_id.get(item.id)
        if decision is None:
            continue
        outcome = compute_outcome(item.planted, decision.decision, decision.flagged_field)
        if outcome not in ("caught", "missed", "wrong_reason"):
            continue

        error_type = str(item.planted["error_type"])
        if error_type not in type_stats:
            continue

        stats = type_stats[error_type]
        stats[outcome] = int(stats[outcome]) + 1
        stats["difficulty"] = int(item.planted["difficulty"])
        stats["last_outcome"] = outcome

    return type_stats
