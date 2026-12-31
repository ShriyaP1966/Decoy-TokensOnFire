"""SQLAlchemy 2 engine, session factory, and startup retry helpers."""

import logging
import time
from collections.abc import Callable, Generator
from typing import Any

from fastapi import Request
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    """Shared declarative base for all ORM models."""


def normalize_database_url(database_url: str) -> str:
    """Normalize postgres:// and postgresql:// URLs to use psycopg v3."""
    cleaned = database_url.strip()
    if not cleaned:
        raise ValueError("DATABASE_URL must not be empty.")
    if cleaned.startswith("postgres://"):
        return "postgresql+psycopg://" + cleaned.removeprefix("postgres://")
    if cleaned.startswith("postgresql://"):
        return "postgresql+psycopg://" + cleaned.removeprefix("postgresql://")
    return cleaned


def _enable_sqlite_foreign_keys(dbapi_connection: Any, _connection_record: Any) -> None:
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
    finally:
        cursor.close()


def create_db_engine(database_url: str) -> Engine:
    """Create a SQLAlchemy 2 engine with pool_pre_ping enabled."""
    normalized = normalize_database_url(database_url)
    parsed = make_url(normalized)
    kwargs: dict[str, Any] = {"pool_pre_ping": True}

    if parsed.get_backend_name() == "sqlite":
        kwargs["connect_args"] = {"check_same_thread": False, "timeout": 30}
        if parsed.database in (None, "", ":memory:"):
            kwargs["poolclass"] = StaticPool

    engine = create_engine(normalized, **kwargs)
    if parsed.get_backend_name() == "sqlite":
        event.listen(engine, "connect", _enable_sqlite_foreign_keys)
    return engine


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    """Create a session factory bound to the given engine."""
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def connect_with_retry(
    engine: Engine,
    *,
    max_attempts: int = 5,
    base_delay_seconds: float = 1.0,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> None:
    """Verify database connectivity with exponential backoff for cold starts."""
    if max_attempts < 1:
        raise ValueError("max_attempts must be at least 1.")

    for attempt in range(1, max_attempts + 1):
        try:
            with engine.connect() as connection:
                connection.execute(text("SELECT 1"))
            return
        except OperationalError as exc:
            logger.warning(
                "Database connection attempt %d/%d failed (%s).",
                attempt,
                max_attempts,
                type(exc).__name__,
            )
            if attempt == max_attempts:
                raise RuntimeError(
                    f"Database connection failed after {max_attempts} attempts."
                ) from None
            sleep_fn(base_delay_seconds * (2 ** (attempt - 1)))


def get_db(request: Request) -> Generator[Session, None, None]:
    """FastAPI dependency yielding a database session from app state."""
    session_factory: sessionmaker[Session] = request.app.state.session_factory
    with session_factory() as session:
        yield session
