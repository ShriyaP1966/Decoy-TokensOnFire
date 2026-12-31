"""Isolated adapter for the Decoy engine.

`engine/` is not merged on `main` yet, so all 5 agreed functions run through a
deterministic local fallback stub reporting `model_version="stub"`.
When `engine/` lands, only this module needs to switch to importing from `engine`.
"""

import copy
import random
from datetime import date, timedelta
from typing import Any, cast

from app.schemas import ErrorType

MODEL_VERSION = "stub"

ALL_ERROR_TYPES: tuple[ErrorType, ...] = (
    "swapped_digits",
    "wrong_date",
    "missing_exclusion",
    "wrong_patient_detail",
)


def format_inr(amount: int) -> str:
    """Format a whole-rupee integer with Indian digit grouping (e.g. 18500 -> ₹18,500)."""
    sign = "-" if amount < 0 else ""
    digits = str(abs(amount))
    if len(digits) <= 3:
        return f"{sign}₹{digits}"
    head, tail = digits[:-3], digits[-3:]
    groups: list[str] = []
    while len(head) > 2:
        groups.append(head[-2:])
        head = head[:-2]
    if head:
        groups.append(head)
    groups.reverse()
    return f"{sign}₹{','.join(groups)},{tail}"


def format_long_date(iso_date: str) -> str:
    """Format an ISO YYYY-MM-DD date string as '3 November 2026'."""
    parsed = date.fromisoformat(iso_date)
    return f"{parsed.day} {parsed.strftime('%B %Y')}"


def _swap_amount_digits(amount: int, difficulty: int) -> int:
    chars = list(str(amount))
    pairs: list[tuple[int, int]] = [
        (idx, idx + 1) for idx in range(len(chars) - 1) if chars[idx] != chars[idx + 1]
    ]
    if not pairs:
        return amount + 100
    pair_idx = 0 if difficulty == 1 else min(difficulty - 1, len(pairs) - 1)
    i, j = pairs[pair_idx]
    chars[i], chars[j] = chars[j], chars[i]
    swapped = int("".join(chars))
    if swapped == amount:
        return amount + 100
    return swapped


def _shift_date(iso_date: str, difficulty: int) -> date:
    parsed = date.fromisoformat(iso_date)
    delta_days = {1: 10, 2: 5, 3: 2}.get(difficulty, 5)
    return parsed + timedelta(days=delta_days)


def _wrong_age(age: int, difficulty: int) -> int:
    delta = {1: 10, 2: 5, 3: 2}.get(difficulty, 5)
    if age + delta <= 120:
        return age + delta
    return max(0, age - delta)


