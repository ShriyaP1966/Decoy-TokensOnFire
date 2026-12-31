# Decoy Backend

FastAPI backend skeleton for Decoy, built with Python 3.12+, SQLAlchemy 2, Alembic, psycopg v3, and Pydantic v2.

## Prerequisites

- Python 3.12+
- [`uv`](https://docs.astral.sh/uv/)
- A PostgreSQL database (for example, Neon) for running the server. Unit tests run locally against SQLite and do not need a live PostgreSQL instance.

## Local setup

```bash
cd backend
cp .env.example .env
# Fill in all 5 variables in .env (never commit .env).
uv sync
```

Required environment variables (startup fails fast if any are missing or invalid):

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL (`postgres://` and `postgresql://` are normalized to `postgresql+psycopg://`). |
| `CORS_ORIGINS` | Comma-separated list of explicit `http(s)` origins. `*` and wildcards are rejected. |
| `ADMIN_KEY` | Secret key for `/api/v1/admin/export` (`X-Admin-Key`). |
| `TOKEN_HASH_SECRET` | Secret key used to hash session tokens. |
| `APP_ENV` | `development` or `production`. |

Optional environment variables:

| Variable | Description |
| --- | --- |
| `RATE_LIMIT_REQUESTS` | Max requests per IP per window (default: `600`). |
| `RATE_LIMIT_WINDOW_SECONDS` | Rate-limit sliding window length in seconds (default: `60`). |
| `CLIENT_IP_HEADER` | Trusted proxy header holding a single valid IP (leave empty locally to use the direct socket IP; set to `CF-Connecting-IP` on Render). Falls back to socket IP if missing or invalid. |

## Database migrations (Alembic)

Ensure `DATABASE_URL` is exported in your shell (or loaded from `.env`):

```bash
cd backend
# Apply all migrations
uv run alembic upgrade head

# Roll back the most recent migration
uv run alembic downgrade -1

# Inspect generated PostgreSQL SQL without connecting
DATABASE_URL=postgresql://user:pass@host/db uv run alembic upgrade head --sql

# Create a new migration after editing app/models.py
uv run alembic revision --autogenerate -m "describe_change"
```

## Run locally

```bash
cd backend
uv run python -m scripts.seed_claims   # idempotently imports 60 claims from ../engine/src/engine/data/claims.json
uv run uvicorn app.main:app --reload --port 8000
```

Runs on `http://localhost:8000`, matching `frontend`'s `DEV_API_PROXY_TARGET=http://localhost:8000`.

Health check:

```bash
curl http://127.0.0.1:8000/api/v1/health
```

Expected response: `{"status":"ok","version":"0.1.0"}`.

## Quality checks

```bash
cd backend
uv run ruff check .
uv run mypy .
uv run pytest -v
```

## Render deployment

Because `backend/` depends on the local `decoy-engine` package at `../engine`, set Render's **Root Directory** to the **repo root** (do **not** set it to `backend`), configure the 5 environment variables above in Render, and use:

- **Build command:** `cd backend && uv sync --frozen`
- **Pre-deploy / migration command:** `cd backend && uv run alembic upgrade head`
- **Start command:** `cd backend && uv run alembic upgrade head && uv run uvicorn app.main:app --host 0.0.0.0 --port $PORT`

*(To seed the 60 claims from `engine/src/engine/data/claims.json` once after deploying, run `cd backend && uv run python -m scripts.seed_claims`.)*

`pool_pre_ping=True` and first-connection retry handle Neon idle pauses and cold starts automatically.
