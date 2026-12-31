"""Adaptive error selection using seeded Thompson sampling."""

import random
from typing import Any, TypedDict


class _Reason(TypedDict):
    feature: str
    label: str
    contribution: float


ERROR_TYPES = (
    "swapped_digits",
    "wrong_date",
    "missing_exclusion",
    "wrong_patient_detail",
)

VALID_OUTCOMES = {"caught", "missed", "wrong_reason"}


def choose_next(
    type_stats: dict[str, dict[str, Any]],
    seed: int,
) -> tuple[str, int]:
    """
    Select an error type using Thompson sampling.

    missed and wrong_reason count as misses.
    caught counts as successfully detected.

    Difficulty:
    - Previous outcome caught: increase by one.
    - Previous outcome missed/wrong_reason: keep unchanged.
    - Default difficulty: 2.
    """

    if not isinstance(type_stats, dict):
        raise TypeError("type_stats must be a dictionary")

    rng = random.Random(seed)
    sampled_scores: dict[str, float] = {}

    for error_type in ERROR_TYPES:
        stats = type_stats.get(error_type, {})

        if not isinstance(stats, dict):
            raise ValueError(f"Invalid statistics for {error_type}")

        caught = stats.get("caught", 0)
        missed = stats.get("missed", 0)
        wrong_reason = stats.get("wrong_reason", 0)

        for name, value in (
            ("caught", caught),
            ("missed", missed),
            ("wrong_reason", wrong_reason),
        ):
            if type(value) is not int or value < 0:
                raise ValueError(f"{name} must be a non-negative integer")

        alpha = 1 + missed + wrong_reason
        beta = 1 + caught

        sampled_scores[error_type] = rng.betavariate(alpha, beta)

    selected_type = max(
        ERROR_TYPES,
        key=lambda error_type: sampled_scores[error_type],
    )

    selected_stats = type_stats.get(selected_type, {})

    difficulty = selected_stats.get("difficulty", 2)
    last_outcome = selected_stats.get("last_outcome")

    if type(difficulty) is not int or difficulty not in (1, 2, 3):
        raise ValueError("difficulty must be 1, 2, or 3")

    if last_outcome is not None and last_outcome not in VALID_OUTCOMES:
        raise ValueError("Invalid last_outcome")

    if last_outcome == "caught":
        difficulty = min(3, difficulty + 1)

    return selected_type, difficulty



