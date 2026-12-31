"""Tests confirming all error responses use the contract Error shape."""

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.schemas import ErrorResponse


def _assert_error_shape(payload: object, expected_code: str) -> None:
    assert isinstance(payload, dict)
    assert "detail" not in payload
    parsed = ErrorResponse.model_validate(payload)
    assert parsed.code == expected_code
    assert parsed.message


def test_unknown_route_returns_contract_404(client: TestClient) -> None:
    response = client.get("/api/v1/does-not-exist")

    assert response.status_code == 404
    _assert_error_shape(response.json(), "not_found")


def test_wrong_method_returns_contract_405(client: TestClient) -> None:
    response = client.post("/api/v1/health")

    assert response.status_code == 405
    _assert_error_shape(response.json(), "method_not_allowed")


def test_validation_error_returns_contract_422(test_settings: Settings) -> None:
    test_app: FastAPI = create_app(test_settings)

    @test_app.get("/api/v1/_test/validate/{count}")
    def _validate(count: int) -> dict[str, int]:
        return {"count": count}

    with TestClient(test_app) as test_client:
        response = test_client.get("/api/v1/_test/validate/not-an-int")

    assert response.status_code == 422
    _assert_error_shape(response.json(), "validation_failed")


def test_http_exception_preserves_headers_and_contract_shape(test_settings: Settings) -> None:
    test_app: FastAPI = create_app(test_settings)

    @test_app.get("/api/v1/_test/rate-limit")
    def _rate_limit() -> None:
        raise HTTPException(
            status_code=429,
            detail="Internal detail should not leak",
            headers={"Retry-After": "12"},
        )

    with TestClient(test_app) as test_client:
        response = test_client.get("/api/v1/_test/rate-limit")

    assert response.status_code == 429
    assert response.headers.get("retry-after") == "12"
    body = response.json()
    _assert_error_shape(body, "too_many_requests")
    assert "Internal detail" not in body["message"]


def test_unexpected_exception_returns_safe_500(test_settings: Settings) -> None:
    test_app: FastAPI = create_app(test_settings)

    @test_app.get("/api/v1/_test/boom")
    def _boom() -> None:
        raise RuntimeError("SELECT * FROM secrets WHERE token='supersecret'")

    with TestClient(test_app, raise_server_exceptions=False) as test_client:
        response = test_client.get("/api/v1/_test/boom")

    assert response.status_code == 500
    body = response.json()
    _assert_error_shape(body, "internal_error")
    assert "SELECT" not in body["message"]
    assert "supersecret" not in body["message"]
    assert "Traceback" not in body["message"]
