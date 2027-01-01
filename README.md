<img src="docs/brand/favicon.svg" alt="Decoy logo: a duck" width="72">

# Decoy

**Decoy plants realistic mistakes in AI-written insurance-claim summaries and checks whether the human reviewer catches them. It then shows each reviewer's blind spots and which teammate covers them.**

**Try it live: https://decoy-web-kzry.onrender.com**
The site runs on free hosting, so the first load can take up to a minute while the server wakes up. After that it is fast.

Built by team **TOKENS ON FIRE** for the Secret Santa Hackathon 2026 (open innovation).

![Decoy homepage after a reviewer approved a summary: the bill says ₹60,543, the AI wrote ₹65,043, and the planted error is highlighted](docs/screenshots/live-1-home-answered.png)

## Domains

- **Responsible AI and AI governance (main):** tests whether human oversight of AI really works, and measures automation bias, which is trusting AI without checking.
- **Explainable AI:** a logistic regression model estimates the chance of a miss and shows which habits are linked with it.
- **Adaptive testing:** Thompson sampling uses the Round 1 results to choose the mistakes planted in Round 2.
- **InsurTech:** the example use case is checking AI-written health insurance claim summaries. All claims are invented.

## Problem statement

Companies use AI to read documents and write summaries, and add a safety rule: a human must approve the result. That rule has a weak spot. When the AI is usually right, people start to trust it and click approve without looking. The company believes a human is checking, but nobody has tested it.

In insurance, one unnoticed mistake can mean paying the wrong amount or approving a treatment that is not covered.

**Question: how can a company know that its human reviewers would really notice when the AI is wrong?**

## Approach

1. **Plant a known mistake.** Fixed rules change exactly one fact in a correct summary, so we always know the right answer. An LLM is not used for this, because it could add extra mistakes by accident.
2. **Make the reviewer say where.** The reviewer approves a claim, or flags it and names the section that is wrong. Naming the section stops lucky guesses from counting as a catch.
3. **Count honestly.** We count catches, misses and false alarms, so flagging everything does not look like good checking.
4. **Explain the misses.** A small model shows which habits are linked with a miss, such as not opening the bill section where the error was.
5. **Aim again.** Round 2 is chosen from the Round 1 results, so it targets the kinds of mistake that were missed.
6. **Pair reviewers.** A team sees who catches what, and which two people cover each other's gaps.

| Planted error | Example |
|---|---|
| Swapped digits | The total ₹60,543 becomes ₹65,043 |
| Wrong date | The admission date is moved to another day of the stay |
| Missing exclusion | A treatment that is not covered is left out |
| Wrong patient detail | The patient's age is changed |

## Solution

Decoy is a web app with a practice queue of invented insurance claims. Each claim has an original bill and an AI-written summary.

- **5-second challenge** on the homepage, so anyone can feel the problem at once
- **Round 1:** 10 claims, 4 with a planted error and 6 genuine
- **Results** with raw counts beside every percentage
- **Replay** of what the reviewer opened, skipped and decided, rebuilt from the recorded events
- **Round 2:** 5 claims, 3 with planted errors aimed at the weak spots from Round 1
- **Team pairing:** reviewers who enter the same team code see who covers which error types

| Round 1 results | Replay of a missed error |
|---|---|
| ![Round 1 results for the reviewer Heron: 2 of 4 planted errors caught, with results for each error type](docs/screenshots/live-2-round1-results.png) | ![Replay of claim DEC-1007 where the AI left out the exclusion "Cosmetic treatment" and the reviewer approved it, with the factors linked with the miss](docs/screenshots/live-3-replay.png) |

| Round 2 reveal | Team pairing |
|---|---|
| ![The bird shows which error types Round 2 aimed at: missing exclusion and wrong patient detail](docs/screenshots/live-4-round2-reveal.png) | ![Team grid for Heron and Teal. Heron caught swapped digits and wrong date, Teal caught missing exclusion and wrong patient detail, so together they cover all four types](docs/screenshots/live-5-team-pairing.png) |

The screenshots are taken from the live site. Heron and Teal are two reviewers who checked different parts of each claim, so they catch different errors.

## How it works

```mermaid
flowchart LR
  R[Reviewer] --> F[Frontend<br/>React and TypeScript]
  F <--> B[Backend<br/>FastAPI]
  B <--> D[(PostgreSQL)]
  B --> E[Engine<br/>planting, model, pairing]
  L[Qwen3:8b via Ollama] -.->|wrote the summaries before the demo| C[60 claims]
  C --> B
```

1. **The claims.** There are 60 invented claims. Qwen3:8b, running locally through Ollama, wrote the summaries before the demo. Code checked each summary against its bill and standardised how amounts are written. No model runs while someone uses the site.
2. **The mistakes.** The engine plants the errors with fixed rules. The planted answer stays on the server. The browser gets it only after the round is finished.
3. **The review.** The frontend records what the reviewer opens and decides. The backend scores each decision, so scores are never taken from the browser.
4. **The model.** A logistic regression model (`sim-1.0`) estimates how likely a reviewer like this was to miss an error, and lists the factors linked with it.
5. **Round 2 and pairing.** The engine picks Round 2 claims from the Round 1 results. For a team, it finds the two reviewers whose caught error types cover the most types together.

### The model, and why the reviewers are simulated

