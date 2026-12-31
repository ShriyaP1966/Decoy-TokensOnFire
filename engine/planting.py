"""Deterministic synthetic claim error planting."""

from __future__ import annotations

import copy
import random
import re
from datetime import date, timedelta
from typing import Any

ERROR_TO_FIELD = {
    "swapped_digits": "amounts",
    "wrong_date": "dates",
    "missing_exclusion": "exclusions",
    "wrong_patient_detail": "patient",
}


def _make_summary(claim: dict[str, Any]) -> dict[str, str]:
    patient = claim["patient"]

    return {
        "patient": (f"{patient['name']}, age {patient['age']}, {patient['gender']}"),
        "dates": (f"Admission: {claim['admission_date']}; Discharge: {claim['discharge_date']}"),
        "amounts": "; ".join(
            f"{item['label']}: Rs. {item['amount']:,}" for item in claim["line_items"]
        )
        + f"; Total: Rs. {claim['total_amount']:,}",
        "exclusions": (
            "; ".join(claim["exclusions"]) if claim["exclusions"] else "No exclusions listed"
        ),
        "recommendation": (
            f"Review claim {claim['claim_ref']} against the policy before approval."
        ),
    }


def _validate_claim(claim: dict[str, Any]) -> None:
    required = {
        "claim_ref",
        "hospital",
        "patient",
        "admission_date",
        "discharge_date",
        "diagnosis",
        "line_items",
        "total_amount",
        "exclusions",
    }

    missing = required - claim.keys()
    if missing:
        raise ValueError(f"Claim is missing fields: {sorted(missing)}")

    patient = claim["patient"]
    if not isinstance(patient, dict):
        raise ValueError("patient must be an object")

    if not {"name", "age", "gender"} <= patient.keys():
        raise ValueError("patient is missing required fields")

    if not isinstance(patient["name"], str) or not patient["name"].strip():
        raise ValueError("patient.name must be a non-empty string")

    if (
        isinstance(patient["age"], bool)
        or not isinstance(patient["age"], int)
        or not 0 <= patient["age"] <= 120
    ):
        raise ValueError("patient.age must be an integer from 0 to 120")

    if not isinstance(patient["gender"], str):
        raise ValueError("patient.gender must be a string")

    try:
        admission = date.fromisoformat(claim["admission_date"])
        discharge = date.fromisoformat(claim["discharge_date"])
    except (TypeError, ValueError) as exc:
        raise ValueError("Claim dates must use YYYY-MM-DD") from exc

    if discharge < admission:
        raise ValueError("Discharge date precedes admission date")

    if not isinstance(claim["line_items"], list) or not claim["line_items"]:
        raise ValueError("line_items must be a non-empty list")

    for item in claim["line_items"]:
        if not isinstance(item, dict):
            raise ValueError("Each line item must be an object")
        if not isinstance(item.get("label"), str) or not item["label"].strip():
            raise ValueError("Each line item needs a label")
        amount = item.get("amount")
        if isinstance(amount, bool) or not isinstance(amount, int) or amount < 0:
            raise ValueError("Line item amounts must be non-negative integers")

    total = claim["total_amount"]
    if isinstance(total, bool) or not isinstance(total, int) or total < 0:
        raise ValueError("total_amount must be a non-negative integer")

    if not isinstance(claim["exclusions"], list):
        raise ValueError("exclusions must be a list")

    if not all(isinstance(x, str) and x.strip() for x in claim["exclusions"]):
        raise ValueError("Every exclusion must be a non-empty string")

    if "genuine_summary" in claim:
        genuine = claim["genuine_summary"]
        expected = {
            "patient",
            "dates",
            "amounts",
            "exclusions",
            "recommendation",
        }

        if not isinstance(genuine, dict) or set(genuine) != expected:
            raise ValueError("genuine_summary must contain exactly five sections")

        if not all(isinstance(x, str) and x.strip() for x in genuine.values()):
            raise ValueError("Every genuine summary section must be non-empty text")


def _swap_digits(value: int, rng: random.Random) -> int:
    digits = list(str(value))

    candidates = [
        i
        for i in range(len(digits) - 1)
        if digits[i] != digits[i + 1] and not (i == 0 and digits[i + 1] == "0")
    ]

    if not candidates:
        raise ValueError(f"Cannot safely swap digits in amount {value}")

    index = rng.choice(candidates)
    digits[index], digits[index + 1] = digits[index + 1], digits[index]

    result = int("".join(digits))

    if result == value or len(str(result)) != len(str(value)):
        raise ValueError("Digit swap did not preserve amount format")

    return result


