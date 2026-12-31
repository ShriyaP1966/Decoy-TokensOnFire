"""Idempotent claim importer validating every claim with engine_adapter.check()."""

import argparse
import json
import sys
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import load_settings
from app.db import create_db_engine, create_session_factory
from app.engine_adapter import check
from app.models import Claim

DEV_FIXTURE_PATH = Path(__file__).resolve().parent / "dev_claims.json"


def load_claims_file(path: Path) -> list[dict[str, Any]]:
    """Read and minimally validate a claims JSON array file."""
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError("Claims JSON file must contain a top-level array.")
    return [dict(item) for item in data]


def import_claims(db: Session, rows: list[dict[str, Any]]) -> tuple[int, int]:
    """Validate and idempotently insert claims into the database.

    Returns `(inserted_count, skipped_count)`.
    """
    inserted = 0
    skipped = 0

    for row in rows:
        bill = row["bill"]
        genuine_summary = row["genuine_summary"]
        claim_ref = str(row.get("claim_ref") or bill["claim_ref"])
        data_version = str(row.get("data_version") or "imported-v1")

        problems = check(bill, genuine_summary)
        if problems:
            raise ValueError(f"Claim {claim_ref} failed check(): {'; '.join(problems)}")

        existing = db.scalar(select(Claim).where(Claim.claim_ref == claim_ref))
        if existing is not None:
            skipped += 1
            continue

        db.add(
            Claim(
                id=str(uuid.uuid4()),
                claim_ref=claim_ref,
                bill=bill,
                genuine_summary=genuine_summary,
                data_version=data_version,
            )
        )
        inserted += 1

    db.commit()
    return inserted, skipped


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Idempotently import Decoy claims.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("path", nargs="?", type=Path, help="Path to claims JSON file.")
    group.add_argument(
        "--dev",
        action="store_true",
        help="Load the synthetic 10-claim dev fixture (only allowed when APP_ENV=development).",
    )
    args = parser.parse_args(argv)

    settings = load_settings()
    if args.dev:
        if settings.app_env != "development":
            print(
                "Refusing to load dev_claims.json outside APP_ENV=development.",
                file=sys.stderr,
            )
            return 1
        target_path = DEV_FIXTURE_PATH
    else:
        assert args.path is not None
        target_path = args.path

    rows = load_claims_file(target_path)
    engine = create_db_engine(settings.database_url)
    try:
        session_factory = create_session_factory(engine)
        with session_factory() as db:
            inserted, skipped = import_claims(db, rows)
    finally:
        engine.dispose()

    print(f"Imported claims: inserted={inserted}, skipped={skipped}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
