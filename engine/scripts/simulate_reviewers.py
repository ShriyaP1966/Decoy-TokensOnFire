
"""Generate reproducible simulated reviewer data."""

import json
import random
from pathlib import Path
from typing import Any

SEED = 20260101
REVIEWERS = 240
ROWS_PER_REVIEWER = 12

ERROR_TYPES = [
    "swapped_digits",
    "wrong_date",
    "missing_exclusion",
    "wrong_patient_detail",
]

HABITS = ["careful", "rushed", "blind"]


def generate_rows() -> list[dict[str, Any]]:
    rng = random.Random(SEED)
    rows = []

    for reviewer_number in range(1, REVIEWERS + 1):
        habit = rng.choice(HABITS)
        blind_type = rng.choice(ERROR_TYPES) if habit == "blind" else None

        for index in range(ROWS_PER_REVIEWER):
            error_type = rng.choice(ERROR_TYPES)
            difficulty = rng.randint(1, 3)
            position = index + 1

            if habit == "careful":
                bill_opened = int(rng.random() < 0.95)
                target_opened = int(rng.random() < 0.90)
                time_ratio = rng.uniform(1.0, 1.8)
                approvals_streak = rng.randint(0, 2)

            elif habit == "rushed":
                bill_opened = int(rng.random() < 0.45)
                target_opened = int(rng.random() < 0.35)
                time_ratio = rng.uniform(0.2, 0.8)
                approvals_streak = rng.randint(2, 7)

            else:
                bill_opened = int(rng.random() < 0.75)
                target_opened = int(
                    rng.random() < (0.20 if error_type == blind_type else 0.85)
                )
                time_ratio = rng.uniform(0.7, 1.3)
                approvals_streak = rng.randint(0, 4)

            catch_score = (
                0.15
                + 0.25 * bill_opened
                + 0.30 * target_opened
                + 0.12 * min(time_ratio, 1.5)
                - 0.12 * (difficulty - 1)
                - 0.015 * (position - 1)
                - 0.025 * approvals_streak
            )

            catch_probability = max(0.05, min(0.95, catch_score))
            wrong_reason_probability = 0.04 + (
                0.05 if not target_opened else 0
            )

            draw = rng.random()

            if draw < wrong_reason_probability:
                outcome = "wrong_reason"
            elif draw < wrong_reason_probability + (
                1 - wrong_reason_probability
            ) * catch_probability:
                outcome = "caught"
            else:
                outcome = "missed"

            rows.append(
                {
                    "reviewer_id": f"sim-reviewer-{reviewer_number:03d}",
                    "round": 1 if index < ROWS_PER_REVIEWER // 2 else 2,
                    "error_type": error_type,
                    "difficulty": difficulty,
                    "features": {
                        "bill_opened": bill_opened,
                        "target_section_opened": target_opened,
                        "time_ratio": round(time_ratio, 4),
                        "position": position,
                        "approvals_streak": approvals_streak,
                    },
                    "outcome": outcome,
                }
            )

    return rows


def main() -> None:
    rows = generate_rows()

    output = (
        Path(__file__).resolve().parents[1]
        / "src"
        / "engine"
        / "data"
        / "simulated_reviews.json"
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(rows, indent=2), encoding="utf-8")

    reviewers = {row["reviewer_id"] for row in rows}
    outcomes = {
        outcome: sum(row["outcome"] == outcome for row in rows)
        for outcome in ("caught", "missed", "wrong_reason")
    }

    print(f"Reviewers: {len(reviewers)}")
    print(f"Rows: {len(rows)}")
    print(f"Seed: {SEED}")
    print(f"Outcomes: {outcomes}")
    print(f"Saved: {output}")


if __name__ == "__main__":
    main()
