"""Health check route."""

from fastapi import APIRouter

from app import APP_VERSION
from app.schemas import HealthResponse

router = APIRouter()


@router.get("/health", response_model=HealthResponse, operation_id="getHealth")
def get_health() -> HealthResponse:
    """Return server liveness status matching the Health schema."""
    return HealthResponse(status="ok", version=APP_VERSION)
