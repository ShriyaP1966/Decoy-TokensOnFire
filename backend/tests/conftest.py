"""Shared pytest configuration and fixtures (no live DB or engine/ required)."""

import os
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "sqlite:///:memory:")
os.environ.setdefault("CORS_ORIGINS", "http://test.local")
os.environ.setdefault("ADMIN_KEY", "test-admin-key")
os.environ.setdefault("TOKEN_HASH_SECRET", "test-token-hash-secret")
os.environ.setdefault("APP_ENV", "development")

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture
def test_settings() -> Settings:
    """Return isolated Settings backed by in-memory SQLite."""
    return Settings(
        DATABASE_URL="sqlite:///:memory:",
        CORS_ORIGINS=["http://allowed.test", "https://second.test"],
        ADMIN_KEY="test-admin-key",
        TOKEN_HASH_SECRET="test-token-hash-secret",
        APP_ENV="development",
    )


@pytest.fixture
def app(test_settings: Settings) -> FastAPI:
    """Create a fresh FastAPI app instance per test."""
    return create_app(test_settings)


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    """Yield a TestClient running the full app lifespan."""
    with TestClient(app) as test_client:
        yield test_client
