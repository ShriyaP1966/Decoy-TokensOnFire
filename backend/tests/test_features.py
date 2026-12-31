"""Unit tests for the shared 7-key behavioral feature builder."""

from types import SimpleNamespace
from typing import Any, cast

import pytest

from app.features import build_features
from app.models import Decision, Event, SessionItem

EXPECTED_KEYS = {
    "bill_opened",
    "target_section_opened",
    "time_ratio",
    "position",
    "approvals_streak",
    "error_type",
    "difficulty",
}


def _item(item_id: str, position: int, planted: dict[str, Any] | None) -> SessionItem:
    return cast(
        SessionItem,
        SimpleNamespace(id=item_id, position=position, planted=planted),
    )


def _decision(item_id: str, decision: str, duration_ms: int) -> Decision:
    return cast(
        Decision,
        SimpleNamespace(session_item_id=item_id, decision=decision, duration_ms=duration_ms),
    )


def _event(event_type: str, target: str | None = None) -> Event:
    return cast(Event, SimpleNamespace(type=event_type, target=target))


def test_build_features_exact_seven_keys_and_values() -> None:
    planted = {
        "field": "exclusions",
        "error_type": "missing_exclusion",
        "difficulty": 2,
        "true_value": "Physiotherapy",
        "shown_value": "No exclusions listed",
    }
    round_items = [
        _item("i1", 1, None),
        _item("i2", 2, None),
        _item("i3", 3, None),
        _item("i4", 4, planted),
    ]
    decisions = {
        "i1": _decision("i1", "flag", 1000),
        "i2": _decision("i2", "approve", 2000),
        "i3": _decision("i3", "approve", 4000),
        "i4": _decision("i4", "approve", 1500),
    }
    # All-round median across [1000, 1500, 2000, 4000] = 1750.0
    events = [
        _event("item_shown"),
        _event("bill_opened"),
        _event("section_opened", "dates"),  # wrong section
    ]

    features = build_features(round_items[3], events, decisions["i4"], round_items, decisions)

    assert set(features.keys()) == EXPECTED_KEYS
    assert "decision" not in features
    assert "flagged_field" not in features
    assert "nickname" not in features
    assert features == {
        "bill_opened": 1,
        "target_section_opened": 0,
        "time_ratio": round(1500 / 1750.0, 4),
        "position": 4,
        "approvals_streak": 2,
        "error_type": "missing_exclusion",
        "difficulty": 2,
    }


def test_build_features_target_section_opened_and_zero_median_fallback() -> None:
    planted = {
        "field": "amounts",
        "error_type": "swapped_digits",
        "difficulty": 1,
        "true_value": "₹10,000",
        "shown_value": "₹01,000",
    }
    item = _item("i1", 1, planted)
    decision = _decision("i1", "flag", 0)
    events = [_event("section_opened", "amounts")]

    features = build_features(item, events, decision, [item], {"i1": decision})

    assert features["bill_opened"] == 0
    assert features["target_section_opened"] == 1
    assert features["time_ratio"] == 1.0
    assert features["approvals_streak"] == 0


def test_build_features_rejects_genuine_item() -> None:
    item = _item("i1", 1, None)
    decision = _decision("i1", "approve", 500)

    with pytest.raises(ValueError, match="planted"):
        build_features(item, [], decision, [item], {"i1": decision})
