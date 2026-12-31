import copy

import pytest
from engine.checking import check
from engine.planting import _make_summary


@pytest.fixture
def claim():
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
def summary(claim):
    return _make_summary(claim)


def test_clean_summary_returns_empty_list(claim, summary):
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
def test_detects_each_changed_section(claim, summary, field):
    summary[field] = "Intentionally changed value"

    assert check(claim, summary) == [field]


def test_detects_multiple_changed_sections(claim, summary):
    summary["patient"] = "Wrong patient"
    summary["amounts"] = "Wrong amount"
    summary["dates"] = "Wrong dates"

    assert check(claim, summary) == [
        "patient",
        "dates",
        "amounts",
    ]


def test_missing_summary_field_is_rejected(claim, summary):
    del summary["patient"]

    with pytest.raises(ValueError, match="Missing"):
        check(claim, summary)


def test_extra_summary_field_is_rejected(claim, summary):
    summary["extra"] = "Unexpected field"

    with pytest.raises(ValueError, match="extra"):
        check(claim, summary)


def test_non_dictionary_summary_is_rejected(claim):
    with pytest.raises(ValueError, match="summary"):
        check(claim, "not a dictionary")


def test_non_string_summary_value_is_rejected(claim, summary):
    summary["amounts"] = 60500

    with pytest.raises(ValueError, match="string"):
        check(claim, summary)


def test_check_does_not_modify_original_claim(claim, summary):
    original = copy.deepcopy(claim)

    check(claim, summary)

    assert claim == original


def test_invalid_claim_is_rejected(summary):
    invalid_claim = {"claim_ref": "DEC-1001"}

    with pytest.raises(ValueError):
        check(invalid_claim, summary)
