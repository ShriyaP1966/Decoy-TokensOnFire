"""Tests for environment configuration and fail-fast startup validation."""

from pathlib import Path

import pytest

from app.config import ConfigError, load_settings
from app.main import create_app

REQUIRED_ENV = {
    "DATABASE_URL": "sqlite:///:memory:",
    "CORS_ORIGINS": "http://one.test, https://two.test:8443",
    "ADMIN_KEY": "test-admin-key-secret",
    "TOKEN_HASH_SECRET": "test-token-hash-secret",
    "APP_ENV": "production",
}


def _set_valid_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.chdir(tmp_path)
    for key, value in REQUIRED_ENV.items():
        monkeypatch.setenv(key, value)


def test_load_settings_parses_comma_separated_cors(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    _set_valid_env(monkeypatch, tmp_path)

    settings = load_settings()

    assert settings.database_url == "sqlite:///:memory:"
    assert settings.cors_origins == ["http://one.test", "https://two.test:8443"]
    assert settings.app_env == "production"


@pytest.mark.parametrize("missing_var", list(REQUIRED_ENV.keys()))
def test_missing_required_env_var_fails_clearly(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    missing_var: str,
) -> None:
    _set_valid_env(monkeypatch, tmp_path)
    monkeypatch.delenv(missing_var)

    with pytest.raises(ConfigError) as exc_info:
        create_app()

    message = str(exc_info.value)
    assert missing_var in message
    assert "required environment variable is missing" in message
    assert REQUIRED_ENV["ADMIN_KEY"] not in message
    assert REQUIRED_ENV["TOKEN_HASH_SECRET"] not in message


@pytest.mark.parametrize(
    "bad_origins",
    [
        "*",
        "http://one.test, *",
        "https://*.example.test",
        "   ",
        "not-a-url",
        "http://one.test/path",
    ],
)
def test_invalid_cors_origins_fails_clearly(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    bad_origins: str,
) -> None:
    _set_valid_env(monkeypatch, tmp_path)
    monkeypatch.setenv("CORS_ORIGINS", bad_origins)

    with pytest.raises(ConfigError) as exc_info:
        load_settings()

    assert "CORS_ORIGINS" in str(exc_info.value)


def test_invalid_app_env_fails_clearly(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    _set_valid_env(monkeypatch, tmp_path)
    monkeypatch.setenv("APP_ENV", "staging")

    with pytest.raises(ConfigError) as exc_info:
        load_settings()

    message = str(exc_info.value)
    assert "APP_ENV" in message
    assert "development" in message
    assert "production" in message


def test_blank_secret_fails_clearly_without_echoing_other_secrets(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    _set_valid_env(monkeypatch, tmp_path)
    monkeypatch.setenv("ADMIN_KEY", "   ")

    with pytest.raises(ConfigError) as exc_info:
        load_settings()

    message = str(exc_info.value)
    assert "ADMIN_KEY" in message
    assert REQUIRED_ENV["TOKEN_HASH_SECRET"] not in message
