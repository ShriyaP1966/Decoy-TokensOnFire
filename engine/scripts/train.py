"""Train and evaluate the simulated reviewer miss-prediction model."""

import json
from pathlib import Path
from typing import Any

import numpy as np

from engine.prediction import (
    MODEL_VERSION,
    _fit_pipeline,
    _usable_rows,
    evaluate_model,
)

ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "data" / "simulated_reviews.json"
MODEL_PATH = ROOT / "src" / "engine" / "data" / "model.json"


def main() -> None:
    rows: list[dict[str, Any]] = json.loads(
        DATA_PATH.read_text(encoding="utf-8")
    )

    inputs, targets, groups = _usable_rows(rows)

    vectorizer, model, matrix = _fit_pipeline(inputs, targets)

    feature_names = vectorizer.get_feature_names_out().tolist()
    training_averages = np.asarray(matrix.mean(axis=0)).ravel().tolist()

    feature_ranges = {
        feature: {
            "min": min(
                float(row["features"][feature])
                for row in rows
            ),
            "max": max(
                float(row["features"][feature])
                for row in rows
            ),
        }
        for feature in (
            "time_ratio",
            "position",
            "approvals_streak",
        )
    }

    metrics = evaluate_model(rows)

    model_data = {
        "model_version": MODEL_VERSION,
        "training_source": "simulated_reviewers",
        "seed": 20260101,
        "reviewers": len(set(groups)),
        "training_rows": len(inputs),
        "caught_rows": int(np.sum(targets == 0)),
        "missed_rows": int(np.sum(targets == 1)),
        "feature_names": feature_names,
        "coefficients": model.coef_[0].tolist(),
        "intercept": float(model.intercept_[0]),
        "training_averages": training_averages,
        "feature_ranges": feature_ranges,
        "metrics": metrics,
    }

    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    MODEL_PATH.write_text(
        json.dumps(model_data, indent=2),
        encoding="utf-8",
    )

    print("Training completed.")
    print(f"Model version: {MODEL_VERSION}")
    print(f"Training rows: {len(inputs)}")
    print(f"Reviewers: {len(set(groups))}")
    print(f"Metrics: {json.dumps(metrics, indent=2)}")
    print(f"Saved model: {MODEL_PATH}")


if __name__ == "__main__":
    main()