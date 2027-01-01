"""Integration tests for results, replay, and idempotent Round 2 routes."""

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
from app.models import Claim, SessionItem, SessionRecord
from app.schemas import Replay, Results, RoundStarted
from app.schemas import Session as SessionSchema
from scripts.seed_claims import ENGINE_CLAIMS_PATH, import_claims, load_claims_file

BACKEND_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def seeded_env(tmp_path: Path) -> Iterator[tuple[TestClient, sessionmaker[Any]]]:
    db_file = tmp_path / "results_flow.sqlite3"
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
    # Engine claims fixture has 60 real claims (well above 1 challenge + 10 R1 + 5 R2).
    all_rows = load_claims_file(ENGINE_CLAIMS_PATH)
    assert len(all_rows) == 60
    with app.state.session_factory() as db:
        import_claims(db, all_rows)

    with TestClient(app) as client:
        yield client, app.state.session_factory


def _start_session(client: TestClient, team_code: str | None = "FIRE1") -> SessionSchema:
    resp = client.post(
        "/api/v1/sessions",
        json={"nickname": "Heron", "team_code": team_code},
    )
    assert resp.status_code == 201
    return SessionSchema.model_validate(resp.json())


def _wrong_section_for(field: str) -> str:
    return "dates" if field != "dates" else "amounts"


def test_results_replay_round2_require_auth_and_completed_round(
    seeded_env: tuple[TestClient, sessionmaker[Any]],
) -> None:
    client, session_factory = seeded_env
    session = _start_session(client)
    headers = {"X-Session-Token": session.token}

    with session_factory() as db:
        first_item = db.scalar(
            select(SessionItem)
            .where(SessionItem.session_id == session.session_id, SessionItem.round == 1)
            .order_by(SessionItem.position.asc())
        )
        assert first_item is not None
        first_item_id = first_item.id

    # Missing token -> 401
    assert client.get(f"/api/v1/sessions/{session.session_id}/results?round=1").status_code == 401
    assert (
        client.get(f"/api/v1/sessions/{session.session_id}/items/{first_item_id}/replay")
        .status_code
        == 401
    )
    assert client.post(f"/api/v1/sessions/{session.session_id}/round-two").status_code == 401

    # Valid token, incomplete Round 1 -> 409
    assert (
        client.get(
            f"/api/v1/sessions/{session.session_id}/results?round=1",
            headers=headers,
        ).status_code
        == 409
    )
    assert (
        client.get(
            f"/api/v1/sessions/{session.session_id}/items/{first_item_id}/replay",
            headers=headers,
        ).status_code
        == 409
    )
    assert (
        client.post(f"/api/v1/sessions/{session.session_id}/round-two", headers=headers).status_code
        == 409
    )

    # Unknown item_id -> 404
    assert (
        client.get(
            f"/api/v1/sessions/{session.session_id}/items/does-not-exist/replay",
            headers=headers,
        ).status_code
        == 404
    )


