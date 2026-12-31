"""Pure ASGI middlewares for max request body size and per-IP rate limiting."""

import ipaddress
import math
import threading
import time
from collections import deque
from collections.abc import Callable

from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.schemas import ErrorResponse

DEFAULT_MAX_BODY_BYTES = 64 * 1024
_PRUNE_THRESHOLD = 1024


def _error_response(
    status_code: int,
    code: str,
    message: str,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    payload = ErrorResponse(code=code, message=message).model_dump()
    return JSONResponse(status_code=status_code, content=payload, headers=headers)


def _get_header(scope: Scope, name: bytes) -> bytes | None:
    for header_name, header_value in scope.get("headers", ()):
        if header_name.lower() == name:
            return bytes(header_value)
    return None


class MaxBodySizeMiddleware:
    """Reject HTTP request bodies exceeding max_bytes with 413 payload_too_large."""

    def __init__(self, app: ASGIApp, max_bytes: int = DEFAULT_MAX_BODY_BYTES) -> None:
        if max_bytes < 1:
            raise ValueError("max_bytes must be at least 1.")
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope.get("method", "").upper()
        if method in ("GET", "HEAD", "OPTIONS"):
            await self.app(scope, receive, send)
            return

        raw_length = _get_header(scope, b"content-length")
        if raw_length is not None:
            try:
                content_length = int(raw_length.decode("ascii").strip())
            except (UnicodeDecodeError, ValueError):
                response = _error_response(400, "bad_request", "Invalid Content-Length header")
                await response(scope, receive, send)
                return
            if content_length < 0:
                response = _error_response(400, "bad_request", "Invalid Content-Length header")
                await response(scope, receive, send)
                return
            if content_length > self.max_bytes:
                response = _error_response(413, "payload_too_large", "Request body too large")
                await response(scope, receive, send)
                return

        # Read body up to max_bytes + 1 so chunked transfers cannot bypass Content-Length.
        chunks: list[bytes] = []
        total = 0
        more_body = True
        while more_body:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = bytes(message.get("body", b""))
            total += len(chunk)
            if total > self.max_bytes:
                response = _error_response(413, "payload_too_large", "Request body too large")
                await response(scope, receive, send)
                return
            chunks.append(chunk)
            more_body = bool(message.get("more_body", False))

        full_body = b"".join(chunks)
        sent = False

        async def replay_receive() -> Message:
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": full_body, "more_body": False}
            return await receive()

        await self.app(scope, replay_receive, send)


class RateLimitMiddleware:
    """Thread-safe in-memory sliding-window per-IP rate limiter.

    Exempts GET /api/v1/health and OPTIONS preflight requests.
    Returns 429 with contract Error JSON and integer Retry-After header in seconds.
    """

    def __init__(
        self,
        app: ASGIApp,
        *,
        max_requests: int = 600,
        window_seconds: int = 60,
        client_ip_header: str | None = None,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if max_requests < 1:
            raise ValueError("max_requests must be at least 1.")
        if window_seconds < 1:
            raise ValueError("window_seconds must be at least 1.")
        self.app = app
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        header_name = client_ip_header.strip().lower() if client_ip_header else ""
        self._client_ip_header: bytes | None = (
            header_name.encode("ascii") if header_name else None
        )
        self.clock = clock if clock is not None else time.monotonic
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def _is_exempt(self, scope: Scope) -> bool:
        method = str(scope.get("method", "")).upper()
        if method == "OPTIONS":
            return True
        path = str(scope.get("path", ""))
        return method == "GET" and path == "/api/v1/health"

    def _client_key(self, scope: Scope) -> str:
        if self._client_ip_header is not None:
            raw_header = _get_header(scope, self._client_ip_header)
            if raw_header is not None:
                try:
                    candidate = raw_header.decode("ascii").strip()
                    return str(ipaddress.ip_address(candidate))
                except (UnicodeDecodeError, ValueError):
                    pass
        client = scope.get("client")
        if client and isinstance(client[0], str) and client[0]:
            return client[0]
        return "unknown"

    def _check_limit(self, key: str) -> int | None:
        now = self.clock()
        cutoff = now - self.window_seconds

        with self._lock:
            if len(self._buckets) >= _PRUNE_THRESHOLD:
                stale_keys = [
                    bucket_key
                    for bucket_key, timestamps in self._buckets.items()
                    if not timestamps or timestamps[-1] <= cutoff
                ]
                for bucket_key in stale_keys:
                    del self._buckets[bucket_key]

            bucket = self._buckets.get(key)
            if bucket is None:
                bucket = deque()
                self._buckets[key] = bucket

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= self.max_requests:
                wait_seconds = self.window_seconds - (now - bucket[0])
                return max(1, math.ceil(wait_seconds))

            bucket.append(now)
            return None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or self._is_exempt(scope):
            await self.app(scope, receive, send)
            return

        retry_after = self._check_limit(self._client_key(scope))
        if retry_after is not None:
            response = _error_response(
                429,
                "too_many_requests",
                "Too many requests",
                headers={"Retry-After": str(retry_after)},
            )
            await response(scope, receive, send)
            return

        await self.app(scope, receive, send)
