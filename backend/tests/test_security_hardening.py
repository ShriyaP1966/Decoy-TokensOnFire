"""Security hardening tests covering leaks, isolation, limits, docs, and concurrency."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Literal

from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import sessionmaker

from app.config import Settings
from app.engine_adapter import ALL_ERROR_TYPES
from app.main import create_app
from app.models import Decision, SessionItem
from app.schemas import ErrorResponse
from app.schemas import Session as SessionSchema
from scripts.seed_claims import ENGINE_CLAIMS_PATH, import_claims, load_claims_file

BACKEND_ROOT = Path(__file__).resolve().parents[1]
FORBIDDEN_ACTIVE_KEYS = {"planted", "error_type", "difficulty", "true_value", "shown_value"}


def _assert_no_planted_leak(payload: object) -> None:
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


def _build_seeded_app(
    tmp_path: Path,
    *,
    name: str = "security.sqlite3",
    app_env: Literal["development", "production"] = "development",
    rate_limit_requests: int = 10_000,
    rate_limit_window_seconds: int = 60,
    client_ip_header: str | None = None,
    max_body_bytes: int = 64 * 1024,
    rate_limit_clock: Any = None,
) -> FastAPI:
    db_file = tmp_path / name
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
        APP_ENV=app_env,
    )
    app = create_app(
        settings,
        rate_limit_requests=rate_limit_requests,
        rate_limit_window_seconds=rate_limit_window_seconds,
        client_ip_header=client_ip_header,
        max_body_bytes=max_body_bytes,
        rate_limit_clock=rate_limit_clock,
    )
    with app.state.session_factory() as db:
        import_claims(db, load_claims_file(ENGINE_CLAIMS_PATH))
    return app


def _start_session(client: TestClient, nickname: str = "Heron") -> SessionSchema:
    resp = client.post("/api/v1/sessions", json={"nickname": nickname, "team_code": "SEC01"})
    assert resp.status_code == 201
    return SessionSchema.model_validate(resp.json())


def test_active_round_zero_leaks_across_round_one_and_round_two(tmp_path: Path) -> None:
    app = _build_seeded_app(tmp_path)
    with TestClient(app) as client:
        challenge = client.get("/api/v1/challenge")
        assert challenge.status_code == 200
        _assert_no_planted_leak(challenge.json())

        session = _start_session(client)
        headers = {"X-Session-Token": session.token}

        for expected_total in (10, 5):
            for idx in range(expected_total):
                nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
                assert nxt.status_code == 200
                _assert_no_planted_leak(nxt.json())
                item_id = nxt.json()["item"]["item_id"]

                evt = client.post(
                    f"/api/v1/sessions/{session.session_id}/events",
                    headers=headers,
                    json={"item_id": item_id, "events": [{"type": "item_shown", "t_ms": 0}]},
                )
                assert evt.status_code == 202
                _assert_no_planted_leak(evt.json())

                dec = client.post(
                    f"/api/v1/sessions/{session.session_id}/decisions",
                    headers=headers,
                    json={"item_id": item_id, "decision": "approve", "duration_ms": 900 + idx},
                )
                assert dec.status_code == 200
                _assert_no_planted_leak(dec.json())

            if expected_total == 10:
                r2 = client.post(
                    f"/api/v1/sessions/{session.session_id}/round-two",
                    headers=headers,
                )
                assert r2.status_code == 201
                _assert_no_planted_leak(r2.json())


def test_cross_session_isolation_returns_401_on_every_session_route(tmp_path: Path) -> None:
    app = _build_seeded_app(tmp_path)
    with TestClient(app) as client:
        session_a = _start_session(client, "UserA")
        session_b = _start_session(client, "UserB")
        headers_a = {"X-Session-Token": session_a.token}
        headers_b = {"X-Session-Token": session_b.token}

        b_next = client.get(f"/api/v1/sessions/{session_b.session_id}/next", headers=headers_b)
        assert b_next.status_code == 200
        b_item_id = b_next.json()["item"]["item_id"]

        assert (
            client.get(
                f"/api/v1/sessions/{session_b.session_id}/next",
                headers=headers_a,
            ).status_code
            == 401
        )
        assert (
            client.post(
                f"/api/v1/sessions/{session_b.session_id}/events",
                headers=headers_a,
                json={"item_id": b_item_id, "events": [{"type": "item_shown", "t_ms": 0}]},
            ).status_code
            == 401
        )
        assert (
            client.post(
                f"/api/v1/sessions/{session_b.session_id}/decisions",
                headers=headers_a,
                json={"item_id": b_item_id, "decision": "approve", "duration_ms": 500},
            ).status_code
            == 401
        )
        assert (
            client.get(
                f"/api/v1/sessions/{session_b.session_id}/results?round=1",
                headers=headers_a,
            ).status_code
            == 401
        )
        assert (
            client.get(
                f"/api/v1/sessions/{session_b.session_id}/items/{b_item_id}/replay",
                headers=headers_a,
            ).status_code
            == 401
        )
        assert (
            client.post(
                f"/api/v1/sessions/{session_b.session_id}/round-two",
                headers=headers_a,
            ).status_code
            == 401
        )


def test_decision_integrity_idempotent_conflict_and_out_of_order(tmp_path: Path) -> None:
    app = _build_seeded_app(tmp_path)
    with TestClient(app) as client:
        session = _start_session(client)
        headers = {"X-Session-Token": session.token}
        first = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
        first_item_id = first.json()["item"]["item_id"]

        with app.state.session_factory() as db:
            second = db.scalar(
                select(SessionItem).where(
                    SessionItem.session_id == session.session_id,
                    SessionItem.position == 2,
                )
            )
            assert second is not None
            second_item_id = second.id

        # Out-of-order item -> 409
        out_of_order = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json={"item_id": second_item_id, "decision": "approve", "duration_ms": 1000},
        )
        assert out_of_order.status_code == 409

        # First decision -> 200
        ok = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json={"item_id": first_item_id, "decision": "approve", "duration_ms": 1000},
        )
        assert ok.status_code == 200
        assert ok.json() == {"recorded": True, "remaining": 9}

        # Identical retry -> 200 idempotent
        retry = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json={"item_id": first_item_id, "decision": "approve", "duration_ms": 1200},
        )
        assert retry.status_code == 200
        assert retry.json() == {"recorded": True, "remaining": 9}

        # Changed second decision -> 409
        changed = client.post(
            f"/api/v1/sessions/{session.session_id}/decisions",
            headers=headers,
            json={
                "item_id": first_item_id,
                "decision": "flag",
                "flagged_field": "amounts",
                "duration_ms": 1300,
            },
        )
        assert changed.status_code == 409


def test_request_limits_and_body_size_including_chunked(tmp_path: Path) -> None:
    app = _build_seeded_app(tmp_path, max_body_bytes=512)
    with TestClient(app) as client:
        # Nickname length checks
        for bad_nick in ("", "   ", "A" * 21):
            resp = client.post("/api/v1/sessions", json={"nickname": bad_nick, "team_code": None})
            assert resp.status_code == 422
            ErrorResponse.model_validate(resp.json())

        # Event batch size checks (0 and 101)
        session = _start_session(client)
        headers = {"X-Session-Token": session.token}
        item_id = client.get(
            f"/api/v1/sessions/{session.session_id}/next",
            headers=headers,
        ).json()["item"]["item_id"]

        empty_batch = client.post(
            f"/api/v1/sessions/{session.session_id}/events",
            headers=headers,
            json={"item_id": item_id, "events": []},
        )
        assert empty_batch.status_code == 422

        oversized_batch = client.post(
            f"/api/v1/sessions/{session.session_id}/events",
            headers=headers,
            json={
                "item_id": item_id,
                "events": [{"type": "summary_scrolled", "t_ms": i} for i in range(101)],
            },
        )
        # Either 413 (body cap) or 422 (batch cap) rejects oversized payloads.
        assert oversized_batch.status_code in (413, 422)

        # Explicit Content-Length body > max_body_bytes -> 413 with contract Error + CORS
        big_payload = '{"nickname":"' + ("A" * 600) + '","team_code":null}'
        big_resp = client.post(
            "/api/v1/sessions",
            content=big_payload,
            headers={"Content-Type": "application/json", "Origin": "http://allowed.test"},
        )
        assert big_resp.status_code == 413
        assert ErrorResponse.model_validate(big_resp.json()).code == "payload_too_large"
        assert big_resp.headers.get("access-control-allow-origin") == "http://allowed.test"

        # Chunked transfer encoding (no Content-Length) > max_body_bytes -> 413
        def _chunks() -> Iterator[bytes]:
            yield b'{"nickname":"'
            for _ in range(6):
                yield b"B" * 100
            yield b'","team_code":null}'

        chunked_resp = client.post(
            "/api/v1/sessions",
            content=_chunks(),
            headers={"Content-Type": "application/json"},
        )
        assert chunked_resp.status_code == 413
        assert ErrorResponse.model_validate(chunked_resp.json()).code == "payload_too_large"

    # Also verify exact 101-event batch hits 422 when within default body size limit.
    default_app = _build_seeded_app(tmp_path, name="batch_limit.sqlite3")
    with TestClient(default_app) as client:
        session = _start_session(client)
        headers = {"X-Session-Token": session.token}
        item_id = client.get(
            f"/api/v1/sessions/{session.session_id}/next",
            headers=headers,
        ).json()["item"]["item_id"]
        batch_101 = client.post(
            f"/api/v1/sessions/{session.session_id}/events",
            headers=headers,
            json={
                "item_id": item_id,
                "events": [{"type": "summary_scrolled", "t_ms": i} for i in range(101)],
            },
        )
        assert batch_101.status_code == 422
        assert ErrorResponse.model_validate(batch_101.json()).code == "validation_failed"


def test_rate_limit_returns_429_with_retry_after_and_cors(tmp_path: Path) -> None:
    now = [100.0]
    app = _build_seeded_app(
        tmp_path,
        rate_limit_requests=3,
        rate_limit_window_seconds=60,
        rate_limit_clock=lambda: now[0],
    )

    with (
        TestClient(app, client=("198.51.100.1", 50000)) as client_a,
        TestClient(app, client=("198.51.100.2", 50001)) as client_b,
    ):
        # /api/v1/health and OPTIONS preflight are exempted even past the limit.
        for _ in range(3):
            assert client_a.get("/api/v1/challenge").status_code == 200

        blocked = client_a.get("/api/v1/challenge", headers={"Origin": "http://allowed.test"})
        assert blocked.status_code == 429
        parsed = ErrorResponse.model_validate(blocked.json())
        assert parsed.code == "too_many_requests"
        retry_after = blocked.headers.get("retry-after")
        assert retry_after is not None and retry_after.isdigit() and int(retry_after) >= 1
        assert blocked.headers.get("access-control-allow-origin") == "http://allowed.test"
        assert "retry-after" in blocked.headers.get("access-control-expose-headers", "").lower()

        # Exempt routes still succeed while client A is throttled.
        assert client_a.get("/api/v1/health").status_code == 200
        assert (
            client_a.options(
                "/api/v1/challenge",
                headers={
                    "Origin": "http://allowed.test",
                    "Access-Control-Request-Method": "GET",
                },
            ).status_code
            == 200
        )

        # Different IP is completely unaffected.
        assert client_b.get("/api/v1/challenge").status_code == 200

        # Window expiration clears the limit.
        now[0] += 61.0
        assert client_a.get("/api/v1/challenge").status_code == 200


def test_client_ip_header_and_default_rate_limit(tmp_path: Path) -> None:
    defaults = Settings(
        DATABASE_URL="sqlite:///:memory:",
        CORS_ORIGINS=["http://allowed.test"],
        ADMIN_KEY="test-admin-key",
        TOKEN_HASH_SECRET="test-token-hash-secret",
        APP_ENV="development",
    )
    assert defaults.rate_limit_requests == 600
    assert defaults.rate_limit_window_seconds == 60
    assert defaults.client_ip_header is None

    # 1. With CLIENT_IP_HEADER=CF-Connecting-IP: distinct valid IPs behind the same proxy
    #    receive separate limits, while missing/invalid headers fall back to scope["client"].
    proxy_app = _build_seeded_app(
        tmp_path,
        name="proxy_rl.sqlite3",
        rate_limit_requests=2,
        rate_limit_window_seconds=60,
        client_ip_header="CF-Connecting-IP",
    )
    with TestClient(proxy_app, client=("10.0.0.1", 50000)) as proxy_client:
        v1 = {"CF-Connecting-IP": "203.0.113.10"}
        v2 = {"CF-Connecting-IP": "2001:db8::42"}
        assert proxy_client.get("/api/v1/challenge", headers=v1).status_code == 200
        assert proxy_client.get("/api/v1/challenge", headers=v1).status_code == 200
        assert proxy_client.get("/api/v1/challenge", headers=v1).status_code == 429

        # Different visitor behind the exact same proxy IP is NOT blocked.
        assert proxy_client.get("/api/v1/challenge", headers=v2).status_code == 200
        assert proxy_client.get("/api/v1/challenge", headers=v2).status_code == 200
        assert proxy_client.get("/api/v1/challenge", headers=v2).status_code == 429

        # Missing or invalid headers fall back to proxy socket IP (10.0.0.1).
        assert proxy_client.get("/api/v1/challenge").status_code == 200
        assert (
            proxy_client.get(
                "/api/v1/challenge",
                headers={"CF-Connecting-IP": "not-an-ip"},
            ).status_code
            == 200
        )
        assert (
            proxy_client.get(
                "/api/v1/challenge",
                headers={"CF-Connecting-IP": "203.0.113.99, 203.0.113.100"},
            ).status_code
            == 429
        )

    # 2. When CLIENT_IP_HEADER is unset (local dev), spoofed CF-Connecting-IP is ignored.
    local_app = _build_seeded_app(
        tmp_path,
        name="local_rl.sqlite3",
        rate_limit_requests=2,
        rate_limit_window_seconds=60,
        client_ip_header=None,
    )
    with TestClient(local_app, client=("198.51.100.7", 50000)) as local_client:
        assert (
            local_client.get(
                "/api/v1/challenge",
                headers={"CF-Connecting-IP": "203.0.113.1"},
            ).status_code
            == 200
        )
        assert (
            local_client.get(
                "/api/v1/challenge",
                headers={"CF-Connecting-IP": "203.0.113.2"},
            ).status_code
            == 200
        )
        assert (
            local_client.get(
                "/api/v1/challenge",
                headers={"CF-Connecting-IP": "203.0.113.3"},
            ).status_code
            == 429
        )


def test_docs_disabled_in_production_and_enabled_in_development(tmp_path: Path) -> None:
    prod_app = _build_seeded_app(tmp_path, name="prod.sqlite3", app_env="production")
    with TestClient(prod_app) as prod_client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            resp = prod_client.get(path)
            assert resp.status_code == 404
            assert ErrorResponse.model_validate(resp.json()).code == "not_found"

    dev_app = _build_seeded_app(tmp_path, name="dev.sqlite3", app_env="development")
    with TestClient(dev_app) as dev_client:
        assert dev_client.get("/docs").status_code == 200
        assert dev_client.get("/openapi.json").status_code == 200


def test_twenty_concurrent_sessions_complete_round_one_cleanly(tmp_path: Path) -> None:
    app = _build_seeded_app(
        tmp_path,
        name="concurrent.sqlite3",
        rate_limit_requests=10_000,
    )
    session_factory: sessionmaker[Any] = app.state.session_factory

    def _run_one_session(index: int) -> tuple[str, list[str]]:
        client = TestClient(app)
        created = client.post(
            "/api/v1/sessions",
            json={"nickname": f"Rev{index}", "team_code": "CONC1"},
        )
        assert created.status_code == 201
        session = SessionSchema.model_validate(created.json())
        headers = {"X-Session-Token": session.token}
        seen_item_ids: list[str] = []

        for step in range(10):
            nxt = client.get(f"/api/v1/sessions/{session.session_id}/next", headers=headers)
            assert nxt.status_code == 200
            _assert_no_planted_leak(nxt.json())
            item_id = nxt.json()["item"]["item_id"]
            seen_item_ids.append(item_id)

            evt = client.post(
                f"/api/v1/sessions/{session.session_id}/events",
                headers=headers,
                json={"item_id": item_id, "events": [{"type": "item_shown", "t_ms": 0}]},
            )
            assert evt.status_code == 202

            dec = client.post(
                f"/api/v1/sessions/{session.session_id}/decisions",
                headers=headers,
                json={
                    "item_id": item_id,
                    "decision": "approve",
                    "duration_ms": 1000 + step,
                },
            )
            assert dec.status_code == 200

        res = client.get(
            f"/api/v1/sessions/{session.session_id}/results?round=1",
            headers=headers,
        )
        assert res.status_code == 200
        return session.session_id, seen_item_ids

    with TestClient(app), ThreadPoolExecutor(max_workers=20) as pool:
        results = list(pool.map(_run_one_session, range(20)))

    session_ids = [sid for sid, _ in results]
    assert len(set(session_ids)) == 20

    all_item_ids = [iid for _, iids in results for iid in iids]
    assert len(all_item_ids) == 200
    assert len(set(all_item_ids)) == 200  # zero cross-session item sharing

    with session_factory() as db:
        total_items = db.scalar(select(func.count(SessionItem.id)))
        total_decisions = db.scalar(select(func.count(Decision.id)))
    assert total_items == 200
    assert total_decisions == 200
