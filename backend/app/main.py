"""FastAPI application factory, CORS setup, and contract-aligned error handlers."""

import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import APP_VERSION
from app.config import Settings, load_settings
from app.db import connect_with_retry, create_db_engine, create_session_factory
from app.middleware import DEFAULT_MAX_BODY_BYTES, MaxBodySizeMiddleware, RateLimitMiddleware
from app.routes.challenge import router as challenge_router
from app.routes.export import router as export_router
from app.routes.health import router as health_router
from app.routes.pairs import router as pairs_router
from app.routes.results import router as results_router
from app.routes.sessions import router as sessions_router
from app.schemas import ErrorResponse

logger = logging.getLogger(__name__)

_HTTP_ERROR_MAP: dict[int, tuple[str, str]] = {
    400: ("bad_request", "Bad request"),
    401: ("missing_or_wrong_token", "Missing or wrong token"),
    403: ("forbidden", "Forbidden"),
    404: ("not_found", "Not found"),
    405: ("method_not_allowed", "Method not allowed"),
    409: ("invalid_round_state", "Not allowed at this point in the round"),
    413: ("payload_too_large", "Request body too large"),
    422: ("validation_failed", "Validation failed"),
    429: ("too_many_requests", "Too many requests"),
}


def _error_json_response(
    status_code: int,
    code: str,
    message: str,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    payload = ErrorResponse(code=code, message=message).model_dump()
    return JSONResponse(status_code=status_code, content=payload, headers=headers)


def _http_error_details(exc: StarletteHTTPException) -> tuple[str, str]:
    detail = exc.detail
    if isinstance(detail, dict):
        raw_code = detail.get("code")
        raw_message = detail.get("message")
        if isinstance(raw_code, str) and isinstance(raw_message, str):
            return raw_code, raw_message

    if exc.status_code in _HTTP_ERROR_MAP:
        return _HTTP_ERROR_MAP[exc.status_code]
    if exc.status_code >= 500:
        return "internal_error", "Internal server error"
    return "http_error", "Request failed"


def _register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request,
        exc: StarletteHTTPException,
    ) -> JSONResponse:
        code, message = _http_error_details(exc)
        headers = dict(exc.headers) if exc.headers else None
        return _error_json_response(exc.status_code, code, message, headers=headers)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request,
        _exc: RequestValidationError,
    ) -> JSONResponse:
        return _error_json_response(422, "validation_failed", "Validation failed")

    @app.exception_handler(Exception)
    async def handle_unexpected_error(
        _request: Request,
        exc: Exception,
    ) -> JSONResponse:
        logger.error("Unhandled server error (%s).", type(exc).__name__)
        return _error_json_response(500, "internal_error", "Internal server error")


def create_app(
    settings: Settings | None = None,
    *,
    rate_limit_requests: int | None = None,
    rate_limit_window_seconds: int | None = None,
    client_ip_header: str | None = None,
    max_body_bytes: int = DEFAULT_MAX_BODY_BYTES,
    rate_limit_clock: Callable[[], float] | None = None,
) -> FastAPI:
    """Create and configure the Decoy FastAPI application."""
    resolved_settings = settings if settings is not None else load_settings()
    engine = create_db_engine(resolved_settings.database_url)
    session_factory = create_session_factory(engine)
    limit_requests = (
        rate_limit_requests
        if rate_limit_requests is not None
        else resolved_settings.rate_limit_requests
    )
    limit_window = (
        rate_limit_window_seconds
        if rate_limit_window_seconds is not None
        else resolved_settings.rate_limit_window_seconds
    )
    ip_header = (
        client_ip_header
        if client_ip_header is not None
        else resolved_settings.client_ip_header
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        connect_with_retry(engine)
        try:
            yield
        finally:
            engine.dispose()

    is_production = resolved_settings.app_env == "production"
    app = FastAPI(
        title="Decoy API",
        version=APP_VERSION,
        lifespan=lifespan,
        docs_url=None if is_production else "/docs",
        redoc_url=None if is_production else "/redoc",
        openapi_url=None if is_production else "/openapi.json",
    )
    app.state.settings = resolved_settings
    app.state.engine = engine
    app.state.session_factory = session_factory

    # Middleware runs last-added outermost: CORS -> RateLimit -> MaxBodySize -> routes.
    app.add_middleware(MaxBodySizeMiddleware, max_bytes=max_body_bytes)
    app.add_middleware(
        RateLimitMiddleware,
        max_requests=limit_requests,
        window_seconds=limit_window,
        client_ip_header=ip_header,
        clock=rate_limit_clock,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "X-Session-Token", "X-Admin-Key"],
        expose_headers=["Retry-After"],
    )

    _register_error_handlers(app)

    api_v1 = APIRouter(prefix="/api/v1")
    api_v1.include_router(health_router)
    api_v1.include_router(challenge_router)
    api_v1.include_router(sessions_router)
    api_v1.include_router(results_router)
    api_v1.include_router(pairs_router)
    api_v1.include_router(export_router)
    app.include_router(api_v1)

    return app


app = create_app()
