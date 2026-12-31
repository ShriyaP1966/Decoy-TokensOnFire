
"""Generate synthetic insurance claims and Ollama summaries."""

from __future__ import annotations

import argparse
import json
import random
import re
import sys
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OUTPUT_DIR = ROOT / "src" / "engine" / "data"

OLLAMA_URL = "http://localhost:11434/api/chat"
DEFAULT_MODEL = "qwen3:8b"

NAMES = [
    ("Aarav Mehta", "Male"),
    ("Ananya Sharma", "Female"),
    ("Rohan Patel", "Male"),
    ("Isha Nair", "Female"),
    ("Kabir Shah", "Male"),
    ("Diya Kulkarni", "Female"),
    ("Arjun Rao", "Male"),
    ("Meera Joshi", "Female"),
    ("Vivaan Das", "Male"),
    ("Sara Khan", "Female"),
    ("Aditya Iyer", "Male"),
    ("Kavya Reddy", "Female"),
    ("Reyansh Gupta", "Male"),
    ("Aditi Verma", "Female"),
    ("Ibrahim Sheikh", "Male"),
]

HOSPITALS = [
    "Sunrise Multispeciality Hospital",
    "Lotus Care Hospital",
    "Western Valley Medical Centre",
    "Sahyadri General Hospital",
    "Greenfield Health Institute",
    "Cityline Medical Centre",
    "Riverbend Hospital",
    "Unity Multispeciality Hospital",
]

CASES: list[dict[str, Any]] = [
    {
        "diagnosis": "Appendicitis",
        "items": ["Room charges", "Surgery", "Medicines"],
        "base": [12000, 45000, 3500],
        "exclusions": [
            "Cosmetic treatment",
            "Non-prescribed supplements",
            "Experimental treatment",
        ],
    },
    {
        "diagnosis": "Knee injury",
        "items": ["Room charges", "X-ray and consultation", "Medicines"],
        "base": [9000, 6500, 2500],
        "exclusions": [
            "Physiotherapy after discharge",
            "Cosmetic treatment",
        ],
    },
    {
        "diagnosis": "Dengue fever",
        "items": ["Room charges", "Laboratory tests", "Medicines"],
        "base": [8000, 5500, 4000],
        "exclusions": [
            "Non-prescribed supplements",
            "Experimental treatment",
        ],
    },
    {
        "diagnosis": "Gallbladder stones",
        "items": ["Room charges", "Surgical procedure", "Medicines"],
        "base": [14000, 52000, 4500],
        "exclusions": [
            "Cosmetic treatment",
            "Non-medical expenses",
        ],
    },
    {
        "diagnosis": "Pneumonia",
        "items": ["Room charges", "Diagnostic tests", "Medicines"],
        "base": [11000, 7500, 5000],
        "exclusions": [
            "Non-prescribed supplements",
            "Experimental treatment",
        ],
    },
]


def create_claims(count: int, seed: int) -> list[dict[str, Any]]:
    """Create deterministic fictional claims with consistent totals."""

    rng = random.Random(seed)
    claims: list[dict[str, Any]] = []

    for index in range(count):
        name, gender = rng.choice(NAMES)
        case = CASES[index % len(CASES)]

        items = case["items"]
        base_amounts = case["base"]

        if not isinstance(items, list) or not isinstance(base_amounts, list):
            raise ValueError("Invalid case line-item configuration")

        age = rng.randint(18, 75)
        admission = date(2025, 1, 1) + timedelta(
            days=rng.randint(0, 650)
        )
        stay = rng.randint(2, 7)
        discharge = admission + timedelta(days=stay)

        line_items: list[dict[str, Any]] = []

        for label, base_amount in zip(
            items, base_amounts, strict=True
        ):
            if not isinstance(label, str) or not isinstance(base_amount, int):
                raise ValueError("Invalid case line-item values")

            amount = base_amount + rng.randint(-1000, 3000)
            amount = max(100, amount)

            line_items.append({
                "label": label,
                "amount": amount,
            })

        total = sum(item["amount"] for item in line_items)

        claims.append({
            "claim_ref": f"DEC-{1001 + index}",
            "hospital": rng.choice(HOSPITALS),
            "patient": {
                "name": name,
                "age": age,
                "gender": gender,
            },
            "admission_date": admission.isoformat(),
            "discharge_date": discharge.isoformat(),
            "diagnosis": case["diagnosis"],
            "line_items": line_items,
            "total_amount": total,
            "exclusions": list(case["exclusions"]),
        })

    return claims


def normalise(value: str) -> str:
    """Normalise text for factual comparison."""

    return re.sub(r"[^a-z0-9]", "", value.lower())


def contains_amount(text: str, amount: int) -> bool:
    """Check an amount as a whole numeric value."""

    pattern = rf"(?<!\d){amount:,}(?!\d)|(?<!\d){amount}(?!\d)"
    return re.search(pattern, text) is not None


