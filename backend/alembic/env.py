"""Alembic migration environment reading DATABASE_URL from env or backend/.env."""

import os
from logging.config import fileConfig
from pathlib import Path

from alembic import context
from dotenv import dotenv_values

from app import models  # noqa: F401
from app.db import Base, create_db_engine, normalize_database_url

BACKEND_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"

target_metadata = Base.metadata


def _get_database_url(
    configured_url: str | None = None,
    env_file: Path = BACKEND_ENV_FILE,
) -> str:
    if configured_url and configured_url.strip():
        return normalize_database_url(configured_url)

    env_url = os.environ.get("DATABASE_URL", "").strip()
    if env_url:
        return normalize_database_url(env_url)

    if env_file.is_file():
        values = dotenv_values(env_file)
        dotenv_url = (values.get("DATABASE_URL") or "").strip()
        if dotenv_url:
            return normalize_database_url(dotenv_url)

    raise RuntimeError(
        "DATABASE_URL must be set in the environment or backend/.env to run Alembic migrations."
    )


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    config = context.config
    url = _get_database_url(config.get_main_option("sqlalchemy.url"))
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    config = context.config
    engine = create_db_engine(_get_database_url(config.get_main_option("sqlalchemy.url")))

    try:
        with engine.connect() as connection:
            context.configure(
                connection=connection,
                target_metadata=target_metadata,
                compare_type=True,
            )

            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()


if __name__ == "env_py" or hasattr(context, "config"):
    _config = context.config
    if _config.config_file_name is not None:
        fileConfig(_config.config_file_name)
    if context.is_offline_mode():
        run_migrations_offline()
    else:
        run_migrations_online()
