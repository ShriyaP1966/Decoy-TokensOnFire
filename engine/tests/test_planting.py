import copy
from typing import Any

import pytest

from engine.checking import check
from engine.planting import _remove_exclusion, plant


@pytest.fixture
def claim() -> dict[str, Any]:
    return {
        "claim_ref": "DEC-1001",
        "hospital": "Sample General Hospital",
        "patient": {
            "name": "Aarav Mehta",
            "age": 42,
            "gender": "Male",
        },
        "admission_date": "2026-10-10",
        "discharge_date": "2026-10-14",
        "diagnosis": "Appendicitis",
        "line_items": [
            {"label": "Room charges", "amount": 12000},
            {"label": "Surgery", "amount": 45000},
            {"label": "Medicines", "amount": 3500},
        ],
        "total_amount": 60500,
        "exclusions": [
            "Cosmetic treatment",
            "Non-prescribed supplements",
            "Experimental treatment",
        ],
    }


@pytest.mark.parametrize(
    "error_type, expected_field",
    [
        ("swapped_digits", "amounts"),
        ("wrong_date", "dates"),
        ("missing_exclusion", "exclusions"),
        ("wrong_patient_detail", "patient"),
    ],
)
@pytest.mark.parametrize("difficulty", [1, 2, 3])
def test_one_error_is_planted(
    claim: dict[str, Any],
    error_type: str,
    expected_field: str,
    difficulty: int,
) -> None:
    original = copy.deepcopy(claim)

    summary, planted = plant(claim, error_type, difficulty, seed=123)

    assert planted["field"] == expected_field
    assert planted["error_type"] == error_type
    assert planted["difficulty"] == difficulty
    assert planted["true_value"] != planted["shown_value"]

    if error_type == "missing_exclusion":
        assert summary[expected_field] == planted["shown_value"]
        assert planted["true_value"] in claim["exclusions"]
    else:
        assert planted["shown_value"] in summary[expected_field]

    # Exactly one summary section differs.
    assert check(claim, summary) == [expected_field]

    # Source claim must remain unchanged.
    assert claim == original


def test_same_seed_is_deterministic(claim: dict[str, Any]) -> None:
    first = plant(claim, "swapped_digits", 2, seed=99)
    second = plant(claim, "swapped_digits", 2, seed=99)

    assert first == second


def test_clean_summary_has_no_differences(claim: dict[str, Any]) -> None:
    summary, planted = plant(claim, "wrong_date", 1, seed=12)

    summary["dates"] = summary["dates"].replace(
    planted["shown_value"],
    planted["true_value"],
    1,
)

    assert check(claim, summary) == []


def test_invalid_error_type_is_rejected(claim: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        plant(claim, "unknown_error", 1, seed=1)


def test_invalid_difficulty_is_rejected(claim: dict[str, Any]) -> None:
    with pytest.raises(ValueError):
        plant(claim, "wrong_date", 4, seed=1)


def test_missing_exclusion_cannot_be_planted(claim: dict[str, Any]) -> None:
    claim["exclusions"] = []

    with pytest.raises(ValueError):
        plant(claim, "missing_exclusion", 1, seed=1)

def test_remove_only_exclusion_returns_no_exclusions_listed() -> None:
    result = _remove_exclusion(
        "Cosmetic treatment",
        "Cosmetic treatment",
    )

    assert result == "No exclusions listed"        


