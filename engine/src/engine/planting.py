"""Deterministic synthetic claim error planting."""

from __future__ import annotations

import copy
import re
from datetime import date, timedelta
from typing import Any

ERROR_TO_FIELD = {
    "swapped_digits": "amounts",
    "wrong_date": "dates",
    "missing_exclusion": "exclusions",
    "wrong_patient_detail": "patient",
}

RUPEE = chr(0x20B9)


def _format_inr(value: int) -> str:
    digits = str(value)
    if len(digits) <= 3:
        return digits
    groups: list[str] = []
    remaining = digits[:-3]
    while remaining:
        groups.insert(0, remaining[-2:])
        remaining = remaining[:-2]
    return ",".join(groups + [digits[-3:]])


def _make_summary(claim: dict[str, Any]) -> dict[str, str]:
    patient = claim["patient"]
    amounts = "; ".join(
        f"{item['label']}: {RUPEE}{_format_inr(item['amount'])}"
        for item in claim["line_items"]
    )
    amounts += f"; Total: {RUPEE}{_format_inr(claim['total_amount'])}"

    return {
        "patient": f"{patient['name']}, age {patient['age']}, {patient['gender']}",
        "dates": (
            f"Admission: {claim['admission_date']}; "
            f"Discharge: {claim['discharge_date']}"
        ),
        "amounts": amounts,
        "exclusions": (
            ", ".join(claim["exclusions"])
            if claim["exclusions"]
            else "No exclusions listed"
        ),
        "recommendation": (
            f"Review claim {claim['claim_ref']} against the policy before approval."
        ),
    }


