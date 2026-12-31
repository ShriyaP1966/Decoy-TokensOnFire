
"""Reviewer miss prediction and model explanations for Decoy."""

from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING, Any, TypedDict

if TYPE_CHECKING:
    import numpy as np
    from sklearn.feature_extraction import DictVectorizer
    from sklearn.linear_model import LogisticRegression


class _Reason(TypedDict):
    feature: str
    label: str
    contribution: float


MODEL_VERSION = "sim-1.0"

ERROR_TYPES = {
    "swapped_digits",
    "wrong_date",
    "missing_exclusion",
    "wrong_patient_detail",
}

FORBIDDEN_FEATURES = {
    "decision",
    "flagged_field",
    "reviewer_id",
    "reviewer_nickname",
    "nickname",
}

_LABELS = {
    "bill_opened": {
        0: "Bill not opened",
        1: "Bill opened",
    },
    "target_section_opened": {
        0: "Correct section not opened",
        1: "Correct section opened",
    },
}

_MODEL_PATH = Path(__file__).resolve().parent / "data" / "model.json"
@lru_cache(maxsize=1)
def _load_model_data() -> dict[str, Any]:
    if not _MODEL_PATH.exists():
        raise RuntimeError("Trained model file is missing.")

    data: Any = json.loads(
        _MODEL_PATH.read_text(encoding="utf-8")
    )

    if not isinstance(data, dict):
        raise RuntimeError("Trained model file must contain a JSON object.")

    return data

_model_state: dict[str, Any] | None = None


def _prepare_row(row: dict[str, Any]) -> tuple[dict[str, Any], int]:
    """Validate and convert one export row into model input."""

    if not isinstance(row, dict):
        raise ValueError("Every training row must be an object.")

    required = {
        "reviewer_id",
        "round",
        "error_type",
        "difficulty",
        "features",
        "outcome",
    }

    missing = required - set(row)
    if missing:
        raise ValueError(f"Training row is missing: {sorted(missing)}")

    if not isinstance(row["reviewer_id"], str) or not row["reviewer_id"]:
        raise ValueError("reviewer_id must be a non-empty string.")

    if row["round"] not in (1, 2):
        raise ValueError("round must be 1 or 2.")

    if row["error_type"] not in ERROR_TYPES:
        raise ValueError("Unknown error_type.")

    difficulty = row["difficulty"]

    if (
        isinstance(difficulty, bool)
        or not isinstance(difficulty, int)
        or difficulty not in (1, 2, 3)
    ):
        raise ValueError("difficulty must be 1, 2, or 3.")

    if row["outcome"] not in {"caught", "missed", "wrong_reason"}:
        raise ValueError("Unknown outcome.")

    features = row["features"]

    if not isinstance(features, dict):
        raise ValueError("features must be an object.")

    forbidden = FORBIDDEN_FEATURES.intersection(features)

    if forbidden:
        raise ValueError(
            f"Forbidden model features supplied: {sorted(forbidden)}"
        )

    model_input: dict[str, Any] = {
        "error_type": row["error_type"],
        "difficulty": float(difficulty),
    }

    for name, value in features.items():
        if not isinstance(name, str) or not name:
            raise ValueError("Feature names must be non-empty strings.")

        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"Feature {name!r} must be numeric.")

        if not math.isfinite(value):
            raise ValueError(f"Feature {name!r} must be finite.")

        model_input[f"features__{name}"] = float(value)

    target = 1 if row["outcome"] == "missed" else 0

    return model_input, target


def _usable_rows(
    rows: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], np.ndarray, list[str]]:
    """Prepare rows, excluding wrong_reason outcomes."""

    import numpy as np

    if not isinstance(rows, list):
        raise ValueError("rows must be a list.")

    prepared: list[dict[str, Any]] = []
    targets: list[int] = []
    groups: list[str] = []

    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Every training row must be an object.")

        if row.get("outcome") == "wrong_reason":
            continue

        model_input, target = _prepare_row(row)

        prepared.append(model_input)
        targets.append(target)
        groups.append(row["reviewer_id"])

    if len(prepared) < 4:
        raise ValueError("At least four usable training rows are required.")

    if len(set(targets)) != 2:
        raise ValueError("Training data must contain caught and missed rows.")

    return prepared, np.asarray(targets, dtype=int), groups


