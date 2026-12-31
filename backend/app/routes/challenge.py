"""Stateless, repeatable homepage 5-second challenge routes."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.engine_adapter import plant
from app.models import Claim
from app.schemas import (
    Bill,
    Challenge,
    ChallengeAnswer,
    ChallengeAnswerRequest,
    ErrorType,
    Planted,
    Summary,
)

router = APIRouter()

_CHALLENGE_PREFIX = "ch-"
_CHALLENGE_ERROR_TYPE: ErrorType = "swapped_digits"
_CHALLENGE_DIFFICULTY = 1
_CHALLENGE_SEED = 0


def _build_challenge_id(claim_ref: str) -> str:
    return f"{_CHALLENGE_PREFIX}{claim_ref}"


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=404,
        detail={"code": "not_found", "message": "Not found"},
    )


def _plant_challenge(claim: Claim) -> tuple[dict[str, Any], dict[str, Any]]:
    claim_input = {**claim.bill, "genuine_summary": claim.genuine_summary}
    return plant(
        claim_input,
        _CHALLENGE_ERROR_TYPE,
        _CHALLENGE_DIFFICULTY,
        _CHALLENGE_SEED,
    )


def get_challenge_claim_id(db: Session) -> str | None:
    """Return the claim ID reserved for the homepage challenge (excluded from rounds)."""
    return db.scalar(select(Claim.id).order_by(Claim.claim_ref.asc()).limit(1))


@router.get("/challenge", response_model=Challenge, operation_id="getChallenge")
def get_challenge(db: Session = Depends(get_db)) -> Challenge:  # noqa: B008
    """Return the repeatable homepage 5-second challenge (zero planted fields)."""
    challenge_claim_id = get_challenge_claim_id(db)
    if challenge_claim_id is None:
        raise _not_found()
    claim = db.get(Claim, challenge_claim_id)
    if claim is None:
        raise _not_found()

    shown_summary, _planted = _plant_challenge(claim)
    return Challenge(
        challenge_id=_build_challenge_id(claim.claim_ref),
        bill=Bill.model_validate(claim.bill),
        summary=Summary.model_validate(shown_summary),
    )


@router.post(
    "/challenge/answer",
    response_model=ChallengeAnswer,
    operation_id="answerChallenge",
)
def answer_challenge(
    payload: ChallengeAnswerRequest,
    db: Annotated[Session, Depends(get_db)],
) -> ChallengeAnswer:
    """Check the homepage challenge answer. Stateless and always repeatable."""
    if not payload.challenge_id.startswith(_CHALLENGE_PREFIX):
        raise _not_found()

    claim_ref = payload.challenge_id.removeprefix(_CHALLENGE_PREFIX)
    claim = db.scalar(select(Claim).where(Claim.claim_ref == claim_ref))
    if claim is None:
        raise _not_found()

    _shown_summary, planted = _plant_challenge(claim)
    return ChallengeAnswer(
        correct=(payload.decision == "flag"),
        planted=Planted.model_validate(planted),
    )