The model is trained on **240 simulated reviewers (2,734 rows). These are not real people.** We had no real reviewer data, so we wrote the simulation ourselves. Five-fold cross-validation on that simulated data, compared with a baseline that only knows the error type (lower is better):

| Metric | Model | Baseline |
|---|---:|---:|
| Brier score | 0.182 | 0.240 |
| Log loss | 0.542 | 0.673 |

This shows the approach can learn patterns from controlled data. It does not show how well it works on real reviewers. A test checks that the explanation values match SHAP. Details are in the [model card](engine/docs/model-card.md). The replay page says where an estimate comes from.

## Tech stack

| Part | Built with |
|---|---|
| Frontend | React 19, TypeScript (strict), Vite, React Router, TanStack Query, Motion |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, PostgreSQL (Neon) |
| Engine | Plain Python. Logistic regression weights are stored as JSON, so no ML library is needed at run time |
| Claims | Qwen3:8b through Ollama (before the demo only) |
| Tests | Vitest, Testing Library, MSW, Playwright with axe (frontend). pytest, ruff, mypy (backend, engine) |
| Hosting | Render (free plan) and Neon (free PostgreSQL). The API contract is in [`contract/openapi.yaml`](contract/openapi.yaml) |

## Folder structure

| Folder | Contents |
|---|---|
| [`frontend/`](frontend/) | The website |
| [`backend/`](backend/) | API, scoring, sessions and database migrations |
| [`engine/`](engine/) | Error planting, the reviewer model, Round 2 choice and pairing. Also the scripts that made the claims and trained the model |
| [`contract/`](contract/) | The API agreement shared by all three parts |
| [`docs/`](docs/) | Screenshots and the logo |
| [`render.yaml`](render.yaml) | The Render deployment blueprint |

## Run it locally

You need Node.js 20.19 or newer. For the full stack you also need [`uv`](https://docs.astral.sh/uv/) (it installs Python 3.12 for you).

### Quickest: the website with sample data (no backend)

```bash
cd frontend
npm install
npm run dev:mocks
```

Open http://localhost:5173. A "Sample data" label shows while the mock API is on.

### Full stack (frontend, backend and a local database)

Start the backend. This uses a local SQLite file, so no database server is needed.

```bash
cd backend
cp .env.example .env
```

Edit `backend/.env` so it contains these five lines (use your own random text for the two secrets):

```
DATABASE_URL=sqlite:///./local.db
CORS_ORIGINS=http://localhost:5173
ADMIN_KEY=change-me-to-a-long-random-text
TOKEN_HASH_SECRET=change-me-to-another-long-random-text
APP_ENV=development
```

```bash
uv sync
uv run alembic upgrade head
uv run python -m scripts.seed_claims          # loads the 60 claims
uv run uvicorn app.main:app --port 8000
```

In a second terminal, start the frontend and point it at the backend:

```bash
cd frontend
npm install
echo "DEV_API_PROXY_TARGET=http://localhost:8000" > .env.local
npm run dev
```

Open http://localhost:5173. Check the backend at http://localhost:8000/api/v1/health.

### Run the tests

```bash
cd frontend && npm run check                 # lint, type check, unit tests, production build
cd frontend && npx playwright install chromium && npm run test:e2e   # real-browser tests
cd backend && uv run ruff check . && uv run mypy . && uv run pytest
cd engine && uv sync && uv run pytest
```

More frontend detail is in [`frontend/README.md`](frontend/README.md) and backend detail in [`backend/README.md`](backend/README.md).

## Security

- **Planted answers stay on the server** until a round is finished. Results and replays return an error until then, and the frontend throws away any response that contains one.
- **Session tokens** are random, shown once, and stored only as an HMAC-SHA256 hash. The browser keeps the token in `sessionStorage`, never in a URL.
- **Scores are calculated on the server.** The browser cannot send a score.
- **Inputs and traffic are limited:** request size, field lengths and a per-IP rate limit.
- **CORS** allows only named origins, never `*`. The API docs pages are switched off in production.
- **Secrets** live in environment variables and are never committed. Only `.env.example` files are in the repository.
- **Privacy:** every claim, hospital and person is invented, and reviewers use a nickname.
- **Process:** every change goes through a reviewed pull request, and lint, type checks, tests and a build must pass before merging.

## Limits

- **The model is trained on simulated reviewers, not real people.** Its numbers do not show how well it works on real reviewers. See the [model card](engine/docs/model-card.md).
- **The claims are invented.** Real claims are messier than these 60.
- **Ten claims give an early signal, not proof** of anyone's ability. Round 2 has only 5 claims.
- **The explanations show habits linked with a miss.** They do not prove what caused it.
- **Decoy is for training, not for punishing staff.** Reviewers should know that test errors exist.
- **Free hosting:** the server sleeps after 15 minutes without visitors, so the first load can be slow. The rate limiter is in memory and starts again after a restart.
- **Only four error types** are planted, and only in the patient, dates, amounts and exclusions sections.

## Team

**TOKENS ON FIRE**

| Member | Role |
|---|---|
| [Shriya Patil](https://github.com/ShriyaP1966) | Team lead, frontend |
| [Suhani Bhuia](https://github.com/cortexforge-suhani) | AI engine and model |
| [Tejas Mane](https://github.com/tejasec) | Backend and API |

## License

Released under the [MIT License](LICENSE).
