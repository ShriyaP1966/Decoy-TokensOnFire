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
# Fill in all 5 required variables in .env (never commit .env).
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

## Render Blueprint deployment

The repo root [`render.yaml`](../render.yaml) defines two free-tier Render services:

- **`decoy-api`** (`type: web`, `runtime: python`, `plan: free`, `region: virginia`) — uses the **repo root** (do **not** set `rootDir: backend`, because `backend/` depends on the local `decoy-engine` package at `../engine`).
- **`decoy-web`** (`type: web`, `runtime: static`, `rootDir: frontend`, `staticPublishPath: dist`) — serves the Vite production build with an SPA rewrite (`/*` → `/index.html`).

### Free-plan caveats

- Render's free web service has **no Shell/SSH** and does **not** support `preDeployCommand`, so `render.yaml` runs `alembic upgrade head` and `python -m scripts.seed_claims` (idempotent; imports 60 claims from `engine/src/engine/data/claims.json`) inside `startCommand` right before `uvicorn`.
- `startCommand` passes `--no-sync` to `uv run` so startup uses the production venv built by `uv sync --frozen --no-dev` without pulling dev dependencies or hitting the lockfile resolver.
- **Memory note (512 MB RAM):** Render's free web service provides 512 MB RAM. `decoy-engine` now uses portable JSON inference (`model.json`) with no runtime ML dependencies (`numpy`, `scikit-learn`, `scipy`, and `shap` are dev-only in `engine/pyproject.toml` and excluded from `backend/uv.lock`). Still monitor memory usage in the Render Metrics tab under load.
- **Render Python / `uv` note:** Pin `PYTHON_VERSION=3.12.11` (Render's default may be newer than 3.12). Because `uv.lock` lives in `backend/` rather than the repo root, Render's `/home/render/envwrappers/uv` wrapper is on `$PATH` without `uv` installed; on the live service, build with `pip install --upgrade uv && cd backend && python -m uv sync --frozen --no-dev` and start with `cd backend && .venv/bin/alembic upgrade head && .venv/bin/python -m scripts.seed_claims && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
- Free web services spin down after 15 minutes of inactivity and share the workspace's 750 free instance hours/month across all free web services. `pool_pre_ping=True` and first-connection retry handle Neon idle pauses and cold starts automatically.

### Environment variables (both services)

Secrets and deploy-time URLs are marked `sync: false` in `render.yaml` and must be entered privately in the Render Dashboard — never commit them.

#### `decoy-api` (backend)

| Variable | Required | `render.yaml` | Value / how to set |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | `sync: false` | Copy the Neon PostgreSQL connection string privately from the Neon Console (`decoy-live`, region `aws-us-east-1`). `postgres://` and `postgresql://` are normalized to `postgresql+psycopg://`. |
| `CORS_ORIGINS` | Yes | `sync: false` | Explicit `https://` origin of `decoy-web` (no trailing slash, no path, never `*`), e.g. `https://<decoy-web>.onrender.com`. Comma-separated for multiple origins. |
| `ADMIN_KEY` | Yes | `sync: false` | Secret key for `/api/v1/admin/export` (`X-Admin-Key`). Generate with `python3 -c "import secrets; print(secrets.token_urlsafe(32))"`. |
| `TOKEN_HASH_SECRET` | Yes | `sync: false` | Secret key used to hash session tokens. Generate a separate value with `python3 -c "import secrets; print(secrets.token_urlsafe(32))"`. |
| `APP_ENV` | Yes | `production` | Fixed non-secret value; disables `/docs`, `/redoc`, and `/openapi.json`. |
| `CLIENT_IP_HEADER` | Optional | `CF-Connecting-IP` | Trusted proxy header holding a single valid client IP behind Render/Cloudflare. Leave empty locally; keep `CF-Connecting-IP` on Render. |
| `RATE_LIMIT_REQUESTS` | Optional | `"600"` | Max requests per IP per window (default `600`). |
| `RATE_LIMIT_WINDOW_SECONDS` | Optional | `"60"` | Rate-limit sliding window length in seconds (default `60`). |

#### `decoy-web` (frontend static site)

| Variable | Required | `render.yaml` | Value / how to set |
| --- | --- | --- | --- |
| `VITE_API_URL` | Yes (separate domains) | `sync: false` | Public backend API base URL **including `/api/v1` and no trailing slash**, e.g. `https://<decoy-api>.onrender.com/api/v1`. If empty, the build defaults to `/api/v1` on the same origin. |

*(Development-only frontend vars `DEV_API_PROXY_TARGET` and `VITE_USE_MOCKS` are ignored by production builds and must not be set on Render.)*

### Deploy steps (when ready)

1. In the **Neon Console**, open the separate live project (`decoy-live`, region `aws-us-east-1` — do **not** reuse `decoy-pr-check`) and copy its PostgreSQL connection string privately. Keep it out of git, tickets, and chat.
2. In the **Render Dashboard**, choose **New → Blueprint**, select this repository, and let Render detect `render.yaml` (`decoy-api` and `decoy-web`).
3. When prompted for the `sync: false` environment variables:
   - Paste the Neon `decoy-live` connection string into `decoy-api` → `DATABASE_URL`.
   - Generate and paste distinct random secrets for `decoy-api` → `ADMIN_KEY` and `TOKEN_HASH_SECRET`.
   - Set temporary explicit origins if the assigned `*.onrender.com` URLs are not yet known (for example, `https://decoy-web.onrender.com` in `CORS_ORIGINS` and `https://decoy-api.onrender.com/api/v1` in `VITE_API_URL`), since startup rejects blank or wildcard `CORS_ORIGINS`.
4. After Render creates both services and assigns their final `*.onrender.com` URLs:
   - Confirm/update `decoy-api` → `CORS_ORIGINS` to the exact `decoy-web` origin (no trailing slash).
   - Confirm/update `decoy-web` → `VITE_API_URL` to the exact `decoy-api` URL plus `/api/v1` (no trailing slash), then trigger a rebuild of `decoy-web` (Vite bakes `VITE_API_URL` in at build time).
5. Verify `GET https://<decoy-api>.onrender.com/api/v1/health` returns `{"status":"ok","version":"0.1.0"}`, check startup logs for `alembic upgrade head` and `Imported claims: inserted=60, skipped=0` (and `inserted=0, skipped=60` on subsequent restarts), and monitor memory usage against the 512 MB free-tier limit.
