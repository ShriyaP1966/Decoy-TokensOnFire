"""Tests for DB helpers, Alembic migration round-trip, and schema constraints."""

import importlib.util
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError, OperationalError

from app.db import (
    connect_with_retry,
    create_db_engine,
    create_session_factory,
    normalize_database_url,
)
from app.models import Claim, Decision, Event, SessionItem, SessionRecord

BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _alembic_config(database_url: str) -> Config:
    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    return cfg


def test_normalize_database_url() -> None:
    assert (
        normalize_database_url("postgres://user:pass@host/db")
        == "postgresql+psycopg://user:pass@host/db"
    )
    assert (
        normalize_database_url("postgresql://user:pass@host/db?sslmode=require")
        == "postgresql+psycopg://user:pass@host/db?sslmode=require"
    )
    assert (
        normalize_database_url("postgresql+psycopg://user:pass@host/db")
        == "postgresql+psycopg://user:pass@host/db"
    )
    assert normalize_database_url("sqlite:///:memory:") == "sqlite:///:memory:"

    with pytest.raises(ValueError, match="DATABASE_URL"):
        normalize_database_url("   ")


def test_connect_with_retry_recovers_then_fails_cleanly() -> None:
    sleeps: list[float] = []
    attempts = {"count": 0}

    class FlakyEngine:
        def connect(self) -> Any:
            attempts["count"] += 1
            if attempts["count"] < 3:
                raise OperationalError("SELECT 1", {}, Exception("cold start"))
            return _DummyContext()

    class _DummyContext:
        def __enter__(self) -> "_DummyContext":
            return self

        def __exit__(self, *_args: object) -> None:
            return None

        def execute(self, _stmt: object) -> None:
            return None

    connect_with_retry(
        FlakyEngine(),  # type: ignore[arg-type]
        max_attempts=4,
        base_delay_seconds=0.5,
        sleep_fn=sleeps.append,
    )
    assert attempts["count"] == 3
    assert sleeps == [0.5, 1.0]

    always_fail_sleeps: list[float] = []

    class BrokenEngine:
        def connect(self) -> Any:
            raise OperationalError("SELECT 1", {}, Exception("secret-host-info"))

    with pytest.raises(RuntimeError, match="failed after 2 attempts") as exc_info:
        connect_with_retry(
            BrokenEngine(),  # type: ignore[arg-type]
            max_attempts=2,
            base_delay_seconds=0.25,
            sleep_fn=always_fail_sleeps.append,
        )
    assert always_fail_sleeps == [0.25]
    assert "secret-host-info" not in str(exc_info.value)


