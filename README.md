<img src="docs/brand/favicon.svg" alt="Decoy logo: a duck" width="72">

# Decoy

**Companies say a human checks their AI. Decoy tests whether that human is really checking.**

Built by team **TOKENS ON FIRE** for the Secret Santa Hackathon 2026 (open innovation).

> **Status:** in active development. The table at the end of this page shows what is finished.

## Problem statement

Companies now use AI to read documents, write summaries and recommend decisions. To stay safe, they add a rule: a human must approve the result.

That rule has a weak spot. When the AI is usually right, people start to trust it and click approve without looking. The company still believes a human is checking, but nobody has tested it.

In insurance, one unnoticed mistake can mean paying the wrong amount or approving a treatment that is not covered.

**So the question we are solving is: how can a company know that its human reviewers would actually notice when the AI is wrong?**

## Our solution

Decoy gives reviewers a practice queue of insurance claims. Each claim has an original bill and an AI-written summary. Most summaries are correct, but some contain a mistake that we planted on purpose, so we always know the right answer.

Decoy then shows which mistakes were caught, which were missed, and which review habits are linked with missing them.

The name comes from decoy ducks: fake ducks that look real enough to fool the real ones.

![Results page showing 2 of 4 planted errors caught and the reviewer's biggest gap](docs/screenshots/08-results-round1-1280-light.png)

## Our approach

| Step | What happens | Why we do it this way |
|---|---|---|
| **1. Plant** | Fixed rules change exactly one fact in a correct summary | An LLM could make extra mistakes by accident. Rules mean the right answer is always known |
| **2. Review** | The reviewer approves the claim, or flags it and says which part is wrong | Asking for the part stops lucky guesses from counting as a catch |
| **3. Measure** | We count catches, misses and false alarms | Flagging everything should not look like good checking |
| **4. Explain** | A small model shows which habits are linked with a miss, such as not opening the bill | Simple models can be explained exactly, using SHAP values |
| **5. Adapt** | Round 2 chooses errors aimed at the reviewer's weak spot | One miss could be bad luck, so we test the same weakness again |
| **6. Pair** | We find two reviewers who cover each other's gaps | It gives a manager something useful to do with the results |

### The four planted errors

| Error | Example |
|---|---|
| Swapped digits | ₹18,500 becomes ₹81,500 |
| Wrong date | A discharge date is moved |
| Missing exclusion | A treatment that is not covered is left out |
| Wrong patient detail | The patient's age is changed |

## Features

- **5-second challenge** that lets anyone feel the problem on the homepage
- **Round 1:** 10 claims, 4 with planted errors and 6 genuine
- **Results** with raw counts beside every percentage
- **Replay** of what the reviewer opened, skipped and approved
- **Adaptive Decoys:** Round 2 changes to target the reviewer's blind spot
- **Blind-Spot Pairing:** suggests which two reviewers work best together

| Replay | Round 2 reveal | Team view |
|---|---|---|
| ![Replay of a missed claim](docs/screenshots/09-replay-1280-light.png) | ![The bird reveals the blind spots it targeted](docs/screenshots/10-round2-reveal-1280-dark.png) | ![Team grid showing which errors nobody caught](docs/screenshots/16-team-gap-1280-light.png) |

The screenshots use invented sample data.

## Architecture

```mermaid
flowchart LR
  R[Reviewer] --> F[Frontend<br/>React and TypeScript]
  F <--> B[Backend<br/>FastAPI]
  B <--> D[(PostgreSQL)]
  B --> E[Engine<br/>errors, model, pairing]
  L[Local AI model] -.->|writes summaries before the demo| D
```

| Folder | Contents |
|---|---|
| `frontend/` | The website |
| `backend/` | API, scoring and database |
| `engine/` | Error planting, blind-spot model, adaptive logic and pairing |
| `contract/` | The API agreement shared by all three parts |

`backend/`, `engine/` and `contract/` are added by their own pull requests, so they are not all on `main` yet.

## Run it locally

You need Node.js and npm.

```bash
cd frontend
npm install
npm run dev:mocks
```

Open http://localhost:5173. This runs the website with sample data, so no backend is needed. Run `npm run check` for linting, type checks, tests and a production build. More details are in [`frontend/README.md`](frontend/README.md).

Backend and engine steps will be added when those parts are merged.

## Security and privacy

These are our design rules. Each one is tested before it is marked as done.

- Planted answers stay on the server until a round is finished
- Every session has its own secret token, and only a hash of it is stored
- Scores are calculated on the server and never accepted from the browser
- Inputs and request rates are limited
- Secrets are kept in environment variables, never in the code
- All claims, hospitals and people are invented, and reviewers use a nickname

## Code quality

- All work goes through pull requests with a review. Nobody pushes directly to `main`
- Linting, type checks, tests and a production build run before merging
- All three parts follow one shared API contract
- No scores or results are hardcoded. Sample data exists only for local development and is clearly labelled

## Honest limits

- The blind-spot model is trained on **simulated** reviewers, because we do not have real reviewer data yet
- Ten claims give an early signal, not proof of someone's ability
- The explanations show habits **linked with** a miss. They do not prove what caused it
- Decoy is for training, not for punishing staff. Reviewers should know that test errors exist

## Progress

| Part | Status |
|---|---|
| Frontend | Built and tested with sample data. In review (pull request open, not yet merged). Not yet connected to the backend |
| Engine | In progress |
| Backend | In progress |
| Everything connected | Not started |
| Live demo | Not deployed yet |

## Team

**TOKENS ON FIRE:** Shriya Patil (frontend), with Suhani and Tejas (AI engine and backend).