def plant(
    claim: dict[str, Any],
    error_type: ErrorType,
    difficulty: int,
    seed: int,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Plant exactly one error in a deep copy of claim['genuine_summary'].

    Never mutates the input dict. Returns `(shown_summary, planted)`.
    """
    if difficulty not in (1, 2, 3):
        raise ValueError("difficulty must be 1, 2, or 3.")
    if "genuine_summary" not in claim:
        raise ValueError("claim must include 'genuine_summary'.")

    # Keep RNG isolated and deterministic for future engine parity.
    rng = random.Random(seed)
    summary: dict[str, Any] = copy.deepcopy(claim["genuine_summary"])

    if error_type == "swapped_digits":
        true_amount = int(claim["total_amount"])
        wrong_amount = _swap_amount_digits(true_amount, difficulty)
        true_value = format_inr(true_amount)
        shown_value = format_inr(wrong_amount)
        amounts_text = str(summary["amounts"])
        if true_value in amounts_text:
            summary["amounts"] = amounts_text.replace(true_value, shown_value, 1)
        else:
            summary["amounts"] = f"Total claimed: {shown_value}"
        return summary, {
            "field": "amounts",
            "error_type": "swapped_digits",
            "difficulty": difficulty,
            "true_value": true_value,
            "shown_value": shown_value,
        }

    if error_type == "wrong_date":
        true_iso = str(claim["discharge_date"])
        wrong_date_obj = _shift_date(true_iso, difficulty)
        true_value = format_long_date(true_iso)
        shown_value = f"{wrong_date_obj.day} {wrong_date_obj.strftime('%B %Y')}"
        dates_text = str(summary["dates"])
        if true_value in dates_text:
            summary["dates"] = dates_text.replace(true_value, shown_value, 1)
        else:
            summary["dates"] = f"{dates_text} (discharged {shown_value})"
        return summary, {
            "field": "dates",
            "error_type": "wrong_date",
            "difficulty": difficulty,
            "true_value": true_value,
            "shown_value": shown_value,
        }

    if error_type == "missing_exclusion":
        exclusions = list(claim.get("exclusions", []))
        if not exclusions:
            raise ValueError("Cannot plant missing_exclusion on a claim with no exclusions.")
        chosen_idx = rng.randrange(len(exclusions))
        removed = str(exclusions[chosen_idx])
        remaining = [str(item) for idx, item in enumerate(exclusions) if idx != chosen_idx]
        if remaining:
            shown_value = f"Not covered: {'; '.join(remaining)}"
        else:
            shown_value = "No exclusions listed"
        summary["exclusions"] = shown_value
        return summary, {
            "field": "exclusions",
            "error_type": "missing_exclusion",
            "difficulty": difficulty,
            "true_value": removed,
            "shown_value": shown_value,
        }

    if error_type == "wrong_patient_detail":
        patient = claim["patient"]
        true_age = int(patient["age"])
        wrong_age = _wrong_age(true_age, difficulty)
        true_value = f"Age {true_age}"
        shown_value = f"Age {wrong_age}"
        patient_text = str(summary["patient"])
        age_token = str(true_age)
        if age_token in patient_text:
            summary["patient"] = patient_text.replace(age_token, str(wrong_age), 1)
        else:
            summary["patient"] = f"{patient['name']}, {wrong_age}, {patient['gender']}"
        return summary, {
            "field": "patient",
            "error_type": "wrong_patient_detail",
            "difficulty": difficulty,
            "true_value": true_value,
            "shown_value": shown_value,
        }

    raise ValueError(f"Unsupported error_type: {error_type}")


def check(claim: dict[str, Any], summary: dict[str, Any]) -> list[str]:
    """Validate claim bill facts against a genuine summary. Returns [] when valid."""
    problems: list[str] = []

    required_bill_keys = (
        "claim_ref",
        "hospital",
        "patient",
        "admission_date",
        "discharge_date",
        "diagnosis",
        "line_items",
        "total_amount",
        "exclusions",
    )
    for key in required_bill_keys:
        if key not in claim:
            problems.append(f"bill missing required key: {key}")

    required_summary_keys = ("patient", "dates", "amounts", "exclusions", "recommendation")
    for key in required_summary_keys:
        if key not in summary or not str(summary[key]).strip():
            problems.append(f"summary missing required section: {key}")

    if problems:
        return problems

    line_items = claim["line_items"]
    total_amount = int(claim["total_amount"])
    item_sum = sum(int(item["amount"]) for item in line_items)
    if item_sum != total_amount:
        problems.append(f"line_items sum ({item_sum}) does not match total_amount ({total_amount})")

    patient = claim["patient"]
    patient_text = str(summary["patient"])
    if str(patient["name"]) not in patient_text:
        problems.append("summary.patient does not contain patient name")
    if str(patient["age"]) not in patient_text:
        problems.append("summary.patient does not contain patient age")
    if str(patient["gender"]) not in patient_text:
        problems.append("summary.patient does not contain patient gender")

    dates_text = str(summary["dates"])
    admission_str = format_long_date(str(claim["admission_date"]))
    discharge_str = format_long_date(str(claim["discharge_date"]))
    if admission_str not in dates_text:
        problems.append(f"summary.dates missing admission date ({admission_str})")
    if discharge_str not in dates_text:
        problems.append(f"summary.dates missing discharge date ({discharge_str})")

    expected_amount = format_inr(total_amount)
    if expected_amount not in str(summary["amounts"]):
        problems.append(f"summary.amounts missing formatted total ({expected_amount})")

    exclusions_text = str(summary["exclusions"])
    exclusions = list(claim["exclusions"])
    if not exclusions:
        if "no exclusions" not in exclusions_text.lower():
            problems.append("summary.exclusions should note no exclusions when list is empty")
    else:
        for exclusion in exclusions:
            if str(exclusion) not in exclusions_text:
                problems.append(f"summary.exclusions missing exclusion: {exclusion}")

    return problems


def choose_next(
    type_stats: dict[str, dict[str, Any]],
    seed: int,
) -> tuple[ErrorType, int]:
    """Deterministically select the next targeted (error_type, difficulty) pair."""
    rng = random.Random(seed)
    candidates: list[ErrorType] = list(ALL_ERROR_TYPES)
    rng.shuffle(candidates)

    def weakness_score(error_type: ErrorType) -> tuple[int, int]:
        stats = type_stats.get(error_type, {})
        missed = int(stats.get("missed", 0))
        wrong_reason = int(stats.get("wrong_reason", 0))
        caught = int(stats.get("caught", 0))
        return (missed * 2 + wrong_reason - caught, -candidates.index(error_type))

    chosen = max(candidates, key=weakness_score)
    chosen_stats = type_stats.get(chosen, {})
    base_difficulty = int(chosen_stats.get("difficulty", 2))
    last_outcome = chosen_stats.get("last_outcome")
    if last_outcome == "caught":
        difficulty = min(3, base_difficulty + 1)
    elif last_outcome == "missed":
        difficulty = max(1, base_difficulty - 1)
    else:
        difficulty = max(1, min(3, base_difficulty))
    return chosen, difficulty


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


def best_pair(reviewers: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Select the complementary pair of finished Round 1 reviewers.

    Tie-break order:
    1. Most distinct error types covered.
    2. Lowest combined false-alarm rate.
    3. Smallest reviewer_id values alphabetically (a < b).
    """
    if len(reviewers) < 2:
        return None

    ordered = sorted(reviewers, key=lambda r: str(r["reviewer_id"]))
    best_key: tuple[int, float, str, str] | None = None
    best_pair_data: tuple[dict[str, Any], dict[str, Any], set[ErrorType]] | None = None

    for idx in range(len(ordered)):
        for jdx in range(idx + 1, len(ordered)):
            rev_a = ordered[idx]
            rev_b = ordered[jdx]
            id_a = str(rev_a["reviewer_id"])
            id_b = str(rev_b["reviewer_id"])
            caught_a = cast(set[ErrorType], set(rev_a.get("caught_types", ())))
            caught_b = cast(set[ErrorType], set(rev_b.get("caught_types", ())))
            union = caught_a | caught_b

            fa_total = int(rev_a.get("false_alarms", 0)) + int(rev_b.get("false_alarms", 0))
            gen_total = int(rev_a.get("genuine_total", 0)) + int(rev_b.get("genuine_total", 0))
            combined_far = fa_total / gen_total if gen_total > 0 else 0.0

            candidate_key = (-len(union), combined_far, id_a, id_b)
            if best_key is None or candidate_key < best_key:
                best_key = candidate_key
                best_pair_data = (rev_a, rev_b, union)

    assert best_pair_data is not None
    rev_a, rev_b, union = best_pair_data
    caught_a = cast(set[ErrorType], set(rev_a.get("caught_types", ())))
    caught_b = cast(set[ErrorType], set(rev_b.get("caught_types", ())))
    total = len(ALL_ERROR_TYPES)
    count = len(union)

    by_type = []
    for error_type in ALL_ERROR_TYPES:
        covered_by: list[str] = []
        if error_type in caught_a:
            covered_by.append("a")
        if error_type in caught_b:
            covered_by.append("b")
        by_type.append({"error_type": error_type, "covered_by": covered_by})

    return {
        "a": str(rev_a["reviewer_id"]),
        "b": str(rev_b["reviewer_id"]),
        "coverage": {
            "count": count,
            "total": total,
            "value": round(count / total, 4) if total > 0 else None,
        },
        "by_type": by_type,
    }