def test_full_round_one_fifty_percent_results_replay_and_round_two_flow(
    seeded_env: tuple[TestClient, sessionmaker[Any]],
) -> None:
    client, session_factory = seeded_env
    session = _start_session(client, team_code="FIRE1")
    headers = {"X-Session-Token": session.token}

    with session_factory() as db:
        r1_rows = list(
            db.scalars(
                select(SessionItem)
                .where(SessionItem.session_id == session.session_id, SessionItem.round == 1)
                .order_by(SessionItem.position.asc())
            ).all()
        )
        planted_meta = {row.id: row.planted for row in r1_rows}

    genuine_flagged = False
    planted_item_id = ""
    genuine_item_id = ""

    for position in range(1, 11):
        nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        assert nxt.status_code == 200
        item_id = nxt.json()["item"]["item_id"]
        planted = planted_meta[item_id]

        # Record events so Replay has non-empty timelines.
        events = [{"type": "item_shown", "t_ms": 0}]
        if planted is not None and planted["error_type"] in ("swapped_digits", "wrong_date"):
            events.append({"type": "bill_opened", "t_ms": 400})
            events.append(
                {"type": "section_opened", "t_ms": 800, "target": planted["field"]}
            )
        assert (
            client.post(
                f"/api/v1/sessions/{session.session_id}/events",
                headers=headers,
                json={"item_id": item_id, "events": events},
            ).status_code
            == 202
        )

        if planted is not None:
            planted_item_id = item_id
            error_type = planted["error_type"]
            if error_type in ("swapped_digits", "wrong_date"):
                body = {
                    "item_id": item_id,
                    "decision": "flag",
                    "flagged_field": planted["field"],
                    "duration_ms": 3000,
                }
            elif error_type == "missing_exclusion":
                body = {
                    "item_id": item_id,
                    "decision": "approve",
                    "duration_ms": 1200,
                }
            else:
                body = {
                    "item_id": item_id,
                    "decision": "flag",
                    "flagged_field": _wrong_section_for(planted["field"]),
                    "duration_ms": 2400,
                }
        else:
            genuine_item_id = item_id
            if not genuine_flagged:
                genuine_flagged = True
                body = {
                    "item_id": item_id,
                    "decision": "flag",
                    "flagged_field": "dates",
                    "duration_ms": 2200,
                }
            else:
                body = {
                    "item_id": item_id,
                    "decision": "approve",
                    "duration_ms": 1800,
                }

        dec = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json=body,
        )
        assert dec.status_code == 200
        assert dec.json()["remaining"] == 10 - position

    # Round 1 results
    res1 = client.get(f"/api/v1/sessions/{session.session_id}/results?round=1", headers=headers)
    assert res1.status_code == 200
    raw1 = res1.json()
    assert "rounds_completed" not in raw1
    parsed1 = Results.model_validate(raw1)
    assert parsed1.session_id == session.session_id
    assert parsed1.round == 1
    assert parsed1.team_code == "FIRE1"
    assert parsed1.model_version == "sim-1.0"
    assert (parsed1.catch_rate.count, parsed1.catch_rate.total, parsed1.catch_rate.value) == (
        2,
        4,
        0.5,
    )
    assert (
        parsed1.false_alarm_rate.count,
        parsed1.false_alarm_rate.total,
        parsed1.false_alarm_rate.value,
    ) == (1, 6, 0.1667)
    assert parsed1.wrong_reason == 1
    assert parsed1.missed == 1
    assert parsed1.targeted_types == []
    assert [row.error_type for row in parsed1.by_type] == list(ALL_ERROR_TYPES)
    assert len(parsed1.items) == 10

    # Genuine claim replay -> raw JSON keeps explicit nulls, omits target on targetless events.
    rep_gen = client.get(
        f"/api/v1/sessions/{session.session_id}/items/{genuine_item_id}/replay",
        headers=headers,
    )
    assert rep_gen.status_code == 200
    raw_gen = rep_gen.json()
    assert "flagged_field" in raw_gen and raw_gen["flagged_field"] is None
    assert "planted" in raw_gen and raw_gen["planted"] is None
    assert "miss_probability" in raw_gen and raw_gen["miss_probability"] is None
    for evt in raw_gen["events"]:
        assert "target" not in evt
    parsed_gen = Replay.model_validate(raw_gen)
    assert parsed_gen.planted is None
    assert parsed_gen.miss_probability is None
    assert parsed_gen.reasons == []
    assert parsed_gen.model_version == "sim-1.0"

    # Planted claim replay -> raw JSON keeps target when set, omits target when absent.
    rep_planted = client.get(
        f"/api/v1/sessions/{session.session_id}/items/{planted_item_id}/replay",
        headers=headers,
    )
    assert rep_planted.status_code == 200
    raw_planted = rep_planted.json()
    assert "flagged_field" in raw_planted
    for evt in raw_planted["events"]:
        if evt["type"] in ("item_shown", "bill_opened", "summary_scrolled", "decision_made"):
            assert "target" not in evt
        else:
            assert isinstance(evt["target"], str)
    parsed_planted = Replay.model_validate(raw_planted)
    assert parsed_planted.planted is not None
    assert parsed_planted.miss_probability is not None
    assert 0.0 <= parsed_planted.miss_probability <= 1.0
    assert parsed_planted.model_version == "sim-1.0"
    assert 1 <= len(parsed_planted.reasons) <= 3

    # Round 2 start is idempotent (calling twice creates exactly 5 items).
    r2_first = client.post(f"/api/v1/sessions/{session.session_id}/round-two", headers=headers)
    assert r2_first.status_code == 201
    assert RoundStarted.model_validate(r2_first.json()).model_dump() == {"round": 2, "total": 5}

    r2_second = client.post(f"/api/v1/sessions/{session.session_id}/round-two", headers=headers)
    assert r2_second.status_code == 201
    assert RoundStarted.model_validate(r2_second.json()).model_dump() == {"round": 2, "total": 5}

    with session_factory() as db:
        r2_rows = list(
            db.scalars(
                select(SessionItem)
                .where(SessionItem.session_id == session.session_id, SessionItem.round == 2)
                .order_by(SessionItem.position.asc())
            ).all()
        )
        r1_claim_ids = {row.claim_id for row in r1_rows}
        r2_claim_ids = {row.claim_id for row in r2_rows}

    assert len(r2_rows) == 5
    assert sum(1 for row in r2_rows if row.planted is not None) == 3
    assert r1_claim_ids.isdisjoint(r2_claim_ids)

    # Round 2 results return 409 before completion.
    assert (
        client.get(
            f"/api/v1/sessions/{session.session_id}/results?round=2",
            headers=headers,
        ).status_code
        == 409
    )

    # Complete Round 2.
    for _ in range(5):
        nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        assert nxt.status_code == 200
        assert nxt.json()["round"] == 2
        item_id = nxt.json()["item"]["item_id"]
        dec = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json={"item_id": item_id, "decision": "approve", "duration_ms": 1500},
        )
        assert dec.status_code == 200

    res2 = client.get(f"/api/v1/sessions/{session.session_id}/results?round=2", headers=headers)
    assert res2.status_code == 200
    parsed2 = Results.model_validate(res2.json())
    assert parsed2.round == 2
    assert parsed2.model_version == "sim-1.0"
    assert len(parsed2.targeted_types) == 3
    assert [row.error_type for row in parsed2.by_type] == list(ALL_ERROR_TYPES)
    assert any(row.planted == 0 for row in parsed2.by_type)
    assert parsed2.catch_rate.total == 3
    assert parsed2.false_alarm_rate.total == 2
    assert parsed2.missed == 3

    # Challenge claim must not appear in Round 1 or Round 2.
    challenge_resp = client.get("/api/v1/challenge")
    assert challenge_resp.status_code == 200
    challenge_ref = challenge_resp.json()["bill"]["claim_ref"]
    r1_refs = {item.claim_ref for item in parsed1.items}
    r2_refs = {item.claim_ref for item in parsed2.items}
    assert challenge_ref not in r1_refs
    assert challenge_ref not in r2_refs
    assert r1_refs.isdisjoint(r2_refs)


