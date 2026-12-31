"""Tests for GET /api/v1/health and CORS policy."""

from fastapi.testclient import TestClient

from app.schemas import HealthResponse


def test_health_returns_200_matching_schema(client: TestClient) -> None:
    response = client.get("/api/v1/health")

    assert response.status_code == 200
    body = response.json()
    parsed = HealthResponse.model_validate(body)
    assert parsed.status == "ok"
    assert parsed.version == "0.1.0"
    assert set(body.keys()) == {"status", "version"}


def test_cors_allows_configured_origin_only(client: TestClient) -> None:
    allowed = client.get("/api/v1/health", headers={"Origin": "http://allowed.test"})
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "http://allowed.test"
    assert allowed.headers.get("access-control-allow-origin") != "*"

    disallowed = client.get("/api/v1/health", headers={"Origin": "http://evil.test"})
    assert disallowed.status_code == 200
    assert "access-control-allow-origin" not in disallowed.headers
