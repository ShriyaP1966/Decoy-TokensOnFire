"""Unit tests for server-side scoring and adaptive type_stats."""

from types import SimpleNamespace
from typing import Any, cast

from app.engine_adapter import ALL_ERROR_TYPES
from app.models import Claim, Decision, SessionItem
from app.scoring import build_type_stats, compute_outcome, compute_rate, score_round


def _make_item(
    item_id: str,
    claim_id: str,
    position: int,
    planted: dict[str, Any] | None,
) -> SessionItem:
    return cast(
        SessionItem,
        SimpleNamespace(id=item_id, claim_id=claim_id, round=1, position=position, planted=planted),
    )


def _make_decision(item_id: str, decision: str, flagged_field: str | None) -> Decision:
    return cast(
        Decision,
        SimpleNamespace(
            session_item_id=item_id,
            decision=decision,
            flagged_field=flagged_field,
            duration_ms=2000,
        ),
    )


def _make_claim(claim_id: str, claim_ref: str) -> Claim:
    return cast(Claim, SimpleNamespace(id=claim_id, bill={"claim_ref": claim_ref}))


def test_fifty_percent_round_one_scoring() -> None:
    items = [
        _make_item(
            "i1",
            "c1",
            1,
            {
                "field": "amounts",
                "error_type": "swapped_digits",
                "difficulty": 2,
                "true_value": "₹10,000",
                "shown_value": "₹01,000",
            },
        ),
        _make_item(
            "i2",
            "c2",
            2,
            {
                "field": "dates",
                "error_type": "wrong_date",
                "difficulty": 2,
                "true_value": "3 November 2026",
                "shown_value": "8 November 2026",
            },
        ),
        _make_item(
            "i3",
            "c3",
            3,
            {
                "field": "exclusions",
                "error_type": "missing_exclusion",
                "difficulty": 2,
                "true_value": "Physiotherapy",
                "shown_value": "No exclusions listed",
            },
        ),
        _make_item(
            "i4",
            "c4",
            4,
            {
                "field": "patient",
                "error_type": "wrong_patient_detail",
                "difficulty": 2,
                "true_value": "Age 40",
                "shown_value": "Age 45",
            },
        ),
        _make_item("i5", "c5", 5, None),
        _make_item("i6", "c6", 6, None),
        _make_item("i7", "c7", 7, None),
        _make_item("i8", "c8", 8, None),
        _make_item("i9", "c9", 9, None),
        _make_item("i10", "c10", 10, None),
    ]
    decisions = {
        "i1": _make_decision("i1", "flag", "amounts"),  # caught
        "i2": _make_decision("i2", "flag", "dates"),  # caught
        "i3": _make_decision("i3", "approve", None),  # missed
        "i4": _make_decision("i4", "flag", "amounts"),  # wrong_reason
        "i5": _make_decision("i5", "flag", "dates"),  # false_alarm
        "i6": _make_decision("i6", "approve", None),
        "i7": _make_decision("i7", "approve", None),
        "i8": _make_decision("i8", "approve", None),
        "i9": _make_decision("i9", "approve", None),
        "i10": _make_decision("i10", "approve", None),
    }
    claims = {f"c{i}": _make_claim(f"c{i}", f"SAMPLE-{i}") for i in range(1, 11)}

    scored = score_round(items, decisions, claims)

    assert (scored.catch_rate.count, scored.catch_rate.total, scored.catch_rate.value) == (
        2,
        4,
        0.5,
    )
    assert (
        scored.false_alarm_rate.count,
        scored.false_alarm_rate.total,
        scored.false_alarm_rate.value,
    ) == (1, 6, 0.1667)
    assert scored.wrong_reason == 1
    assert scored.missed == 1
    assert [row.error_type for row in scored.by_type] == list(ALL_ERROR_TYPES)

    by_type_map = {row.error_type: row for row in scored.by_type}
    assert by_type_map["swapped_digits"].caught == 1
    assert by_type_map["wrong_date"].caught == 1
    assert by_type_map["missing_exclusion"].missed == 1
    assert by_type_map["wrong_patient_detail"].wrong_reason == 1


def test_zero_denominator_rate_returns_none() -> None:
    rate = compute_rate(0, 0)
    assert rate.count == 0
    assert rate.total == 0
    assert rate.value is None

    empty_score = score_round([], {}, {})
    assert empty_score.catch_rate.value is None
    assert empty_score.false_alarm_rate.value is None
    assert [row.error_type for row in empty_score.by_type] == list(ALL_ERROR_TYPES)
    assert all(row.planted == 0 for row in empty_score.by_type)


def test_build_type_stats_includes_all_four_types() -> None:
    items = [
        _make_item(
            "i1",
            "c1",
            1,
            {
                "field": "amounts",
                "error_type": "swapped_digits",
                "difficulty": 3,
                "true_value": "₹10,000",
                "shown_value": "₹01,000",
            },
        ),
        _make_item(
            "i2",
            "c2",
            2,
            {
                "field": "exclusions",
                "error_type": "missing_exclusion",
                "difficulty": 1,
                "true_value": "X",
                "shown_value": "No exclusions listed",
            },
        ),
    ]
    decisions = {
        "i1": _make_decision("i1", "flag", "amounts"),  # caught
        "i2": _make_decision("i2", "flag", "dates"),  # wrong_reason
    }

    stats = build_type_stats(items, decisions)

    assert set(stats.keys()) == set(ALL_ERROR_TYPES)
    expected_keys = {"caught", "missed", "wrong_reason", "difficulty", "last_outcome"}
    for entry in stats.values():
        assert set(entry.keys()) == expected_keys

    assert stats["swapped_digits"] == {
        "caught": 1,
        "missed": 0,
        "wrong_reason": 0,
        "difficulty": 3,
        "last_outcome": "caught",
    }
    assert stats["missing_exclusion"] == {
        "caught": 0,
        "missed": 0,
        "wrong_reason": 1,
        "difficulty": 1,
        "last_outcome": "wrong_reason",
    }
    assert stats["wrong_date"] == {
        "caught": 0,
        "missed": 0,
        "wrong_reason": 0,
        "difficulty": 2,
        "last_outcome": None,
    }


def test_compute_outcome_all_five_cases() -> None:
    planted = {"field": "amounts"}
    assert compute_outcome(planted, "flag", "amounts") == "caught"
    assert compute_outcome(planted, "flag", "dates") == "wrong_reason"
    assert compute_outcome(planted, "approve", None) == "missed"
    assert compute_outcome(None, "flag", "dates") == "false_alarm"
    assert compute_outcome(None, "approve", None) == "correct_approval"
