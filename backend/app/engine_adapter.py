"""Isolated adapter for the Decoy engine.

Wires the real `plant`, `check`, `choose_next`, `best_pair`, and `explain`
functions plus `MODEL_VERSION` from `decoy-engine` (fails loudly if the
package is missing).
"""

from typing import Any, cast

from engine import best_pair as engine_best_pair
from engine import check as engine_check
from engine import choose_next as engine_choose_next
from engine import explain as engine_explain
from engine import plant as engine_plant
from engine.prediction import MODEL_VERSION as ENGINE_MODEL_VERSION

from app.schemas import ErrorType

MODEL_VERSION: str = str(ENGINE_MODEL_VERSION)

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
    """Delegate miss prediction explanation to decoy-engine.

    Returns `(miss_probability, reasons, model_version)`.
    """
    result = cast(dict[str, Any], engine_explain(features))
    probability = float(result["miss_probability"])
    reasons = [dict(entry) for entry in result["reasons"]]
    model_version = str(result["model_version"])
    return probability, reasons, model_version
