"""Session token generation, HMAC-SHA256 hashing, and auth dependency."""

import hashlib
import hmac
import secrets
from typing import Annotated

from fastapi import Depends, Header, HTTPException, Path, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.db import get_db
from app.models import SessionRecord


def generate_session_token() -> str:
    """Generate a high-entropy random session token (returned once to the client)."""
    return secrets.token_urlsafe(32)


def hash_session_token(token: str, secret: str) -> str:
    """Compute the HMAC-SHA256 hex digest of a session token."""
    return hmac.new(
        secret.encode("utf-8"),
        token.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail={"code": "missing_or_wrong_token", "message": "Missing or wrong token"},
    )


def get_authenticated_session(
    request: Request,
    session_id: Annotated[str, Path(alias="id")],
    x_session_token: Annotated[str | None, Header(alias="X-Session-Token")] = None,
    db: Annotated[Session, Depends(get_db)] = ...,  # type: ignore[assignment]
) -> SessionRecord:
    """Validate X-Session-Token against the DB hash and confirm it matches path {id}."""
    if not x_session_token or not x_session_token.strip():
        raise _unauthorized()

    settings: Settings = request.app.state.settings
    computed_hash = hash_session_token(x_session_token.strip(), settings.token_hash_secret)

    record = db.scalar(select(SessionRecord).where(SessionRecord.token_hash == computed_hash))
    if record is None:
        raise _unauthorized()
    if not hmac.compare_digest(record.token_hash, computed_hash):
        raise _unauthorized()
    if not hmac.compare_digest(record.id, session_id):
        raise _unauthorized()

    return record
