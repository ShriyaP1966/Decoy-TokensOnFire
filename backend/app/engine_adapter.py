"""Isolated adapter for the Decoy engine.

Wires the real `plant`, `check`, `choose_next`, and `best_pair` functions from
`decoy-engine` (fails loudly if the package is missing). Keeps `explain()` as a
stub reporting `model_version="stub"` until the trained model PR lands.
"""

from typing import Any, cast

from engine import best_pair as engine_best_pair
from engine import check as engine_check
from engine import choose_next as engine_choose_next
from engine import plant as engine_plant

from app.schemas import ErrorType

MODEL_VERSION = "stub"

ALL_ERROR_TYPES: tuple[ErrorType, ...] = (
    "swapped_digits",
    "wrong_date",
    "missing_exclusion",
    "wrong_patient_detail",
)


def plant(
    claim: dict[str, Any],
    error_type: ErrorType,
    difficulty: int,
    seed: int,
) -> tuple[dict[str, str], dict[str, Any]]:
    """Delegate deterministic error planting to decoy-engine."""
    return cast(
        tuple[dict[str, str], dict[str, Any]],
        engine_plant(claim, error_type, difficulty, seed),
    )


def check(claim: dict[str, Any], summary: dict[str, str]) -> list[str]:
    """Delegate claim/summary fact validation to decoy-engine."""
    return cast(list[str], engine_check(claim, summary))


def choose_next(
    type_stats: dict[str, dict[str, Any]],
    seed: int,
) -> tuple[ErrorType, int]:
    """Delegate adaptive Round 2 targeting to decoy-engine."""
    error_type, difficulty = engine_choose_next(type_stats, seed)
    return cast(ErrorType, error_type), int(difficulty)


def best_pair(reviewers: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Delegate team blind-spot pairing to decoy-engine."""
    return cast(dict[str, Any] | None, engine_best_pair(reviewers))


def explain(features: dict[str, Any]) -> tuple[float, list[dict[str, Any]], str]:
    """Stub explanation returning (miss_probability, reasons, model_version='stub')."""
    score = 0.45
    reasons: list[dict[str, Any]] = []

    if features.get("bill_opened") == 0:
        score += 0.25
        reasons.append(
            {
                "feature": "bill_opened",
                "label": "Bill not opened",
                "contribution": 0.9,
            }
        )
    else:
        score -= 0.15
        reasons.append(
            {
                "feature": "bill_opened",
                "label": "Bill opened",
                "contribution": -0.5,
            }
        )

    if features.get("target_section_opened") == 0:
        score += 0.15
        reasons.append(
            {
                "feature": "target_section_opened",
                "label": "Relevant section not opened",
                "contribution": 0.6,
            }
        )

    time_ratio = float(features.get("time_ratio", 1.0))
    if time_ratio < 0.8:
        score += 0.1
        reasons.append(
            {
                "feature": "time_ratio",
                "label": "Faster than usual review time",
                "contribution": 0.4,
            }
        )

    probability = max(0.0, min(1.0, round(score, 4)))
    return probability, reasons, MODEL_VERSION
