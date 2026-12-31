"""Tests for challenge, sessions, next, events, decisions, auth, and leak prevention."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import Settings
from app.engine_adapter import ALL_ERROR_TYPES
from app.main import create_app
from app.models import Decision, Event, SessionItem, SessionRecord
from app.schemas import (
    Challenge,
    ChallengeAnswer,
    DecisionRecorded,
    EventsAccepted,
    NextItem,
)
from app.schemas import Session as SessionSchema
from scripts.seed_claims import ENGINE_CLAIMS_PATH, import_claims, load_claims_file

BACKEND_ROOT = Path(__file__).resolve().parents[1]
FORBIDDEN_ACTIVE_KEYS = {"planted", "error_type", "difficulty", "true_value", "shown_value"}


def _assert_no_planted_leak(payload: object) -> None:
    """Recursively fail if any active-round JSON contains planted-error keys or types."""
    if isinstance(payload, dict):
        for key, value in payload.items():
            assert key not in FORBIDDEN_ACTIVE_KEYS, f"Leaked forbidden key: {key}"
            assert key not in ALL_ERROR_TYPES, f"Leaked error_type as key: {key}"
            _assert_no_planted_leak(value)
    elif isinstance(payload, list):
        for entry in payload:
            _assert_no_planted_leak(entry)
    elif isinstance(payload, str):
        assert payload not in ALL_ERROR_TYPES, f"Leaked error_type value: {payload}"


@pytest.fixture
def seeded_app_and_client(tmp_path: Path) -> Iterator[tuple[TestClient, object]]:
    db_file = tmp_path / "core_flow.sqlite3"
    db_url = f"sqlite:///{db_file}"

    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(cfg, "head")

    settings = Settings(
        DATABASE_URL=db_url,
        CORS_ORIGINS=["http://allowed.test"],
        ADMIN_KEY="test-admin-key",
        TOKEN_HASH_SECRET="test-token-hash-secret",
        APP_ENV="development",
    )
    app = create_app(settings)
    rows = load_claims_file(ENGINE_CLAIMS_PATH)
    with app.state.session_factory() as db:
        import_claims(db, rows)

    with TestClient(app) as test_client:
        yield test_client, app.state.session_factory


def test_challenge_is_stateless_repeatable_and_leak_free(
    seeded_app_and_client: tuple[TestClient, object],
) -> None:
    client, _ = seeded_app_and_client

    first = client.get("/api/v1/challenge")
    assert first.status_code == 200
    _assert_no_planted_leak(first.json())
    challenge = Challenge.model_validate(first.json())

    ans_approve = client.post(
        "/api/v1/challenge/answer",
        json={"challenge_id": challenge.challenge_id, "decision": "approve"},
    )
    assert ans_approve.status_code == 200
    parsed_approve = ChallengeAnswer.model_validate(ans_approve.json())
    assert parsed_approve.correct is False
    assert parsed_approve.planted is not None
    assert parsed_approve.planted.error_type == "swapped_digits"

    # Answering again works (repeatable, no lockout).
    ans_flag = client.post(
        "/api/v1/challenge/answer",
        json={"challenge_id": challenge.challenge_id, "decision": "flag"},
    )
    assert ans_flag.status_code == 200
    parsed_flag = ChallengeAnswer.model_validate(ans_flag.json())
    assert parsed_flag.correct is True

    missing = client.post(
        "/api/v1/challenge/answer",
        json={"challenge_id": "ch-DOES-NOT-EXIST", "decision": "flag"},
    )
    assert missing.status_code == 404
    assert missing.json()["code"] == "not_found"


def test_unseeded_db_challenge_and_sessions_fail_cleanly(tmp_path: Path) -> None:
    db_url = f"sqlite:///{tmp_path / 'empty.sqlite3'}"
    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(cfg, "head")

    settings = Settings(
        DATABASE_URL=db_url,
        CORS_ORIGINS=["http://allowed.test"],
        ADMIN_KEY="test-admin-key",
        TOKEN_HASH_SECRET="test-token-hash-secret",
        APP_ENV="development",
    )
    app = create_app(settings)
    with TestClient(app) as empty_client:
        ch = empty_client.get("/api/v1/challenge")
        assert ch.status_code == 404

        sess = empty_client.post("/api/v1/sessions", json={"nickname": "Heron", "team_code": None})
        assert sess.status_code == 409
        assert "detail" not in sess.json()


def test_create_session_validation_and_token_hashing(
    seeded_app_and_client: tuple[TestClient, object],
) -> None:
    client, session_factory = seeded_app_and_client

    # Blank / whitespace-only / oversize nicknames rejected with 422.
    for bad_nickname in ("", "   ", "\t\n", "a" * 21):
        resp = client.post("/api/v1/sessions", json={"nickname": bad_nickname, "team_code": None})
        assert resp.status_code == 422
        assert resp.json()["code"] == "validation_failed"

    # Empty string and invalid team codes rejected with 422.
    for bad_team in ("", "ab", "fire1", "TOO LONG", "FIRE-1"):
        resp = client.post("/api/v1/sessions", json={"nickname": "Heron", "team_code": bad_team})
        assert resp.status_code == 422
        assert resp.json()["code"] == "validation_failed"

    created = client.post("/api/v1/sessions", json={"nickname": "  Heron  ", "team_code": "FIRE1"})
    assert created.status_code == 201
    session = SessionSchema.model_validate(created.json())
    assert session.round == 1
    assert session.total == 10

    with session_factory() as db:  # type: ignore[operator]
        record = db.get(SessionRecord, session.session_id)
        assert record is not None
        assert record.nickname == "Heron"
        assert record.team_code == "FIRE1"
        assert record.reviewer_id
        assert record.token_hash != session.token
        assert session.token not in record.token_hash

        items = list(
            db.scalars(
                select(SessionItem)
                .where(SessionItem.session_id == session.session_id, SessionItem.round == 1)
                .order_by(SessionItem.position.asc())
            ).all()
        )
        assert len(items) == 10
        planted_items = [item for item in items if item.planted is not None]
        genuine_items = [item for item in items if item.planted is None]
        assert len(planted_items) == 4
        assert len(genuine_items) == 6
        assert {str(item.planted["error_type"]) for item in planted_items if item.planted} == set(
            ALL_ERROR_TYPES
        )
        # Verify none_as_null works on genuine items.
        sql_null_count = len(
            list(
                db.scalars(
                    select(SessionItem).where(
                        SessionItem.session_id == session.session_id,
                        SessionItem.planted.is_(None),
                    )
                ).all()
            )
        )
        assert sql_null_count == 6


def test_full_round_walk_leak_free_duplicates_and_retries(
    seeded_app_and_client: tuple[TestClient, object],
) -> None:
    client, session_factory = seeded_app_and_client

    created = client.post("/api/v1/sessions", json={"nickname": "Heron", "team_code": None})
    assert created.status_code == 201
    session = SessionSchema.model_validate(created.json())
    headers = {"X-Session-Token": session.token}

    seen_item_ids: list[str] = []
    for idx in range(10):
        nxt1 = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        assert nxt1.status_code == 200
        _assert_no_planted_leak(nxt1.json())
        parsed_next = NextItem.model_validate(nxt1.json())
        assert parsed_next.round == 1
        assert parsed_next.done is False
        assert parsed_next.item is not None
        assert parsed_next.item.position == idx + 1
        assert parsed_next.item.total == 10

        # Safe to call repeatedly on refresh.
        nxt2 = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        assert nxt2.status_code == 200
        _assert_no_planted_leak(nxt2.json())
        assert nxt2.json() == nxt1.json()

        item_id = parsed_next.item.item_id
        seen_item_ids.append(item_id)

        # Send event batch with exact duplicates (including target=None and non-null target).
        ev_resp = client.post(
            f"/api/v1/sessions/{session.session_id}/events",
            headers=headers,
            json={
                "item_id": item_id,
                "events": [
                    {"type": "item_shown", "t_ms": 0},
                    {"type": "item_shown", "t_ms": 0},
                    {"type": "section_opened", "t_ms": 1200, "target": "amounts"},
                    {"type": "section_opened", "t_ms": 1200, "target": "amounts"},
                ],
            },
        )
        assert ev_resp.status_code == 202
        _assert_no_planted_leak(ev_resp.json())
        assert EventsAccepted.model_validate(ev_resp.json()).accepted == 2

        # Re-sending identical batch silently ignores duplicates.
        dup_resp = client.post(
            f"/api/v1/sessions/{session.session_id}/events",
            headers=headers,
            json={"item_id": item_id, "events": [{"type": "item_shown", "t_ms": 0}]},
        )
        assert dup_resp.status_code == 202
        _assert_no_planted_leak(dup_resp.json())
        assert EventsAccepted.model_validate(dup_resp.json()).accepted == 0

        # Alternate approve and flag decisions.
        if idx % 2 == 0:
            dec_body: dict[str, object] = {
                "item_id": item_id,
                "decision": "approve",
                "duration_ms": 3000 + idx * 100,
            }
        else:
            dec_body = {
                "item_id": item_id,
                "decision": "flag",
                "flagged_field": "amounts",
                "duration_ms": 4000 + idx * 100,
            }

        dec_resp = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json=dec_body,
        )
        assert dec_resp.status_code == 200
        _assert_no_planted_leak(dec_resp.json())
        recorded = DecisionRecorded.model_validate(dec_resp.json())
        assert recorded.recorded is True
        assert recorded.remaining == 9 - idx

        # Identical retry returns 200 with same remaining count.
        retry_resp = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json=dec_body,
        )
        assert retry_resp.status_code == 200
        _assert_no_planted_leak(retry_resp.json())
        assert DecisionRecorded.model_validate(retry_resp.json()).remaining == 9 - idx

        # Conflicting retry returns 409.
        conflict_body = (
            {
                "item_id": item_id,
                "decision": "flag",
                "flagged_field": "dates",
                "duration_ms": 3500,
            }
            if idx % 2 == 0
            else {
                "item_id": item_id,
                "decision": "approve",
                "duration_ms": 4500,
            }
        )
        conflict_resp = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json=conflict_body,
        )
        assert conflict_resp.status_code == 409
        assert conflict_resp.json()["code"] == "invalid_round_state"

    done_resp = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
    assert done_resp.status_code == 200
    _assert_no_planted_leak(done_resp.json())
    assert NextItem.model_validate(done_resp.json()) == NextItem(round=1, done=True, item=None)

    with session_factory() as db:  # type: ignore[operator]
        events_count = len(list(db.scalars(select(Event)).all()))
        decisions_count = len(list(db.scalars(select(Decision)).all()))
        assert events_count == 20
        assert decisions_count == 10


def test_auth_out_of_order_and_discriminated_decision_failures(
    seeded_app_and_client: tuple[TestClient, object],
) -> None:
    client, session_factory = seeded_app_and_client

    s1 = SessionSchema.model_validate(
        client.post("/api/v1/sessions", json={"nickname": "One", "team_code": None}).json()
    )
    s2 = SessionSchema.model_validate(
        client.post("/api/v1/sessions", json={"nickname": "Two", "team_code": None}).json()
    )

    # Missing, wrong, and cross-session tokens all return 401.
    assert client.get(f"/api/v1/sessions/{s1.session_id}/next").status_code == 401
    assert (
        client.get(
            f"/api/v1/sessions/{s1.session_id}/next",
            headers={"X-Session-Token": "wrong-token"},
        ).status_code
        == 401
    )
    assert (
        client.get(
            f"/api/v1/sessions/{s1.session_id}/next",
            headers={"X-Session-Token": s2.token},
        ).status_code
        == 401
    )

    headers = {"X-Session-Token": s1.token}
    current = NextItem.model_validate(
        client.get(f"/api/v1/sessions/{s1.session_id}/next", headers=headers).json()
    )
    assert current.item is not None

    with session_factory() as db:  # type: ignore[operator]
        second_item = db.scalar(
            select(SessionItem).where(
                SessionItem.session_id == s1.session_id,
                SessionItem.position == 2,
            )
        )
        assert second_item is not None
        second_item_id = second_item.id

    # Events and decisions for non-current item return 409.
    assert (
        client.post(
            f"/api/v1/sessions/{s1.session_id}/events",
            headers=headers,
            json={"item_id": second_item_id, "events": [{"type": "item_shown", "t_ms": 0}]},
        ).status_code
        == 409
    )
    assert (
        client.post(
            f"/api/v1/sessions/{s1.session_id}/decisions",
            headers=headers,
            json={"item_id": second_item_id, "decision": "approve", "duration_ms": 1000},
        ).status_code
        == 409
    )

    # flag without flagged_field -> 422.
    assert (
        client.post(
            f"/api/v1/sessions/{s1.session_id}/decisions",
            headers=headers,
            json={"item_id": current.item.item_id, "decision": "flag", "duration_ms": 1000},
        ).status_code
        == 422
    )

    # approve with flagged_field (value or null) -> 422.
    assert (
        client.post(
            f"/api/v1/sessions/{s1.session_id}/decisions",
            headers=headers,
            json={
                "item_id": current.item.item_id,
                "decision": "approve",
                "flagged_field": "amounts",
                "duration_ms": 1000,
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"/api/v1/sessions/{s1.session_id}/decisions",
            headers=headers,
            json={
                "item_id": current.item.item_id,
                "decision": "approve",
                "flagged_field": None,
                "duration_ms": 1000,
            },
        ).status_code
        == 422
    )


def test_missing_exclusion_only_planted_on_claim_with_exclusions(tmp_path: Path) -> None:
    db_file = tmp_path / "exclusions.sqlite3"
    db_url = f"sqlite:///{db_file}"

    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(cfg, "head")

    settings = Settings(
        DATABASE_URL=db_url,
        CORS_ORIGINS=["http://allowed.test"],
        ADMIN_KEY="test-admin-key",
        TOKEN_HASH_SECRET="test-token-hash-secret",
        APP_ENV="development",
    )
    app = create_app(settings)
    rows = load_claims_file(ENGINE_CLAIMS_PATH)[:11]
    # Clear exclusions on all Round 1 claims except the very last one (SAMPLE-1011).
    for row in rows[:-1]:
        row["bill"]["exclusions"] = []
        row["genuine_summary"]["exclusions"] = "No exclusions listed"
    target_ref = rows[-1]["claim_ref"]

    with app.state.session_factory() as db:
        import_claims(db, rows)

    with TestClient(app) as client:
        challenge = client.get("/api/v1/challenge")
        assert challenge.status_code == 200
        challenge_ref = challenge.json()["bill"]["claim_ref"]

        created = client.post(
            "/api/v1/sessions",
            json={"nickname": "Heron", "team_code": None},
        )
        assert created.status_code == 201
        session_id = created.json()["session_id"]

    with app.state.session_factory() as db:
        items = list(
            db.scalars(select(SessionItem).where(SessionItem.session_id == session_id)).all()
        )
        from app.models import Claim

        claims_by_id = {c.id: c for c in db.scalars(select(Claim)).all()}
        r1_refs = {claims_by_id[item.claim_id].claim_ref for item in items}
        assert challenge_ref not in r1_refs
        missing_excl_items = [
            item
            for item in items
            if item.planted is not None and item.planted["error_type"] == "missing_exclusion"
        ]
        assert len(missing_excl_items) == 1
        chosen_claim = claims_by_id[missing_excl_items[0].claim_id]
        assert chosen_claim.claim_ref == target_ref
        assert bool(chosen_claim.bill["exclusions"])


def test_session_returns_409_when_no_round_one_claim_has_exclusions(tmp_path: Path) -> None:
    db_file = tmp_path / "no_exclusions.sqlite3"
    db_url = f"sqlite:///{db_file}"

    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(cfg, "head")

    settings = Settings(
        DATABASE_URL=db_url,
        CORS_ORIGINS=["http://allowed.test"],
        ADMIN_KEY="test-admin-key",
        TOKEN_HASH_SECRET="test-token-hash-secret",
        APP_ENV="development",
    )
    app = create_app(settings)
    rows = load_claims_file(ENGINE_CLAIMS_PATH)[:11]
    for row in rows:
        row["bill"]["exclusions"] = []
        row["genuine_summary"]["exclusions"] = "No exclusions listed"
    with app.state.session_factory() as db:
        import_claims(db, rows)

    with TestClient(app) as client:
        resp = client.post("/api/v1/sessions", json={"nickname": "Heron", "team_code": None})
        assert resp.status_code == 409
        assert resp.json()["code"] == "invalid_round_state"


def test_bad_input_control_chars_and_huge_ints_return_422(
    seeded_app_and_client: tuple[TestClient, object],
) -> None:
    client, _ = seeded_app_and_client

    for bad_nickname in ("Heron\x00", "He\nron", "He\tron", "Heron\x7f"):
        resp = client.post("/api/v1/sessions", json={"nickname": bad_nickname, "team_code": None})
        assert resp.status_code == 422
        assert resp.json() == {"code": "validation_failed", "message": "Validation failed"}

    session = SessionSchema.model_validate(
        client.post("/api/v1/sessions", json={"nickname": "Heron", "team_code": None}).json()
    )
    headers = {"X-Session-Token": session.token}
    current = NextItem.model_validate(
        client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers).json()
    )
    assert current.item is not None
    item_id = current.item.item_id

    huge_int = 2_147_483_648
    bad_event = client.post(
        f"/api/v1/sessions/{session.session_id}/events",
        headers=headers,
        json={"item_id": item_id, "events": [{"type": "item_shown", "t_ms": huge_int}]},
    )
    assert bad_event.status_code == 422
    assert bad_event.json() == {"code": "validation_failed", "message": "Validation failed"}

    bad_decision = client.post(
        f"/api/v1/sessions/{session.session_id}/decisions",
        headers=headers,
        json={"item_id": item_id, "decision": "approve", "duration_ms": huge_int},
    )
    assert bad_decision.status_code == 422
    assert bad_decision.json() == {"code": "validation_failed", "message": "Validation failed"}

    # Mixed new + duplicate events count accurately via RETURNING.
    first_batch = client.post(
        f"/api/v1/sessions/{session.session_id}/events",
        headers=headers,
        json={
            "item_id": item_id,
            "events": [
                {"type": "item_shown", "t_ms": 0},
                {"type": "bill_opened", "t_ms": 200},
                {"type": "item_shown", "t_ms": 0},
            ],
        },
    )
    assert first_batch.status_code == 202
    assert first_batch.json() == {"accepted": 2}

    dup_batch = client.post(
        f"/api/v1/sessions/{session.session_id}/events",
        headers=headers,
        json={
            "item_id": item_id,
            "events": [
                {"type": "item_shown", "t_ms": 0},
                {"type": "bill_opened", "t_ms": 200},
            ],
        },
    )
    assert dup_batch.status_code == 202
    assert dup_batch.json() == {"accepted": 0}