def test_round_two_returns_409_without_five_unused_claims(tmp_path: Path) -> None:
    db_file = tmp_path / "only_eleven.sqlite3"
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
    # 11 claims = 1 challenge + 10 Round 1 + 0 unused left for Round 2.
    with app.state.session_factory() as db:
        import_claims(db, load_claims_file(ENGINE_CLAIMS_PATH)[:11])

    with TestClient(app) as client:
        session = _start_session(client)
        headers = {"X-Session-Token": session.token}
        for _ in range(10):
            nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
            item_id = nxt.json()["item"]["item_id"]
            assert (
                client.post(
                    f"/api/v1/sessions/{session.session_id}/decisions",
                    headers=headers,
                    json={"item_id": item_id, "decision": "approve", "duration_ms": 1000},
                ).status_code
                == 200
            )

        resp = client.post(f"/api/v1/sessions/{session.session_id}/round-two", headers=headers)
        assert resp.status_code == 409
        assert resp.json()["code"] == "invalid_round_state"


def _clone_claim_row(
    base_row: dict[str, Any],
    claim_ref: str,
    *,
    with_exclusion: bool,
) -> dict[str, Any]:
    import copy

    row = copy.deepcopy(base_row)
    row["claim_ref"] = claim_ref
    row["bill"]["claim_ref"] = claim_ref
    if with_exclusion:
        row["bill"]["exclusions"] = ["Dental cleaning"]
        row["genuine_summary"]["exclusions"] = "Not covered: Dental cleaning"
    else:
        row["bill"]["exclusions"] = []
        row["genuine_summary"]["exclusions"] = "No exclusions listed"
    return row