def test_alembic_round_trip_and_constraints(tmp_path: Path) -> None:
    db_file = tmp_path / "test.sqlite3"
    db_url = f"sqlite:///{db_file}"
    cfg = _alembic_config(db_url)

    command.upgrade(cfg, "head")
    engine = create_db_engine(db_url)
    try:
        tables = set(inspect(engine).get_table_names())
        assert {"claims", "sessions", "session_items", "events", "decisions"} <= tables

        session_factory = create_session_factory(engine)
        with session_factory() as db:
            claim = Claim(
                claim_ref="SYNTH-1",
                bill={"total_amount": 100},
                genuine_summary={"amounts": "100"},
                data_version="v0-test",
            )
            sess = SessionRecord(
                nickname="TestReviewer",
                team_code="TEST1",
                token_hash="hash-1",
                current_round=1,
            )
            db.add_all([claim, sess])
            db.flush()

            item = SessionItem(
                session_id=sess.id,
                claim_id=claim.id,
                round=1,
                position=1,
                shown_summary={"amounts": "100"},
                planted=None,
            )
            db.add(item)
            db.flush()

            # Unique claim_ref
            db.add(
                Claim(
                    claim_ref="SYNTH-1",
                    bill={"total_amount": 200},
                    genuine_summary={"amounts": "200"},
                    data_version="v0-test",
                )
            )
            with pytest.raises(IntegrityError):
                db.flush()
            db.rollback()

            # Re-add baseline rows cleanly after rollback
            claim = Claim(
                claim_ref="SYNTH-2",
                bill={"total_amount": 100},
                genuine_summary={"amounts": "100"},
                data_version="v0-test",
            )
            sess = SessionRecord(
                nickname="TestReviewer",
                team_code="TEST1",
                token_hash="hash-2",
                current_round=1,
            )
            db.add_all([claim, sess])
            db.flush()
            item = SessionItem(
                session_id=sess.id,
                claim_id=claim.id,
                round=1,
                position=1,
                shown_summary={"amounts": "100"},
                planted=None,
            )
            db.add(item)
            db.flush()

            # Unique reviewer_id
            with db.begin_nested():
                db.add(
                    SessionRecord(
                        reviewer_id=sess.reviewer_id,
                        nickname="OtherReviewer",
                        team_code="TEST1",
                        token_hash="hash-3",
                        current_round=1,
                    )
                )
                with pytest.raises(IntegrityError):
                    db.flush()

            # Unique (session_id, round, position)
            with db.begin_nested():
                db.add(
                    SessionItem(
                        session_id=sess.id,
                        claim_id=claim.id,
                        round=1,
                        position=1,
                        shown_summary={"amounts": "100"},
                        planted=None,
                    )
                )
                with pytest.raises(IntegrityError):
                    db.flush()

            # Duplicate event with NULL target rejected via COALESCE index
            db.add(Event(session_item_id=item.id, type="item_shown", t_ms=0, target=None))
            db.flush()
            with db.begin_nested():
                db.add(Event(session_item_id=item.id, type="item_shown", t_ms=0, target=None))
                with pytest.raises(IntegrityError):
                    db.flush()

            # Duplicate event with non-NULL target rejected
            db.add(
                Event(session_item_id=item.id, type="section_opened", t_ms=500, target="amounts")
            )
            db.flush()
            with db.begin_nested():
                db.add(
                    Event(
                        session_item_id=item.id,
                        type="section_opened",
                        t_ms=500,
                        target="amounts",
                    )
                )
                with pytest.raises(IntegrityError):
                    db.flush()

            # approve with flagged_field rejected
            with db.begin_nested():
                db.add(
                    Decision(
                        session_item_id=item.id,
                        decision="approve",
                        flagged_field="amounts",
                        duration_ms=1000,
                    )
                )
                with pytest.raises(IntegrityError):
                    db.flush()

            # Valid decision accepted; second decision for same item rejected
            db.add(
                Decision(
                    session_item_id=item.id,
                    decision="approve",
                    flagged_field=None,
                    duration_ms=1000,
                )
            )
            db.flush()
            with db.begin_nested():
                db.add(
                    Decision(
                        session_item_id=item.id,
                        decision="flag",
                        flagged_field="dates",
                        duration_ms=1500,
                    )
                )
                with pytest.raises(IntegrityError):
                    db.flush()

            db.commit()
    finally:
        engine.dispose()

    command.downgrade(cfg, "base")
    engine = create_db_engine(db_url)
    try:
        tables_after_downgrade = set(inspect(engine).get_table_names())
        assert not (
            {"claims", "sessions", "session_items", "events", "decisions"}
            & tables_after_downgrade
        )
    finally:
        engine.dispose()

    command.upgrade(cfg, "head")


def test_session_item_planted_none_stores_sql_null(tmp_path: Path) -> None:
    db_url = f"sqlite:///{tmp_path / 'null_check.sqlite3'}"
    cfg = _alembic_config(db_url)
    command.upgrade(cfg, "head")

    engine = create_db_engine(db_url)
    try:
        session_factory = create_session_factory(engine)
        with session_factory() as db:
            claim = Claim(
                claim_ref="SYNTH-NULL",
                bill={"total_amount": 100},
                genuine_summary={"amounts": "100"},
                data_version="v0-test",
            )
            sess = SessionRecord(
                nickname="NullCheck",
                team_code=None,
                token_hash="hash-null-check",
                current_round=1,
            )
            db.add_all([claim, sess])
            db.flush()

            item = SessionItem(
                session_id=sess.id,
                claim_id=claim.id,
                round=1,
                position=1,
                shown_summary={"amounts": "100"},
                planted=None,
            )
            db.add(item)
            db.commit()

            found = db.scalar(
                select(SessionItem).where(
                    SessionItem.id == item.id,
                    SessionItem.planted.is_(None),
                )
            )
            assert found is not None
            assert found.id == item.id
            assert found.planted is None
    finally:
        engine.dispose()


def test_alembic_env_loads_database_url_from_dotenv(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    env_py_path = BACKEND_ROOT / "alembic" / "env.py"
    spec = importlib.util.spec_from_file_location("test_alembic_env", env_py_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    dotenv_path = tmp_path / ".env"
    dotenv_path.write_text("DATABASE_URL=postgresql://user:pass@dotenv-host/db\n", encoding="utf-8")

    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert (
        module._get_database_url(None, env_file=dotenv_path)
        == "postgresql+psycopg://user:pass@dotenv-host/db"
    )

    monkeypatch.setenv("DATABASE_URL", "postgres://user:pass@exported-host/db")
    assert (
        module._get_database_url(None, env_file=dotenv_path)
        == "postgresql+psycopg://user:pass@exported-host/db"
    )

    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        module._get_database_url(None, env_file=tmp_path / "missing.env")


def test_alembic_revision_ids_fit_varchar_32() -> None:
    cfg = _alembic_config("sqlite:///:memory:")
    script_dir = ScriptDirectory.from_config(cfg)
    revisions = list(script_dir.walk_revisions())
    assert revisions
    for rev in revisions:
        assert len(rev.revision) <= 32, (
            f"Revision ID {rev.revision!r} is {len(rev.revision)} chars (max 32 for Postgres)"
        )
