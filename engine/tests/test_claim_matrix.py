import json
import re
from copy import deepcopy
from pathlib import Path
from typing import Any

from engine.checking import check
from engine.planting import plant

ERROR_FIELDS = {
    "swapped_digits": "amounts",
    "wrong_date": "dates",
    "missing_exclusion": "exclusions",
    "wrong_patient_detail": "patient",
}


def test_all_claims_all_error_types_and_difficulties() -> None:
    data_path = (
        Path(__file__).parents[1]
        / "src"
        / "engine"
        / "data"
        / "claims.json"
    )

    records: list[dict[str, Any]] = json.loads(
        data_path.read_text(encoding="utf-8")
    )

    assert len(records) == 60

    tested = 0

    for record in records:
        claim = deepcopy(record["bill"])
        genuine = record["genuine_summary"]
        claim["genuine_summary"] = genuine

        for error_type, expected_field in ERROR_FIELDS.items():
            for difficulty in (1, 2, 3):
                summary, metadata = plant(
                    claim,
                    error_type,
                    difficulty,
                    seed=42 + tested,
                )

                changed_sections = [
                    section
                    for section in genuine
                    if summary[section] != genuine[section]
                ]

                assert changed_sections == [expected_field], (
                    record["claim_ref"],
                    error_type,
                    difficulty,
                    changed_sections,
                )

                assert check(claim, summary) == [expected_field]

                for section, value in summary.items():
                    assert not value.startswith(","), (
                        record["claim_ref"], section, value
                    )
                    assert not value.endswith(","), (
                        record["claim_ref"], section, value
                    )
                    assert not re.search(r",\s*,", value), (
                        record["claim_ref"], section, value
                    )

                assert metadata["error_type"] == error_type
                assert metadata["difficulty"] == difficulty

                tested += 1

    assert tested == 720