def test_round_two_reserves_later_exclusion_claims_when_first_five_have_none(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import app.routes.results as results_module

    # Fix choose_next deterministically so the test verifies exclusion-claim reservation
    # instead of depending on Thompson sampling randomness.
    monkeypatch.setattr(
        results_module,
        "choose_next",
        lambda _type_stats, _seed: ("missing_exclusion", 2),
    )

    db_file = tmp_path / "later_exclusions.sqlite3"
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
    base_rows = load_claims_file(ENGINE_CLAIMS_PATH)
    # 1 challenge + 10 Round 1 = 11 claims.
    rows = base_rows[:11]
    # First 5 unused claims have NO exclusions; later 3 unused claims DO have exclusions.
    for i in range(1, 6):
        rows.append(_clone_claim_row(base_rows[i], f"SAMPLE-200{i}", with_exclusion=False))
    later_excl_refs = {"SAMPLE-2011", "SAMPLE-2012", "SAMPLE-2013"}
    for idx, ref in enumerate(sorted(later_excl_refs)):
        rows.append(_clone_claim_row(base_rows[idx + 2], ref, with_exclusion=True))

    with app.state.session_factory() as db:
        import_claims(db, rows)

    with TestClient(app) as client:
        session = _start_session(client)
        headers = {"X-Session-Token": session.token}

        with app.state.session_factory() as db:
            r1_items = list(
                db.scalars(
                    select(SessionItem)
                    .where(SessionItem.session_id == session.session_id, SessionItem.round == 1)
                    .order_by(SessionItem.position.asc())
                ).all()
            )
            planted_by_id = {row.id: row.planted for row in r1_items}

        # Catch every error EXCEPT missing_exclusion so choose_next picks missing_exclusion.
        for _ in range(10):
            nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
            item_id = nxt.json()["item"]["item_id"]
            planted = planted_by_id[item_id]
            if planted is not None and planted["error_type"] != "missing_exclusion":
                body: dict[str, Any] = {
                    "item_id": item_id,
                    "decision": "flag",
                    "flagged_field": planted["field"],
                    "duration_ms": 1500,
                }
            else:
                body = {"item_id": item_id, "decision": "approve", "duration_ms": 1500}
            assert (
                client.post(
                    f"/api/v1/sessions/{session.session_id}/decisions",
                    headers=headers,
                    json=body,
                ).status_code
                == 200
            )

        r2_resp = client.post(
            f"/api/v1/sessions/{session.session_id}/round-two",
            headers=headers,
        )
        assert r2_resp.status_code == 201
        assert r2_resp.json() == {"round": 2, "total": 5}

    with app.state.session_factory() as db:
        claims_by_id = {c.id: c for c in db.scalars(select(Claim)).all()}
        r2_items = list(
            db.scalars(
                select(SessionItem)
                .where(SessionItem.session_id == session.session_id, SessionItem.round == 2)
                .order_by(SessionItem.position.asc())
            ).all()
        )
        assert len(r2_items) == 5
        missing_excl_items = [
            item
            for item in r2_items
            if item.planted is not None and item.planted["error_type"] == "missing_exclusion"
        ]
        assert len(missing_excl_items) == 3
        for item in missing_excl_items:
            claim = claims_by_id[item.claim_id]
            assert claim.claim_ref in later_excl_refs
            assert bool(claim.bill["exclusions"])


def test_round_two_targeted_types_preserves_choose_next_order_not_shuffled_positions(
    seeded_env: tuple[TestClient, sessionmaker[Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import random

    import app.routes.results as results_module

    client, session_factory = seeded_env
    session = _start_session(client)
    headers = {"X-Session-Token": session.token}

    for _ in range(10):
        nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        item_id = nxt.json()["item"]["item_id"]
        assert (
            client.post(
                f"/api/v1/sessions/{session.session_id}/decisions",
                headers=headers,
                json={"item_id": item_id, "decision": "approve", "duration_ms": 1000},
            ).status_code
            == 200
        )

    expected_order = ["missing_exclusion", "wrong_date", "swapped_digits"]
    call_idx = {"value": 0}

    def fake_choose_next(_type_stats: dict[str, dict[str, Any]], _seed: int) -> tuple[str, int]:
        chosen = expected_order[call_idx["value"]]
        call_idx["value"] += 1
        return chosen, 2

    orig_shuffle = random.Random.shuffle

    def force_different_order(self: random.Random, seq: list[Any]) -> None:
        if (
            len(seq) == 5
            and isinstance(seq[0], tuple)
            and len(seq[0]) == 3
            and isinstance(seq[0][2], dict)
        ):
            # Put genuine items first and planted items in reverse of choose_next order.
            seq.reverse()
        else:
            orig_shuffle(self, seq)

    monkeypatch.setattr(results_module, "choose_next", fake_choose_next)
    monkeypatch.setattr(random.Random, "shuffle", force_different_order)

    r2_resp = client.post(f"/api/v1/sessions/{session.session_id}/round-two", headers=headers)
    assert r2_resp.status_code == 201

    with session_factory() as db:
        sess_row = db.get(SessionRecord, session.session_id)
        assert sess_row is not None
        assert sess_row.round_two_targeted_types == expected_order

        r2_rows = list(
            db.scalars(
                select(SessionItem)
                .where(SessionItem.session_id == session.session_id, SessionItem.round == 2)
                .order_by(SessionItem.position.asc())
            ).all()
        )
        shuffled_order = [
            row.planted["error_type"] for row in r2_rows if row.planted is not None
        ]
        assert shuffled_order == list(reversed(expected_order))
        assert shuffled_order != expected_order

    for _ in range(5):
        nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        item_id = nxt.json()["item"]["item_id"]
        assert (
            client.post(
                f"/api/v1/sessions/{session.session_id}/decisions",
                headers=headers,
                json={"item_id": item_id, "decision": "approve", "duration_ms": 1000},
            ).status_code
            == 200
        )

    res2 = client.get(f"/api/v1/sessions/{session.session_id}/results?round=2", headers=headers)
    assert res2.status_code == 200
    assert res2.json()["targeted_types"] == expected_order
