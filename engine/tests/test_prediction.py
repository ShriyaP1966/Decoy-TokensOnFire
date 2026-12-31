import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from engine.prediction import (
    evaluate_model,
    explain,
    train_model,
    validate_shap,
)


def make_rows() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    reviewers = ["R1", "R2", "R3", "R4", "R5", "R6"]

    for reviewer in reviewers:
        for index in range(8):
            missed = index % 2 == 0

            rows.append(
                {
                    "reviewer_id": reviewer,
                    "round": 1,
                    "error_type": [
                        "swapped_digits",
                        "wrong_date",
                        "missing_exclusion",
                        "wrong_patient_detail",
                    ][index % 4],
                    "difficulty": (index % 3) + 1,
                    "features": {
                        "bill_opened": 0 if missed else 1,
                        "target_section_opened": 0 if missed else 1,
                        "time_ratio": 0.5 if missed else 1.2,
                        "position": index + 1,
                        "approvals_streak": index % 3,
                    },
                    "outcome": "missed" if missed else "caught",
                }
            )

    return rows


def test_train_model_returns_metadata() -> None:
    result = train_model(make_rows())

    assert result["model_version"]
    assert result["training_rows"] == 48
    assert result["reviewers"] == 6
    assert result["caught_rows"] == 24
    assert result["missed_rows"] == 24


def test_wrong_reason_rows_are_excluded() -> None:
    rows = make_rows()

    rows.append(
        {
            "reviewer_id": "R1",
            "round": 1,
            "error_type": "wrong_date",
            "difficulty": 2,
            "features": {"bill_opened": 0},
            "outcome": "wrong_reason",
        }
    )

    result = train_model(rows)

    assert result["training_rows"] == 48


def test_evaluation_uses_grouped_validation() -> None:
    result = evaluate_model(make_rows())

    assert result["folds"] == 5
    assert result["reviewers"] == 6
    assert 0 <= result["model"]["brier_score"] <= 1
    assert 0 <= result["error_type_baseline"]["brier_score"] <= 1


def test_explain_returns_valid_probability() -> None:
    train_model(make_rows())

    result = explain(
        {
            "error_type": "wrong_date",
            "difficulty": 2,
            "bill_opened": 0,
            "target_section_opened": 0,
            "time_ratio": 0.5,
            "position": 3,
            "approvals_streak": 2,
        }
    )

    assert 0 <= result["miss_probability"] <= 1
    assert result["model_version"]
    assert isinstance(result["reasons"], list)

def test_explain_clamps_time_ratio_outside_training_range() -> None:
    features = {
        "error_type": "wrong_date",
        "difficulty": 2,
        "bill_opened": 0,
        "target_section_opened": 0,
        "position": 3,
        "approvals_streak": 2,
    }

    normal_result = explain(
        {**features, "time_ratio": 1.7999}
    )

    extreme_result = explain(
        {**features, "time_ratio": 20}
    )

    assert (
        extreme_result["miss_probability"]
        == normal_result["miss_probability"]
    )


def test_explain_uses_plain_language_labels() -> None:
    train_model(make_rows())

    result = explain(
        {
            "error_type": "wrong_date",
            "difficulty": 2,
            "bill_opened": 0,
            "target_section_opened": 0,
            "time_ratio": 0.5,
            "position": 3,
            "approvals_streak": 2,
        }
    )

    labels = [reason["label"] for reason in result["reasons"]]

    assert all(isinstance(label, str) for label in labels)
    assert all(label for label in labels)


def test_explain_rejects_forbidden_features() -> None:
    train_model(make_rows())

    with pytest.raises(ValueError):
        explain(
            {
                "error_type": "wrong_date",
                "difficulty": 2,
                "bill_opened": 0,
                "decision": 1,
            }
        )


def test_shap_contributions_match_linear_contributions() -> None:
    train_model(make_rows())

    result = validate_shap(
        {
            "error_type": "wrong_date",
            "difficulty": 2,
            "bill_opened": 0,
            "target_section_opened": 0,
            "time_ratio": 0.5,
            "position": 3,
            "approvals_streak": 2,
        }
    )

    assert result["max_absolute_difference"] < 1e-5


def test_training_rejects_insufficient_rows() -> None:
    with pytest.raises(ValueError):
        train_model(make_rows()[:2])


def test_training_rejects_forbidden_feature() -> None:
    rows = make_rows()
    rows[0]["features"]["decision"] = 1

    with pytest.raises(ValueError):
        train_model(rows)


def test_training_rejects_invalid_outcome() -> None:
    rows = make_rows()
    rows[0]["outcome"] = "unknown"

    with pytest.raises(ValueError):
        train_model(rows)

def test_explain_runs_without_ml_dependencies_in_fresh_process() -> None:
    script = """
import sys
from engine.prediction import explain

result = explain({
    "error_type": "wrong_date",
    "difficulty": 2,
    "bill_opened": 0,
    "target_section_opened": 0,
    "time_ratio": 20,
    "position": 3,
    "approvals_streak": 2,
})

assert 0 <= result["miss_probability"] <= 1

for module in ("numpy", "sklearn", "scipy", "shap"):
    assert module not in sys.modules, module
"""

    subprocess.run(
        [sys.executable, "-c", script],
        check=True,
        cwd=Path(__file__).resolve().parents[1],
    )