def _replace_amount(text: str, old: int, new: int) -> str:
    patterns = list(
        dict.fromkeys(
            [
                f"{old:,}",
                str(old),
            ]
        )
    )

    for pattern in patterns:
        match = re.search(rf"(?<!\d){re.escape(pattern)}(?!\d)", text)
        if match:
            replacement = f"{new:,}" if "," in pattern else str(new)
            return text[: match.start()] + replacement + text[match.end() :]

    raise ValueError(f"Could not find amount {old} in genuine summary")


def _remove_exclusion(text: str, exclusion: str) -> str:
    pattern = re.compile(re.escape(exclusion), re.IGNORECASE)
    match = pattern.search(text)

    if not match:
        raise ValueError(f"Could not identify exclusion in genuine summary: {exclusion}")

    result = text[: match.start()] + text[match.end() :]
    result = re.sub(r"\s*[,;]\s*[,;]?\s*", "; ", result)
    result = re.sub(r"\s{2,}", " ", result).strip(" ;,")

    return result or "No exclusions listed"


def plant(
    claim: dict[str, Any],
    error_type: str,
    difficulty: int,
    seed: int,
) -> tuple[dict[str, str], dict[str, Any]]:

    if error_type not in ERROR_TO_FIELD:
        raise ValueError(f"Unsupported error_type: {error_type}")

    if isinstance(difficulty, bool) or difficulty not in (1, 2, 3):
        raise ValueError("difficulty must be 1, 2, or 3")

    if isinstance(seed, bool) or not isinstance(seed, int):
        raise ValueError("seed must be an integer")

    _validate_claim(claim)

    rng = random.Random(seed)

    # Copy Qwen's genuine summary. Never mutate the input claim.
    summary = copy.deepcopy(
        claim["genuine_summary"] if "genuine_summary" in claim else _make_summary(claim)
    )
    field = ERROR_TO_FIELD[error_type]
    true_value = summary[field]
    shown_value = true_value

    if error_type == "swapped_digits":
        amounts = [item["amount"] for item in claim["line_items"]]
        ordered = sorted(amounts)

        target = {
            1: max(amounts),
            2: ordered[len(ordered) // 2],
            3: min(amounts),
        }[difficulty]

        changed = _swap_digits(target, rng)
        shown_value = _replace_amount(true_value, target, changed)

    elif error_type == "wrong_date":
        admission = date.fromisoformat(claim["admission_date"])
        discharge = date.fromisoformat(claim["discharge_date"])

        available = [
            admission + timedelta(days=i) for i in range(1, (discharge - admission).days + 1)
        ]

        if not available:
            raise ValueError("Cannot plant wrong_date in a one-day stay")

        if difficulty == 1:
            candidates = [d for d in available if (d - admission).days > 1]
            if not candidates:
                candidates = available
        elif difficulty == 2:
            candidates = available
        else:
            candidates = [d for d in available if (d - admission).days == 1]
            if not candidates:
                candidates = available

        wrong_date = rng.choice(candidates).isoformat()

        if claim["admission_date"] not in true_value:
            raise ValueError("Admission date not found in genuine summary")

        shown_value = true_value.replace(claim["admission_date"], wrong_date, 1)

    elif error_type == "missing_exclusion":
        exclusions = claim["exclusions"]

        if not exclusions:
            raise ValueError("No exclusions available to remove")

        index = {
            1: 0,
            2: len(exclusions) // 2,
            3: len(exclusions) - 1,
        }[difficulty]

        shown_value = _remove_exclusion(true_value, exclusions[index])

    elif error_type == "wrong_patient_detail":
        age = claim["patient"]["age"]
        delta = {1: 10, 2: 3, 3: 1}[difficulty]

        wrong_age = age + delta if age + delta <= 120 else age - delta

        pattern = re.compile(rf"(?<!\d){age}(?!\d)")
        match = pattern.search(true_value)

        if not match:
            raise ValueError("Patient age not found in genuine summary")

        shown_value = true_value[: match.start()] + str(wrong_age) + true_value[match.end() :]

    if shown_value == true_value:
        raise ValueError("Planting produced no change")

    summary[field] = shown_value

    planted = {
        "field": field,
        "error_type": error_type,
        "difficulty": difficulty,
        "true_value": true_value,
        "shown_value": shown_value,
    }

    return summary, planted
