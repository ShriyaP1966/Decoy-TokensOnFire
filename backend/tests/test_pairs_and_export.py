"""Integration tests for GET /teams/{code}/pairs and GET /admin/export."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.engine_adapter import ALL_ERROR_TYPES
from app.main import create_app
from app.models import SessionItem, SessionRecord
from app.schemas import ExportRow, Pairs
from app.schemas import Session as SessionSchema
from scripts.seed_claims import ENGINE_CLAIMS_PATH, import_claims, load_claims_file

BACKEND_ROOT = Path(__file__).resolve().parents[1]
EXPECTED_EXPORT_FEATURE_KEYS = {
    "bill_opened",
    "target_section_opened",
    "time_ratio",
    "position",
    "approvals_streak",
}


@pytest.fixture
def seeded_env(tmp_path: Path) -> Iterator[tuple[TestClient, sessionmaker[Any]]]:
    db_file = tmp_path / "pairs_export.sqlite3"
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
    with app.state.session_factory() as db:
        import_claims(db, load_claims_file(ENGINE_CLAIMS_PATH))

    with TestClient(app) as client:
        yield client, app.state.session_factory


def _start_session(
    client: TestClient,
    nickname: str,
    team_code: str | None,
) -> SessionSchema:
    resp = client.post(
        "/api/v1/sessions",
        json={"nickname": nickname, "team_code": team_code},
    )
    assert resp.status_code == 201
    return SessionSchema.model_validate(resp.json())


def _wrong_section(field: str) -> str:
    return "dates" if field != "dates" else "amounts"


def _play_round_one(
    client: TestClient,
    session_factory: sessionmaker[Any],
    session: SessionSchema,
    *,
    catch_types: set[str],
    wrong_reason_types: set[str] | None = None,
    false_alarms: int = 0,
    record_events: bool = True,
) -> None:
    wrong_reason_types = wrong_reason_types or set()
    headers = {"X-Session-Token": session.token}
    with session_factory() as db:
        r1_rows = list(
            db.scalars(
                select(SessionItem)
                .where(SessionItem.session_id == session.session_id, SessionItem.round == 1)
                .order_by(SessionItem.position.asc())
            ).all()
        )
        planted_by_id = {row.id: row.planted for row in r1_rows}

    fa_remaining = false_alarms
    for _ in range(10):
        nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        assert nxt.status_code == 200
        item_id = nxt.json()["item"]["item_id"]
        planted = planted_by_id[item_id]

        if record_events:
            events: list[dict[str, Any]] = [{"type": "item_shown", "t_ms": 0}]
            if planted is not None and planted["error_type"] in catch_types:
                events.append({"type": "bill_opened", "t_ms": 300})
                events.append({"type": "section_opened", "t_ms": 700, "target": planted["field"]})
            assert (
                client.post(
                    f"/api/v1/sessions/{session.session_id}/events",
                    headers=headers,
                    json={"item_id": item_id, "events": events},
                ).status_code
                == 202
            )

        if planted is not None:
            error_type = planted["error_type"]
            if error_type in catch_types:
                body: dict[str, Any] = {
                    "item_id": item_id,
                    "decision": "flag",
                    "flagged_field": planted["field"],
                    "duration_ms": 2600,
                }
            elif error_type in wrong_reason_types:
                body = {
                    "item_id": item_id,
                    "decision": "flag",
                    "flagged_field": _wrong_section(planted["field"]),
                    "duration_ms": 2100,
                }
            else:
                body = {
                    "item_id": item_id,
                    "decision": "approve",
                    "duration_ms": 1200,
                }
        elif fa_remaining > 0:
            fa_remaining -= 1
            body = {
                "item_id": item_id,
                "decision": "flag",
                "flagged_field": "dates",
                "duration_ms": 1900,
            }
        else:
            body = {
                "item_id": item_id,
                "decision": "approve",
                "duration_ms": 1500,
            }

        assert (
            client.post(
                f"/api/v1/sessions/{session.session_id}/decisions",
                headers=headers,
                json=body,
            ).status_code
            == 200
        )


def test_pairs_validation_unknown_and_zero_one_reviewers(
    seeded_env: tuple[TestClient, sessionmaker[Any]],
) -> None:
    client, session_factory = seeded_env

    # Invalid team code format -> 422
    for bad_code in ("bad", "abc123", "AB", "TOOLONG123456", "AB-1"):
        resp = client.get(f"/api/v1/teams/{bad_code}/pairs")
        assert resp.status_code == 422
        assert resp.json()["code"] == "validation_failed"

    # Unknown valid-format team code -> 404
    unknown = client.get("/api/v1/teams/NOPE1/pairs")
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "not_found"

    # Known team with 0 completed Round 1 sessions -> 200, reviewers=[], best_pair=None
    first = _start_session(client, "Alpha", "FIRE1")
    empty_pairs = client.get("/api/v1/teams/FIRE1/pairs")
    assert empty_pairs.status_code == 200
    parsed_empty = Pairs.model_validate(empty_pairs.json())
    assert parsed_empty.reviewers == []
    assert parsed_empty.best_pair is None

    # 1 finished Round 1 reviewer -> 200, 1 reviewer, best_pair=None
    _play_round_one(
        client,
        session_factory,
        first,
        catch_types={"swapped_digits"},
        wrong_reason_types={"wrong_date"},
        false_alarms=0,
    )
    one_pairs = client.get("/api/v1/teams/FIRE1/pairs")
    assert one_pairs.status_code == 200
    parsed_one = Pairs.model_validate(one_pairs.json())
    assert len(parsed_one.reviewers) == 1
    assert parsed_one.reviewers[0].caught_types == ["swapped_digits"]
    assert parsed_one.best_pair is None


def test_pairs_three_finished_excludes_unfinished_and_uses_reviewer_id(
    seeded_env: tuple[TestClient, sessionmaker[Any]],
) -> None:
    client, session_factory = seeded_env

    # Force deterministic reviewer_ids so tie-breaks are explicit.
    s1 = _start_session(client, "AlphaNick", "TEAM9")
    s2 = _start_session(client, "BravoNick", "TEAM9")
    s3 = _start_session(client, "CharlieNick", "TEAM9")
    _unfinished = _start_session(client, "UnfinishedNick", "TEAM9")

    with session_factory() as db:
        r1 = db.get(SessionRecord, s1.session_id)
        r2 = db.get(SessionRecord, s2.session_id)
        r3 = db.get(SessionRecord, s3.session_id)
        assert r1 is not None and r2 is not None and r3 is not None
        r1.reviewer_id = "rev-a"
        r2.reviewer_id = "rev-b"
        r3.reviewer_id = "rev-c"
        db.commit()

    # rev-a + rev-b cover all 4 types with 0 false alarms.
    # rev-a + rev-c also cover all 4 types, but rev-c has 2 false alarms (loses tie-break).
    _play_round_one(
        client,
        session_factory,
        s1,
        catch_types={"swapped_digits", "wrong_date"},
        wrong_reason_types={"missing_exclusion"},
        false_alarms=0,
    )
    _play_round_one(
        client,
        session_factory,
        s2,
        catch_types={"missing_exclusion", "wrong_patient_detail"},
        false_alarms=0,
    )
    _play_round_one(
        client,
        session_factory,
        s3,
        catch_types={"missing_exclusion", "wrong_patient_detail"},
        false_alarms=2,
    )

    resp = client.get("/api/v1/teams/TEAM9/pairs")
    assert resp.status_code == 200
    parsed = Pairs.model_validate(resp.json())

    # Unfinished teammate is excluded.
    assert {r.reviewer_id for r in parsed.reviewers} == {"rev-a", "rev-b", "rev-c"}
    assert all(r.nickname != "UnfinishedNick" for r in parsed.reviewers)

    # wrong_reason is NOT included in caught_types.
    rev_a = next(r for r in parsed.reviewers if r.reviewer_id == "rev-a")
    assert rev_a.caught_types == ["swapped_digits", "wrong_date"]

    assert parsed.best_pair is not None
    assert parsed.best_pair.a == "rev-a"
    assert parsed.best_pair.b == "rev-b"
    assert (
        parsed.best_pair.coverage.count,
        parsed.best_pair.coverage.total,
        parsed.best_pair.coverage.value,
    ) == (4, 4, 1.0)
    assert [c.error_type for c in parsed.best_pair.by_type] == list(ALL_ERROR_TYPES)
    coverage_map = {c.error_type: c.covered_by for c in parsed.best_pair.by_type}
    assert coverage_map == {
        "swapped_digits": ["a"],
        "wrong_date": ["a"],
        "missing_exclusion": ["b"],
        "wrong_patient_detail": ["b"],
    }


def test_admin_export_auth_schema_and_anonymity(
    seeded_env: tuple[TestClient, sessionmaker[Any]],
) -> None:
    client, session_factory = seeded_env

    # Missing, empty, or wrong key -> 401
    assert client.get("/api/v1/admin/export").status_code == 401
    assert client.get("/api/v1/admin/export", headers={"X-Admin-Key": "   "}).status_code == 401
    assert client.get("/api/v1/admin/export", headers={"X-Admin-Key": "wrong"}).status_code == 401

    s1 = _start_session(client, "SecretNickOne", "PRIV1")
    s2 = _start_session(client, "SecretNickTwo", "PRIV1")

    with session_factory() as db:
        rec1 = db.get(SessionRecord, s1.session_id)
        rec2 = db.get(SessionRecord, s2.session_id)
        assert rec1 is not None and rec2 is not None
        sensitive_values = [
            "SecretNickOne",
            "SecretNickTwo",
            "PRIV1",
            s1.session_id,
            s2.session_id,
            s1.token,
            s2.token,
            rec1.token_hash,
            rec2.token_hash,
            rec1.reviewer_id,
            rec2.reviewer_id,
        ]

    # Complete Round 1 for s1; leave s2 unfinished (with 1 decision) -> s2 excluded.
    _play_round_one(
        client,
        session_factory,
        s1,
        catch_types={"swapped_digits"},
        wrong_reason_types={"wrong_patient_detail"},
        false_alarms=1,
    )
    # Complete Round 2 for s1 as well to confirm round 2 rows appear.
    r2_start = client.post(
        f"/api/v1/sessions/{s1.session_id}/round-two",
        headers={"X-Session-Token": s1.token},
    )
    assert r2_start.status_code == 201
    for _ in range(5):
        nxt = client.get(
            f"/api/v1/sessions/{s1.session_id}/next",
            headers={"X-Session-Token": s1.token},
        )
        item_id = nxt.json()["item"]["item_id"]
        assert (
            client.post(
                f"/api/v1/sessions/{s1.session_id}/decisions",
                headers={"X-Session-Token": s1.token},
                json={"item_id": item_id, "decision": "approve", "duration_ms": 1400},
            ).status_code
            == 200
        )

    # One partial decision on s2 (incomplete round) must NOT be exported.
    s2_next = client.get(
        f"/api/v1/sessions/{s2.session_id}/next",
        headers={"X-Session-Token": s2.token},
    )
    s2_item_id = s2_next.json()["item"]["item_id"]
    assert (
        client.post(
            f"/api/v1/sessions/{s2.session_id}/decisions",
            headers={"X-Session-Token": s2.token},
            json={"item_id": s2_item_id, "decision": "approve", "duration_ms": 1000},
        ).status_code
        == 200
    )

    first_export = client.get("/api/v1/admin/export", headers={"X-Admin-Key": "test-admin-key"})
    assert first_export.status_code == 200
    raw_json = first_export.text

    # No identifying keys or values anywhere in the serialized JSON response.
    for forbidden_key in ('"nickname"', '"session_id"', '"token"', '"token_hash"', '"team_code"'):
        assert forbidden_key not in raw_json
    assert '"missed": true' not in raw_json
    assert '"missed": false' not in raw_json
    for secret in sensitive_values:
        assert secret not in raw_json

    data = json.loads(raw_json)
    rows = [ExportRow.model_validate(entry) for entry in data]
    # 4 planted in Round 1 + 3 planted in Round 2 = 7 planted rows.
    assert len(rows) == 7
    assert {r.round for r in rows} == {1, 2}
    assert {r.outcome for r in rows} <= {"caught", "missed", "wrong_reason"}
    assert "caught" in {r.outcome for r in rows}
    assert "wrong_reason" in {r.outcome for r in rows}
    assert "missed" in {r.outcome for r in rows}
    for row in rows:
        assert set(row.features.keys()) == EXPECTED_EXPORT_FEATURE_KEYS
        assert all(isinstance(v, (int, float)) for v in row.features.values())

    # Same reviewer gets one stable random ID within a single export...
    first_ids = {r.reviewer_id for r in rows}
    assert len(first_ids) == 1

    # ...and a fresh random ID on the next export.
    second_export = client.get("/api/v1/admin/export", headers={"X-Admin-Key": "test-admin-key"})
    assert second_export.status_code == 200
    second_ids = {row["reviewer_id"] for row in second_export.json()}
    assert len(second_ids) == 1
    assert second_ids != first_ids
