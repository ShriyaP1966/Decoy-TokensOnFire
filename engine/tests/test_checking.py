import copy
from typing import Any, cast

import pytest

from engine.checking import check
from engine.planting import _make_summary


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


@pytest.fixture
def summary(claim: dict[str, Any]) -> dict[str, str]:
    return _make_summary(claim)


def test_clean_summary_returns_empty_list(
    claim: dict[str, Any],
    summary: dict[str, str],
) -> None:
    assert check(claim, summary) == []


@pytest.mark.parametrize(
    "field",
    [
        "patient",
        "dates",
        "amounts",
        "exclusions",
        "recommendation",
    ],
)
def test_detects_each_changed_section(
    claim: dict[str, Any],
    summary: dict[str, str],
    field: str,
) -> None:
    summary[field] = "Intentionally changed value"

    assert check(claim, summary) == [field]


def test_detects_multiple_changed_sections(
    claim: dict[str, Any],
    summary: dict[str, str],
) -> None:
    summary["patient"] = "Wrong patient"
    summary["amounts"] = "Wrong amount"
    summary["dates"] = "Wrong dates"

    assert check(claim, summary) == [
        "patient",
        "dates",
        "amounts",
    ]


def test_missing_summary_field_is_rejected(
    claim: dict[str, Any],
    summary: dict[str, str],
) -> None:
    del summary["patient"]

    with pytest.raises(ValueError, match="Missing"):
        check(claim, summary)


def test_extra_summary_field_is_rejected(
    claim: dict[str, Any],
    summary: dict[str, str],
) -> None:
    summary["extra"] = "Unexpected field"

    with pytest.raises(ValueError, match="extra"):
        check(claim, summary)


def test_non_dictionary_summary_is_rejected(
    claim: dict[str, Any],
) -> None:
    invalid_summary = cast(dict[str, str], "not a dictionary")

    with pytest.raises(ValueError, match="summary"):
        check(claim, invalid_summary)


def test_non_string_summary_value_is_rejected(
    claim: dict[str, Any],
    summary: dict[str, str],
) -> None:
    invalid_summary = summary
    invalid_summary["amounts"] = cast(str, 60500)

    with pytest.raises(ValueError, match="string"):
        check(claim, invalid_summary)


def test_check_does_not_modify_original_claim(
    claim: dict[str, Any],
    summary: dict[str, str],
) -> None:
    original = copy.deepcopy(claim)

    check(claim, summary)

    assert claim == original


def test_invalid_claim_is_rejected(
    summary: dict[str, str],
) -> None:
    invalid_claim: dict[str, Any] = {"claim_ref": "DEC-1001"}

    with pytest.raises(ValueError):
        check(invalid_claim, summary)



