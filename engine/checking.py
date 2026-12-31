"""Validate summary facts against the original insurance claim."""

from __future__ import annotations

import re
from typing import Any

from engine.planting import _validate_claim

SECTIONS = (
    "patient",
    "dates",
    "amounts",
    "exclusions",
    "recommendation",
)


def _normalise(value: str) -> str:
    return re.sub(r"\s+", " ", value.casefold()).strip()


def _contains_fact(text: str, fact: str) -> bool:
    """Check a fact without depending on surrounding sentence wording."""
    normal_text = _normalise(text)
    normal_fact = _normalise(fact)

    if not normal_fact:
        return True

    pattern = rf"(?<!\w){re.escape(normal_fact)}(?!\w)"
    return re.search(pattern, normal_text) is not None


def _contains_number(text: str, number: int) -> bool:
    numbers = re.findall(r"(?<!\d)\d[\d,]*(?!\d)", text)
    return any(int(candidate.replace(",", "")) == number for candidate in numbers)


def _patient_is_correct(claim: dict[str, Any], text: str) -> bool:
    patient = claim["patient"]

    return (
        _contains_fact(text, patient["name"])
        and _contains_number(text, patient["age"])
        and _contains_fact(text, patient["gender"])
    )


def _dates_are_correct(claim: dict[str, Any], text: str) -> bool:
    return _contains_fact(text, claim["admission_date"]) and _contains_fact(
        text, claim["discharge_date"]
    )


def _amounts_are_correct(claim: dict[str, Any], text: str) -> bool:
    for item in claim["line_items"]:
        if not _contains_fact(text, item["label"]):
            return False
        if not _contains_number(text, item["amount"]):
            return False

    return _contains_number(text, claim["total_amount"])


def _exclusions_are_correct(claim: dict[str, Any], text: str) -> bool:
    exclusions = claim["exclusions"]

    if not exclusions:
        return bool(re.search(r"\bno exclusions\b", text, re.IGNORECASE))

    return all(_contains_fact(text, item) for item in exclusions)


def check(
    claim: dict[str, Any],
    summary: dict[str, str],
) -> list[str]:
    """Return summary sections containing missing or incorrect facts."""

    _validate_claim(claim)

    if not isinstance(summary, dict):
        raise ValueError("summary must be an object")

    if set(summary) != set(SECTIONS):
        missing = set(SECTIONS) - set(summary)
        extra = set(summary) - set(SECTIONS)
        raise ValueError(
            f"Invalid summary fields. Missing={sorted(missing)}, extra={sorted(extra)}"
        )

    if not all(isinstance(value, str) for value in summary.values()):
        raise ValueError("Every summary field must be a string")

    incorrect = []

    if not _patient_is_correct(claim, summary["patient"]):
        incorrect.append("patient")

    if not _dates_are_correct(claim, summary["dates"]):
        incorrect.append("dates")

    if not _amounts_are_correct(claim, summary["amounts"]):
        incorrect.append("amounts")

    if not _exclusions_are_correct(claim, summary["exclusions"]):
        incorrect.append("exclusions")
    recommendation = _normalise(summary["recommendation"])

    has_review_action = bool(
        re.search(
            r"\b(review|assess|evaluate|verify|check)\b",
            recommendation,
        )
    )

    has_policy_context = bool(
        re.search(
            r"\b(policy|coverage|claim)\b",
            recommendation,
        )
    )

    if not has_review_action or not has_policy_context:
        incorrect.append("recommendation")

    return incorrect
    return incorrect
