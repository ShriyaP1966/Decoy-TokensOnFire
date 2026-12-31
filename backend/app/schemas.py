"""Pydantic schemas aligned with contract/openapi.yaml (v0.2.0)."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Section = Literal["patient", "dates", "amounts", "exclusions"]
ErrorType = Literal[
    "swapped_digits",
    "wrong_date",
    "missing_exclusion",
    "wrong_patient_detail",
]
EventType = Literal[
    "item_shown",
    "bill_opened",
    "section_opened",
    "summary_scrolled",
    "decision_made",
]
DecisionKind = Literal["approve", "flag"]
Outcome = Literal[
    "caught",
    "missed",
    "wrong_reason",
    "false_alarm",
    "correct_approval",
]


class ErrorResponse(BaseModel):
    """Standard error payload returned for all error responses."""

    model_config = ConfigDict(extra="forbid")

    code: str
    message: str


class HealthResponse(BaseModel):
    """Response payload for GET /api/v1/health."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok"]
    version: str


class Patient(BaseModel):
    """Patient metadata on a claim bill."""

    model_config = ConfigDict(extra="forbid")

    name: str
    age: int = Field(ge=0, le=120)
    gender: str


class LineItem(BaseModel):
    """Single itemized charge in whole rupees."""

    model_config = ConfigDict(extra="forbid")

    label: str
    amount: int = Field(ge=0)


class Bill(BaseModel):
    """Source insurance claim bill."""

    model_config = ConfigDict(extra="forbid")

    claim_ref: str
    hospital: str
    patient: Patient
    admission_date: str
    discharge_date: str
    diagnosis: str
    line_items: list[LineItem]
    total_amount: int = Field(ge=0)
    exclusions: list[str]


class Summary(BaseModel):
    """AI-written summary sections (never indicates whether an error is planted)."""

    model_config = ConfigDict(extra="forbid")

    patient: str
    dates: str
    amounts: str
    exclusions: str
    recommendation: str


class Planted(BaseModel):
    """Planted error metadata (only sent after a round ends or challenge is answered)."""

    model_config = ConfigDict(extra="forbid")

    field: Section
    error_type: ErrorType
    difficulty: int = Field(ge=1, le=3)
    true_value: str
    shown_value: str


class Challenge(BaseModel):
    """Response payload for GET /api/v1/challenge."""

    model_config = ConfigDict(extra="forbid")

    challenge_id: str
    bill: Bill
    summary: Summary


class ChallengeAnswerRequest(BaseModel):
    """Request payload for POST /api/v1/challenge/answer."""

    model_config = ConfigDict(extra="forbid")

    challenge_id: str
    decision: DecisionKind


class ChallengeAnswer(BaseModel):
    """Response payload for POST /api/v1/challenge/answer."""

    model_config = ConfigDict(extra="forbid")

    correct: bool
    planted: Planted | None


class SessionRequest(BaseModel):
    """Request payload for POST /api/v1/sessions."""

    model_config = ConfigDict(extra="forbid")

    nickname: str = Field(min_length=1, max_length=20)
    team_code: str | None = Field(default=None, pattern=r"^[A-Z0-9]{4,12}$")

    @field_validator("nickname", mode="before")
    @classmethod
    def _trim_nickname(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class Session(BaseModel):
    """Response payload for POST /api/v1/sessions (token is sent once)."""

    model_config = ConfigDict(extra="forbid")

    session_id: str
    token: str
    round: Literal[1, 2]
    total: int = Field(ge=1)


class ReviewItem(BaseModel):
    """Active claim item sent to the reviewer. Never contains planted-error fields."""

    model_config = ConfigDict(extra="forbid")

    item_id: str
    position: int = Field(ge=1)
    total: int = Field(ge=1)
    round: Literal[1, 2]
    bill: Bill
    summary: Summary


class NextItem(BaseModel):
    """Response payload for GET /api/v1/sessions/{id}/next."""

    model_config = ConfigDict(extra="forbid")

    round: Literal[1, 2]
    done: bool
    item: ReviewItem | None

    @model_validator(mode="after")
    def _item_matches_done(self) -> "NextItem":
        if self.done and self.item is not None:
            raise ValueError("item must be null when done is true.")
        if not self.done and self.item is None:
            raise ValueError("item must be present when done is false.")
        return self


class ReviewEvent(BaseModel):
    """Single behavioral event captured during review."""

    model_config = ConfigDict(extra="forbid")

    type: EventType
    t_ms: int = Field(ge=0)
    target: Section | None = None


class EventBatch(BaseModel):
    """Request payload for POST /api/v1/sessions/{id}/events."""

    model_config = ConfigDict(extra="forbid")

    item_id: str
    events: list[ReviewEvent] = Field(min_length=1, max_length=100)


class EventsAccepted(BaseModel):
    """Response payload for POST /api/v1/sessions/{id}/events."""

    model_config = ConfigDict(extra="forbid")

    accepted: int = Field(ge=0)


class ApproveDecisionRequest(BaseModel):
    """Approve decision request (flagged_field is disallowed)."""

    model_config = ConfigDict(extra="forbid")

    item_id: str
    decision: Literal["approve"]
    duration_ms: int = Field(ge=0)


class FlagDecisionRequest(BaseModel):
    """Flag decision request (flagged_field is required)."""

    model_config = ConfigDict(extra="forbid")

    item_id: str
    decision: Literal["flag"]
    flagged_field: Section
    duration_ms: int = Field(ge=0)


DecisionRequest = Annotated[
    ApproveDecisionRequest | FlagDecisionRequest,
    Field(discriminator="decision"),
]


class DecisionRecorded(BaseModel):
    """Response payload for POST /api/v1/sessions/{id}/decisions."""

    model_config = ConfigDict(extra="forbid")

    recorded: bool
    remaining: int = Field(ge=0)