def validate_summary(
    claim: dict[str, Any],
    summary: Any,
) -> list[str]:
    """Reject summaries that omit or alter required claim facts."""

    required = {
        "patient",
        "dates",
        "amounts",
        "exclusions",
        "recommendation",
    }

    if not isinstance(summary, dict):
        return ["Summary is not a JSON object"]

    if set(summary) != required:
        return ["Summary has missing or extra fields"]

    if not all(
        isinstance(value, str) and value.strip()
        for value in summary.values()
    ):
        return ["Every summary field must be a non-empty string"]

    errors: list[str] = []

    patient_text = normalise(summary["patient"])
    patient = claim["patient"]

    for value in (
        patient["name"],
        str(patient["age"]),
        patient["gender"],
    ):
        if normalise(value) not in patient_text:
            errors.append(f"Patient detail missing or changed: {value}")

    dates_text = normalise(summary["dates"])

    for value in (
        claim["admission_date"],
        claim["discharge_date"],
    ):
        if normalise(value) not in dates_text:
            errors.append(f"Date missing or changed: {value}")

    amounts_text = summary["amounts"]

    for item in claim["line_items"]:
        if normalise(item["label"]) not in normalise(amounts_text):
            errors.append(f"Line item label missing: {item['label']}")

        if not contains_amount(amounts_text, item["amount"]):
            errors.append(f"Line item amount missing: {item['amount']}")

    if not contains_amount(amounts_text, claim["total_amount"]):
        errors.append("Total claim amount missing or changed")

    exclusions_text = normalise(summary["exclusions"])

    for exclusion in claim["exclusions"]:
        if normalise(exclusion) not in exclusions_text:
            errors.append(f"Exclusion missing or changed: {exclusion}")

    recommendation = summary["recommendation"].strip()

    if len(recommendation) < 10:
        errors.append("Recommendation is too short")

    return errors


def generate_summary(
    claim: dict[str, Any],
    model: str,
    previous_errors: list[str] | None = None,
) -> dict[str, str]:
    """Ask Ollama to write a structured, source-grounded summary."""

    correction = ""

    if previous_errors:
        correction = (
            "\nYour previous response failed these checks: "
            + "; ".join(previous_errors)
            + "\nCorrect all of them."
        )

    prompt = f"""
Write a concise insurance claim summary using only the supplied bill.

Return a JSON object with exactly these five string keys:
patient, dates, amounts, exclusions, recommendation.

Rules:
- Preserve the patient's exact name, age and gender.
- Preserve both dates exactly in YYYY-MM-DD format.
- Include every line-item label and its exact whole-rupee amount.
- Include the exact total amount.
- Include every exclusion without omitting or changing one.
- Do not invent facts, amounts, dates or medical details.
- Recommendation must only say to review the claim against the policy.
- Do not decide whether the claim should be approved.
- Do not use Markdown or add text outside the JSON object.

Source bill:
{json.dumps(claim, ensure_ascii=False)}

{correction}
"""

    payload = {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": prompt,
            }
        ],
        "stream": False,
        "format": "json",
        "think": False,
        "options": {
            "temperature": 0,
        },
    }

    request = urllib.request.Request(
        OLLAMA_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urllib.request.urlopen(request, timeout=180) as response:
        result = json.loads(response.read().decode("utf-8"))

    if not isinstance(result, dict):
        raise ValueError("Invalid Ollama response")

    message = result.get("message")

    if not isinstance(message, dict):
        raise ValueError("Ollama response has no message object")

    content = message.get("content")

    if not isinstance(content, str):
        raise ValueError("Ollama response has no string content")

    summary = json.loads(content)

    if not isinstance(summary, dict):
        raise ValueError("Ollama returned a non-object summary")

    if not all(
        isinstance(key, str) and isinstance(value, str)
        for key, value in summary.items()
    ):
        raise ValueError("Ollama summary must contain string keys and values")

    return {key: value for key, value in summary.items()}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--count", type=int, default=60)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    args = parser.parse_args()

    if args.count < 1:
        parser.error("--count must be at least 1")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    claims = create_claims(args.count, args.seed)

    accepted: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    print(f"Generating {len(claims)} synthetic claims")
    print(f"Using Ollama model: {args.model}")

    for index, claim in enumerate(claims, start=1):
        print(
            f"[{index}/{len(claims)}] "
            f"Generating {claim['claim_ref']}..."
        )

        errors: list[str] = []
        summary: dict[str, str] | None = None

        for attempt in range(1, 4):
            try:
                summary = generate_summary(
                    claim,
                    args.model,
                    errors,
                )

                errors = validate_summary(claim, summary)

                if not errors:
                    break

                print(
                    f"  Attempt {attempt} rejected: "
                    + "; ".join(errors)
                )

            except (
                urllib.error.URLError,
                TimeoutError,
                KeyError,
                ValueError,
                json.JSONDecodeError,
            ) as exc:
                errors = [f"Generation error: {exc}"]
                print(f"  Attempt {attempt} failed: {exc}")

        if summary is not None and not errors:
            accepted.append({
                "claim_ref": claim["claim_ref"],
                "data_version": "1.0.0",
                "bill": claim,
                "genuine_summary": summary,
            })
            print("  Accepted")
        else:
            rejected.append({
                "claim_ref": claim["claim_ref"],
                "errors": errors,
            })
            print("  Rejected after three attempts")

    claims_path = OUTPUT_DIR / "claims_v1.json"
    report_path = OUTPUT_DIR / "generation_report_v1.json"

    claims_path.write_text(
        json.dumps(accepted, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    report = {
        "dataset_version": "1.0.0",
        "model": args.model,
        "seed": args.seed,
        "requested": len(claims),
        "accepted": len(accepted),
        "rejected": len(rejected),
        "rejections": rejected,
    }

    report_path.write_text(
        json.dumps(report, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    print("\nGeneration finished")
    print(f"Accepted: {len(accepted)}")
    print(f"Rejected: {len(rejected)}")
    print(f"Claims: {claims_path}")
    print(f"Report: {report_path}")

    return 0 if len(accepted) == len(claims) else 1


if __name__ == "__main__":
    sys.exit(main())
