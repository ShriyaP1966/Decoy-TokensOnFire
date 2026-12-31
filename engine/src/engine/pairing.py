"""Find complementary Round 1 reviewers by error-type coverage."""

from itertools import combinations
from typing import Any, TypedDict

ERROR_TYPES = (
    "swapped_digits",
    "wrong_date",
    "missing_exclusion",
    "wrong_patient_detail",
)


class _ValidatedReviewer(TypedDict):
    reviewer_id: str
    caught_types: set[str]
    false_alarms: int
    genuine_total: int


def best_pair(reviewers: list[dict[str, Any]]) -> dict[str, Any] | None:
    """
    Select the best pair from finished Round 1 reviewers.

    Person 3 filters for reviewers who completed all 10 claims.

    Input:
        [
            {
                "reviewer_id": "r1",
                "caught_types": ["swapped_digits", "wrong_date"],
                "false_alarms": 1,
                "genuine_total": 6
            }
        ]

    Output:
        {
            "a": "r1",
            "b": "r2",
            "coverage": {"count": 4, "total": 4, "value": 1.0},
            "by_type": [
                {"error_type": "...", "covered_by": ["a"]}
            ]
        }

    Returns None if fewer than two reviewers are supplied.
    """

    if not isinstance(reviewers, list):
        raise TypeError("reviewers must be a list")

    validated: list[_ValidatedReviewer] = []
    seen_ids = set()

    for reviewer in reviewers:
        if not isinstance(reviewer, dict):
            raise ValueError("Each reviewer must be a dictionary")

        reviewer_id = reviewer.get("reviewer_id")
        caught_types = reviewer.get("caught_types")
        false_alarms = reviewer.get("false_alarms")
        genuine_total = reviewer.get("genuine_total")

        if not isinstance(reviewer_id, str) or not reviewer_id.strip():
            raise ValueError("Invalid reviewer_id")

        if reviewer_id in seen_ids:
            raise ValueError("Duplicate reviewer_id")

        seen_ids.add(reviewer_id)

        if not isinstance(caught_types, list):
            raise ValueError("caught_types must be a list")

        if any(error not in ERROR_TYPES for error in caught_types):
            raise ValueError("Unknown error type in caught_types")

        if len(caught_types) != len(set(caught_types)):
            raise ValueError("Duplicate error types in caught_types")

        if isinstance(false_alarms, bool) or not isinstance(false_alarms, int) or false_alarms < 0:
            raise ValueError("false_alarms must be a non-negative integer")

        if (
            isinstance(genuine_total, bool)
            or not isinstance(genuine_total, int)
            or genuine_total < 0
        ):
            raise ValueError("genuine_total must be a non-negative integer")

        if false_alarms > genuine_total:
            raise ValueError("false_alarms cannot exceed genuine_total")

        validated.append(
            {
                "reviewer_id": reviewer_id,
                "caught_types": set(caught_types),
                "false_alarms": false_alarms,
                "genuine_total": genuine_total,
            }
        )

    if len(validated) < 2:
        return None

    validated.sort(key=lambda item: item["reviewer_id"])
    best_pair_data: dict[str, Any] | None = None
    best_key: tuple[int, float, str, str] | None = None

    for first, second in combinations(validated, 2):
        covered = first["caught_types"] | second["caught_types"]
        coverage_count = len(covered)

        total_false_alarms = first["false_alarms"] + second["false_alarms"]
        total_genuine = first["genuine_total"] + second["genuine_total"]

        combined_false_alarm_rate = total_false_alarms / total_genuine if total_genuine else 0.0

        # Highest coverage, then lowest false-alarm rate,
        # then alphabetical reviewer IDs.
        key = (
            -coverage_count,
            combined_false_alarm_rate,
            first["reviewer_id"],
            second["reviewer_id"],
        )

        if best_key is None or key < best_key:
            best_key = key

            by_type = []

            for error_type in ERROR_TYPES:
                covered_by = []

                if error_type in first["caught_types"]:
                    covered_by.append("a")

                if error_type in second["caught_types"]:
                    covered_by.append("b")

                by_type.append(
                    {
                        "error_type": error_type,
                        "covered_by": covered_by,
                    }
                )

            best_pair_data = {
                "a": first["reviewer_id"],
                "b": second["reviewer_id"],
                "coverage": {
                    "count": coverage_count,
                    "total": len(ERROR_TYPES),
                    "value": coverage_count / len(ERROR_TYPES),
                },
                "by_type": by_type,
            }

    return best_pair_data