def _validate_claim(claim: dict[str, Any]) -> None:
    required = {
        "claim_ref", "hospital", "patient", "admission_date",
        "discharge_date", "diagnosis", "line_items",
        "total_amount", "exclusions",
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
        raise ValueError("patient.name must be non-empty")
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
        raise ValueError("Every exclusion must be non-empty text")

    if "genuine_summary" in claim:
        genuine = claim["genuine_summary"]
        expected = {
            "patient", "dates", "amounts", "exclusions", "recommendation",
        }
        if not isinstance(genuine, dict) or set(genuine) != expected:
            raise ValueError("genuine_summary must contain exactly five sections")
        if not all(isinstance(x, str) and x.strip() for x in genuine.values()):
            raise ValueError("Every genuine summary section must be non-empty text")


def _change_total(value: int, difficulty: int) -> int:
    digits = list(str(value))
    length = len(digits)

    preferred = {
        1: 0,
        2: max(0, (length - 2) // 2),
        3: max(0, length - 2),
    }[difficulty]

    candidates = [
        i for i in range(length - 1)
        if digits[i] != digits[i + 1]
        and not (i == 0 and digits[i + 1] == "0")
    ]

    if candidates:
        index = min(candidates, key=lambda i: (abs(i - preferred), i))
        digits[index], digits[index + 1] = digits[index + 1], digits[index]
    else:
        index = min(preferred, length - 1)
        original = int(digits[index])
        replacement = original + 1 if original < 9 else original - 1
        digits[index] = str(replacement)

    changed = int("".join(digits))
    if changed == value or len(str(changed)) != length:
        raise ValueError("Safe total change could not be generated")
    return changed


def _replace_total(text: str, old: int, new: int) -> str:
    formatted = _format_inr(old)
    pattern = re.compile(
        rf"(?<!\d){re.escape(formatted)}(?!\d)"
    )
    matches = list(pattern.finditer(text))

    if len(matches) != 1:
        plain_pattern = re.compile(rf"(?<!\d){old}(?!\d)")
        matches = list(plain_pattern.finditer(text))
        if len(matches) != 1:
            raise ValueError("Could not uniquely identify total in summary")
        replacement = str(new)
    else:
        replacement = _format_inr(new)

    match = matches[0]
    return text[:match.start()] + replacement + text[match.end():]


def _remove_exclusion(text: str, exclusion: str) -> str:
    start = text.find(exclusion)

    if start == -1:
        raise ValueError("Exclusion not found in summary")

    end = start + len(exclusion)

    # Prefer removing the separator after the exclusion.
    if end < len(text) and text[end] in ",;":
        end += 1
        while end < len(text) and text[end].isspace():
            end += 1
        result = text[:start] + text[end:]
    else:
        # Otherwise remove the separator before it.
        separator_start = start
        while separator_start > 0 and text[separator_start - 1].isspace():
            separator_start -= 1

        if separator_start > 0 and text[separator_start - 1] in ",;":
            separator_start -= 1

        result = text[:separator_start] + text[end:]

    cleaned = result.strip()

    if not cleaned:
        return "No exclusions listed"

    return cleaned

def plant(
    claim: dict[str, Any],
    error_type: str,
    difficulty: int,
    seed: int,
) -> tuple[dict[str, str], dict[str, Any]]:
    """Plant exactly one deterministic error in a genuine summary."""

    if error_type not in ERROR_TO_FIELD:
        raise ValueError(f"Unsupported error_type: {error_type}")
    if isinstance(difficulty, bool) or difficulty not in (1, 2, 3):
        raise ValueError("difficulty must be 1, 2, or 3")
    if isinstance(seed, bool) or not isinstance(seed, int):
        raise ValueError("seed must be an integer")

    _validate_claim(claim)

    summary = copy.deepcopy(
        claim["genuine_summary"]
        if "genuine_summary" in claim
        else _make_summary(claim)
    )
    field = ERROR_TO_FIELD[error_type]
    shown_value: str
    true_value: str

    if error_type == "swapped_digits":
        old_total = claim["total_amount"]
        new_total = _change_total(old_total, difficulty)
        true_value = RUPEE + _format_inr(old_total)
        shown_value = RUPEE + _format_inr(new_total)
        summary[field] = _replace_total(
            summary[field], old_total, new_total
        )

    elif error_type == "wrong_date":
        admission = date.fromisoformat(claim["admission_date"])
        discharge = date.fromisoformat(claim["discharge_date"])
        available = [
            admission + timedelta(days=i)
            for i in range(1, (discharge - admission).days + 1)
        ]
        if not available:
            raise ValueError("No alternative date available")

        if difficulty == 1:
            wrong_date = available[-1]
        elif difficulty == 2:
            wrong_date = available[len(available) // 2]
        else:
            wrong_date = available[0]

        true_value = claim["admission_date"]
        shown_value = wrong_date.isoformat()

        if true_value not in summary[field]:
            raise ValueError("Admission date not found in summary")
        summary[field] = summary[field].replace(
            true_value, shown_value, 1
        )

    elif error_type == "missing_exclusion":
        exclusions = claim["exclusions"]
        if not exclusions:
            raise ValueError("No exclusions available")

        index = {
            1: 0,
            2: len(exclusions) // 2,
            3: len(exclusions) - 1,
        }[difficulty]

        true_value = exclusions[index]
        summary[field] = _remove_exclusion(
            summary[field], true_value
        )
        shown_value = summary[field]

    else:
        age = claim["patient"]["age"]
        delta = {1: 10, 2: 3, 3: 1}[difficulty]
        wrong_age = age + delta if age + delta <= 120 else age - delta

        true_value = str(age)
        shown_value = str(wrong_age)

        pattern = re.compile(rf"(?<!\d){age}(?!\d)")
        match = pattern.search(summary[field])
        if match is None:
            raise ValueError("Patient age not found in summary")

        summary[field] = (
            summary[field][:match.start()]
            + shown_value
            + summary[field][match.end():]
        )

    planted = {
        "field": field,
        "error_type": error_type,
        "difficulty": difficulty,
        "true_value": true_value,
        "shown_value": shown_value,
    }
    return summary, planted