def _fit_pipeline(
    inputs: list[dict[str, Any]],
    targets: np.ndarray,
) -> tuple[DictVectorizer, LogisticRegression, np.ndarray]:
    """Fit vectorizer and logistic regression."""

    from sklearn.feature_extraction import DictVectorizer
    from sklearn.linear_model import LogisticRegression

    vectorizer = DictVectorizer(sparse=True)
    matrix = vectorizer.fit_transform(inputs)

    model = LogisticRegression(
        max_iter=1000,
        random_state=42,
    )

    model.fit(matrix, targets)

    return vectorizer, model, matrix


def train_model(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Train the miss-prediction model from exported review rows."""

    import numpy as np

    global _model_state

    inputs, targets, groups = _usable_rows(rows)

    if len(set(groups)) < 2:
        raise ValueError("Training requires at least two reviewers.")

    vectorizer, model, matrix = _fit_pipeline(inputs, targets)

    background = np.asarray(matrix.mean(axis=0)).reshape(1, -1)

    _model_state = {
        "vectorizer": vectorizer,
        "model": model,
        "background": background,
        "feature_names": vectorizer.get_feature_names_out(),
        "training_mean": background.ravel(),
        "training_rows": len(inputs),
        "reviewers": len(set(groups)),
    }

    return {
        "model_version": MODEL_VERSION,
        "training_rows": len(inputs),
        "reviewers": len(set(groups)),
        "caught_rows": int(np.sum(targets == 0)),
        "missed_rows": int(np.sum(targets == 1)),
    }


def _make_baseline_input(
    model_input: dict[str, Any],
) -> dict[str, Any]:
    """Keep only error type for the comparison baseline."""

    return {"error_type": model_input["error_type"]}


def evaluate_model(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Compare full model with error-type-only baseline using GroupKFold."""

    import numpy as np
    from sklearn.metrics import brier_score_loss, log_loss
    from sklearn.model_selection import GroupKFold

    inputs, targets, groups = _usable_rows(rows)

    reviewer_count = len(set(groups))

    if reviewer_count < 2:
        raise ValueError("Grouped evaluation requires at least two reviewers.")

    folds = min(5, reviewer_count)
    splitter = GroupKFold(n_splits=folds)

    full_predictions = np.zeros(len(targets), dtype=float)
    baseline_predictions = np.zeros(len(targets), dtype=float)

    for train_idx, test_idx in splitter.split(inputs, targets, groups):
        y_train = targets[train_idx]

        if len(set(y_train)) != 2:
            raise ValueError(
                "A validation training fold contains only one outcome class. "
                "More reviewer data is needed."
            )

        train_inputs = [inputs[i] for i in train_idx]
        test_inputs = [inputs[i] for i in test_idx]

        full_vectorizer, full_model, _ = _fit_pipeline(
            train_inputs,
            y_train,
        )

        full_matrix = full_vectorizer.transform(test_inputs)

        full_predictions[test_idx] = (
            full_model.predict_proba(full_matrix)[:, 1]
        )

        baseline_train = [
            _make_baseline_input(inputs[i]) for i in train_idx
        ]

        baseline_test = [
            _make_baseline_input(inputs[i]) for i in test_idx
        ]

        baseline_vectorizer, baseline_model, _ = _fit_pipeline(
            baseline_train,
            y_train,
        )

        baseline_matrix = baseline_vectorizer.transform(baseline_test)

        baseline_predictions[test_idx] = (
            baseline_model.predict_proba(baseline_matrix)[:, 1]
        )

    return {
        "folds": folds,
        "reviewers": reviewer_count,
        "rows": len(targets),
        "model": {
            "log_loss": float(
                log_loss(targets, full_predictions, labels=[0, 1])
            ),
            "brier_score": float(
                brier_score_loss(targets, full_predictions)
            ),
        },
        "error_type_baseline": {
            "log_loss": float(
                log_loss(targets, baseline_predictions, labels=[0, 1])
            ),
            "brier_score": float(
                brier_score_loss(targets, baseline_predictions)
            ),
        },
    }


def _reason_label(
    feature_name: str,
    value: float,
    feature_ranges: dict[str, Any],
) -> str:
    """Convert internal model features into plain user-facing labels."""

    if feature_name.startswith("features__"):
        name = feature_name.removeprefix("features__")

        if name in _LABELS:
            return _LABELS[name][int(value >= 0.5)]

        if name == "time_ratio":
            if value < 1:
                return "Faster than your usual time"
            if value > 1:
                return "Slower than your usual time"
            return "Usual review time"

        if name == "approvals_streak":
            return (
                "Several approvals in a row"
                if value > 0
                else "No recent approval streak"
            )

        if name == "position":
            midpoint = (
                float(feature_ranges["position"]["min"])
                + float(feature_ranges["position"]["max"])
            ) / 2

            return (
                "Early in the round"
                if value <= midpoint
                else "Later in the round"
            )

        return "Review behaviour"

    if feature_name == "difficulty":
        return "Harder-to-spot error" if value > 1 else "Error difficulty"

    return "Review pattern"

def explain(features: dict[str, Any]) -> dict[str, Any]:
    """Predict miss probability using portable JSON model inference.

    This function does not require training or ML libraries at runtime.
    """

    if not isinstance(features, dict):
        raise ValueError("features must be an object.")

    row = {
        "reviewer_id": "prediction-only",
        "round": 1,
        "error_type": features.get("error_type"),
        "difficulty": features.get("difficulty"),
        "features": {
            key: value
            for key, value in features.items()
            if key not in {"error_type", "difficulty"}
        },
        "outcome": "missed",
    }

    model_input, _ = _prepare_row(row)

    model_data = _load_model_data()
    feature_ranges = model_data["feature_ranges"]

    for feature, bounds in feature_ranges.items():
        key = f"features__{feature}"
        raw_value = float(model_input.get(key, 0.0))

        model_input[key] = min(
            max(raw_value, float(bounds["min"])),
            float(bounds["max"]),
        )
    names = model_data["feature_names"]
    coefficients = model_data["coefficients"]
    averages = model_data["training_averages"]
    intercept = float(model_data["intercept"])

    if not (
        len(names) == len(coefficients) == len(averages)
    ):
        raise ValueError("Invalid model file: feature dimensions differ.")

    values: list[float] = []

    for name in names:
        if name.startswith("error_type="):
            value = float(
                model_input["error_type"]
                == name.removeprefix("error_type=")
            )
        else:
            value = float(model_input.get(name, 0.0))

        values.append(value)

    linear_score = intercept + sum(
        float(coefficient) * value
        for coefficient, value in zip(
            coefficients,
            values,
            strict=True,
        )
    )

    if linear_score >= 0:
        probability = 1.0 / (1.0 + math.exp(-linear_score))
    else:
        exp_score = math.exp(linear_score)
        probability = exp_score / (1.0 + exp_score)

    reasons: list[_Reason] = []
    error_type_contribution = 0.0

    for name, value, coefficient, average in zip(
        names,
        values,
        coefficients,
        averages,
        strict=True,
    ):
        contribution = float(coefficient) * (
            value - float(average)
        )

        if abs(contribution) < 1e-8:
            continue

        if name.startswith("error_type="):
            error_type_contribution += contribution
            continue

        reasons.append(
            {
                "feature": name,
                "label": _reason_label(name, value, feature_ranges),
                "contribution": contribution,
            }
        )

    if abs(error_type_contribution) >= 1e-8:
        reasons.append(
            {
                "feature": "error_type",
                "label": (
                    "Error type: "
                    + str(model_input["error_type"]).replace("_", " ")
                ),
                "contribution": error_type_contribution,
            }
        )

    reasons.sort(
        key=lambda item: abs(item["contribution"]),
        reverse=True,
    )

    return {
        "miss_probability": probability,
        "reasons": reasons[:3],
        "model_version": model_data["model_version"],
    }


def validate_shap(
    sample_features: dict[str, Any],
) -> dict[str, float]:
    """Compare coefficient-based contributions with SHAP contributions."""

    import numpy as np
    import shap

    if _model_state is None:
        raise RuntimeError("Train the model before validating SHAP.")

    row = {
        "reviewer_id": "shap-validation",
        "round": 1,
        "error_type": sample_features.get("error_type"),
        "difficulty": sample_features.get("difficulty"),
        "features": {
            key: value
            for key, value in sample_features.items()
            if key not in {"error_type", "difficulty"}
        },
        "outcome": "missed",
    }

    model_input, _ = _prepare_row(row)

    vectorizer = _model_state["vectorizer"]
    model = _model_state["model"]

    matrix = vectorizer.transform([model_input])
    values = np.asarray(matrix.toarray(), dtype=float)

    means = _model_state["training_mean"]
    expected = model.coef_[0] * (values[0] - means)

    explainer = shap.LinearExplainer(
        model,
        _model_state["background"],
    )

    shap_values = explainer.shap_values(values)
    shap_array = np.asarray(shap_values)

    if shap_array.ndim == 3:
        shap_array = shap_array[-1]

    if shap_array.ndim == 2:
        shap_array = shap_array[0]

    difference = np.abs(expected - shap_array)

    return {
        "max_absolute_difference": float(np.max(difference)),
        "mean_absolute_difference": float(np.mean(difference)),
    }
