"""Environment-backed configuration with fail-fast validation."""

from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, ValidationError, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class ConfigError(ValueError):
    """Raised when required environment variables are missing or invalid."""


def _parse_cors_origins(raw: object) -> list[str]:
    if isinstance(raw, str):
        candidates = [part.strip() for part in raw.split(",") if part.strip()]
    elif isinstance(raw, list):
        candidates = [str(part).strip() for part in raw if str(part).strip()]
    else:
        raise ValueError("CORS_ORIGINS must be a comma-separated list of explicit origins.")

    if not candidates:
        raise ValueError("CORS_ORIGINS must include at least one explicit origin.")

    validated: list[str] = []
    for origin in candidates:
        if "*" in origin:
            raise ValueError("CORS_ORIGINS must not contain '*' or wildcard origins.")
        parsed = urlsplit(origin)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(
                "Each CORS_ORIGINS entry must be an explicit http(s) origin (scheme + host[:port])."
            )
        if parsed.path or parsed.query or parsed.fragment:
            raise ValueError(
                "Each CORS_ORIGINS entry must be an origin only "
                "(no trailing slash, path, or query)."
            )
        validated.append(origin)
    return validated


class Settings(BaseSettings):
    """Application settings loaded strictly from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
        str_strip_whitespace=True,
    )

    database_url: str = Field(validation_alias="DATABASE_URL")
    cors_origins: Annotated[list[str], NoDecode] = Field(validation_alias="CORS_ORIGINS")
    admin_key: str = Field(validation_alias="ADMIN_KEY")
    token_hash_secret: str = Field(validation_alias="TOKEN_HASH_SECRET")
    app_env: Literal["development", "production"] = Field(validation_alias="APP_ENV")
    rate_limit_requests: int = Field(default=600, ge=1, validation_alias="RATE_LIMIT_REQUESTS")
    rate_limit_window_seconds: int = Field(
        default=60,
        ge=1,
        validation_alias="RATE_LIMIT_WINDOW_SECONDS",
    )
    client_ip_header: str | None = Field(default=None, validation_alias="CLIENT_IP_HEADER")

    @field_validator("client_ip_header", mode="before")
    @classmethod
    def _normalize_client_ip_header(cls, value: object) -> str | None:
        if value is None:
            return None
        if isinstance(value, str):
            cleaned = value.strip()
            return cleaned or None
        raise ValueError("CLIENT_IP_HEADER must be a header name string.")

    @field_validator("database_url", "admin_key", "token_hash_secret")
    @classmethod
    def _require_non_blank(cls, value: str) -> str:
        if not value:
            raise ValueError("must not be empty.")
        return value

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _validate_cors_origins(cls, value: object) -> list[str]:
        return _parse_cors_origins(value)


def format_validation_error(exc: ValidationError) -> str:
    """Format Pydantic settings errors with variable names and no secret values."""
    problems: list[str] = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", ())) or "settings"
        err_type = err.get("type", "")
        if err_type == "missing":
            problems.append(f"{loc}: required environment variable is missing")
        elif err_type == "literal_error":
            problems.append(f"{loc}: must be 'development' or 'production'")
        else:
            msg = str(err.get("msg", "invalid value")).removeprefix("Value error, ")
            problems.append(f"{loc}: {msg}")
    return "Invalid backend configuration: " + "; ".join(problems)


def load_settings() -> Settings:
    """Load and validate application settings, failing fast with a clear error."""
    try:
        return Settings()
    except ValidationError as exc:
        raise ConfigError(format_validation_error(exc)) from None
