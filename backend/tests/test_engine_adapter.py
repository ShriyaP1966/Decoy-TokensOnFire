"""Tests for real decoy-engine wiring, explain(), and idempotent claim seeding."""

import copy

import pytest

from app.config import Settings
from app.db import Base, create_db_engine, create_session_factory
from app.engine_adapter import (
    ALL_ERROR_TYPES,
    MODEL_VERSION,
    best_pair,
    check,
    choose_next,
    explain,
    plant,
)
from app.schemas import Planted, Summary
from scripts.seed_claims import ENGINE_CLAIMS_PATH, import_claims, load_claims_file


def test_engine_claims_fixture_passes_check_and_seeds_idempotently() -> None:
    rows = load_claims_file(ENGINE_CLAIMS_PATH)
    assert len(rows) == 60

    for row in rows:
        problems = check(row["bill"], row["genuine_summary"])
        assert problems == [], f"{row['claim_ref']} failed real check(): {problems}"

    engine = create_db_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    try:
        session_factory = create_session_factory(engine)
        with session_factory() as db:
            inserted_first, skipped_first = import_claims(db, rows)
            assert (inserted_first, skipped_first) == (60, 0)

            inserted_second, skipped_second = import_claims(db, rows)
            assert (inserted_second, skipped_second) == (0, 60)
    finally:
        engine.dispose()


def test_real_check_detects_mismatched_summary() -> None:
    row = load_claims_file(ENGINE_CLAIMS_PATH)[0]
    bad_summary = dict(row["genuine_summary"])
    bad_summary["amounts"] = "Total: ₹99,999"

    problems = check(row["bill"], bad_summary)
    assert problems == ["amounts"]


def test_real_plant_never_mutates_input_and_covers_all_error_types() -> None:
    row = load_claims_file(ENGINE_CLAIMS_PATH)[0]
    claim_input = {**row["bill"], "genuine_summary": row["genuine_summary"]}
    snapshot = copy.deepcopy(claim_input)

    for error_type in ALL_ERROR_TYPES:
        for difficulty in (1, 2, 3):
            shown_summary, planted = plant(claim_input, error_type, difficulty, seed=42)
            assert claim_input == snapshot
            Summary.model_validate(shown_summary)
            parsed = Planted.model_validate(planted)
            assert parsed.error_type == error_type
            assert parsed.difficulty == difficulty
            assert parsed.shown_value != parsed.true_value
            assert shown_summary[parsed.field] != row["genuine_summary"][parsed.field]


def test_real_choose_next_and_best_pair_plus_real_explain() -> None:
    type_stats = {
        "swapped_digits": {
            "caught": 1,
            "missed": 0,
            "wrong_reason": 0,
            "difficulty": 2,
            "last_outcome": "caught",
        },
        "wrong_date": {
            "caught": 0,
            "missed": 1,
            "wrong_reason": 0,
            "difficulty": 2,
            "last_outcome": "missed",
        },
        "missing_exclusion": {
            "caught": 1,
            "missed": 0,
            "wrong_reason": 0,
            "difficulty": 2,
            "last_outcome": "caught",
        },
        "wrong_patient_detail": {
            "caught": 1,
            "missed": 0,
            "wrong_reason": 0,
            "difficulty": 2,
            "last_outcome": "caught",
        },
    }
    chosen_type, chosen_diff = choose_next(type_stats, seed=7)
    assert chosen_type in ALL_ERROR_TYPES
    assert chosen_diff in (1, 2, 3)

    probability, reasons, version = explain(
        {
            "bill_opened": 0,
            "target_section_opened": 0,
            "time_ratio": 0.5,
            "position": 1,
            "approvals_streak": 0,
            "error_type": "missing_exclusion",
            "difficulty": 2,
        }
    )
    assert version == MODEL_VERSION == "sim-1.0"
    assert 0.0 <= probability <= 1.0
    assert 1 <= len(reasons) <= 3
    for reason in reasons:
        assert isinstance(reason["feature"], str) and reason["feature"]
        assert isinstance(reason["label"], str) and reason["label"]
        assert isinstance(reason["contribution"], (int, float))

    with pytest.raises(ValueError, match="Forbidden model features"):
        explain(
            {
                "bill_opened": 0,
                "target_section_opened": 0,
                "time_ratio": 0.5,
                "position": 1,
                "approvals_streak": 0,
                "error_type": "missing_exclusion",
                "difficulty": 2,
                "decision": "approve",
            }
        )

    assert best_pair([]) is None
    assert (
        best_pair(
            [
                {
                    "reviewer_id": "r1",
                    "caught_types": ["swapped_digits"],
                    "false_alarms": 0,
                    "genuine_total": 6,
                }
            ]
        )
        is None
    )

    pair = best_pair(
        [
            {
                "reviewer_id": "r2",
                "caught_types": ["swapped_digits", "wrong_date"],
                "false_alarms": 1,
                "genuine_total": 6,
            },
            {
                "reviewer_id": "r1",
                "caught_types": ["missing_exclusion", "wrong_patient_detail"],
                "false_alarms": 0,
                "genuine_total": 6,
            },
            {
                "reviewer_id": "r3",
                "caught_types": ["swapped_digits"],
                "false_alarms": 0,
                "genuine_total": 6,
            },
        ]
    )
    assert pair is not None
    assert pair["a"] == "r1"
    assert pair["b"] == "r2"
    assert pair["coverage"] == {"count": 4, "total": 4, "value": 1.0}
    assert len(pair["by_type"]) == 4

    # Ensure Settings accepts test values without touching production config.
    _ = Settings(
        DATABASE_URL="sqlite:///:memory:",
        CORS_ORIGINS=["http://test.local"],
        ADMIN_KEY="test-admin-key",
        TOKEN_HASH_SECRET="test-secret",
        APP_ENV="development",
    )
