from typing import Any

import pytest

from engine.pairing import best_pair

Reviewer = dict[str, Any]


def test_finds_complementary_pair() -> None:
    reviewers: list[Reviewer] = [
        {
            "reviewer_id": "r1",
            "caught_types": ["swapped_digits", "wrong_date"],
            "false_alarms": 1,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r2",
            "caught_types": [
                "wrong_date",
                "missing_exclusion",
                "wrong_patient_detail",
            ],
            "false_alarms": 0,
            "genuine_total": 6,
        },
    ]

    result = best_pair(reviewers)
    assert result is not None

    assert result["a"] == "r1"
    assert result["b"] == "r2"
    assert result["coverage"] == {
        "count": 4,
        "total": 4,
        "value": 1.0,
    }

    assert result["by_type"] == [
        {"error_type": "swapped_digits", "covered_by": ["a"]},
        {"error_type": "wrong_date", "covered_by": ["a", "b"]},
        {"error_type": "missing_exclusion", "covered_by": ["b"]},
        {"error_type": "wrong_patient_detail", "covered_by": ["b"]},
    ]


def test_returns_none_with_fewer_than_two_reviewers() -> None:
    assert best_pair([]) is None

    assert best_pair(
        [
            {
                "reviewer_id": "r1",
                "caught_types": [],
                "false_alarms": 0,
                "genuine_total": 6,
            }
        ]
    ) is None


def test_only_caught_types_count_as_coverage() -> None:
    reviewers: list[Reviewer] = [
        {
            "reviewer_id": "r1",
            "caught_types": ["swapped_digits"],
            "false_alarms": 0,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r2",
            "caught_types": [],
            "false_alarms": 0,
            "genuine_total": 6,
        },
    ]

    result = best_pair(reviewers)
    assert result is not None

    assert result["coverage"]["count"] == 1
    assert result["by_type"][0]["covered_by"] == ["a"]
    assert result["by_type"][1]["covered_by"] == []


def test_false_alarm_rate_breaks_coverage_tie() -> None:
    reviewers: list[Reviewer] = [
        {
            "reviewer_id": "r1",
            "caught_types": ["swapped_digits"],
            "false_alarms": 3,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r2",
            "caught_types": ["wrong_date"],
            "false_alarms": 0,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r3",
            "caught_types": ["wrong_date"],
            "false_alarms": 1,
            "genuine_total": 6,
        },
    ]

    result = best_pair(reviewers)
    assert result is not None

    assert result["a"] == "r1"
    assert result["b"] == "r2"


def test_all_four_types_are_always_returned() -> None:
    reviewers: list[Reviewer] = [
        {
            "reviewer_id": "r1",
            "caught_types": [],
            "false_alarms": 0,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r2",
            "caught_types": [],
            "false_alarms": 0,
            "genuine_total": 6,
        },
    ]

    result = best_pair(reviewers)
    assert result is not None

    assert len(result["by_type"]) == 4
    assert all(item["covered_by"] == [] for item in result["by_type"])


def test_alphabetical_ids_break_remaining_ties() -> None:
    reviewers: list[Reviewer] = [
        {
            "reviewer_id": "r3",
            "caught_types": ["swapped_digits"],
            "false_alarms": 0,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r2",
            "caught_types": ["swapped_digits"],
            "false_alarms": 0,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r1",
            "caught_types": ["swapped_digits"],
            "false_alarms": 0,
            "genuine_total": 6,
        },
    ]

    result = best_pair(reviewers)
    assert result is not None

    assert result["a"] == "r1"
    assert result["b"] == "r2"


def test_rejects_duplicate_reviewer_ids() -> None:
    reviewers: list[Reviewer] = [
        {
            "reviewer_id": "r1",
            "caught_types": [],
            "false_alarms": 0,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r1",
            "caught_types": [],
            "false_alarms": 0,
            "genuine_total": 6,
        },
    ]

    with pytest.raises(ValueError):
        best_pair(reviewers)


def test_rejects_invalid_false_alarm_counts() -> None:
    reviewers: list[Reviewer] = [
        {
            "reviewer_id": "r1",
            "caught_types": [],
            "false_alarms": 7,
            "genuine_total": 6,
        },
        {
            "reviewer_id": "r2",
            "caught_types": [],
            "false_alarms": 0,
            "genuine_total": 6,
        },
    ]

    with pytest.raises(ValueError):
        best_pair(reviewers)



