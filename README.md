# Decoy

Decoy plants realistic mistakes in AI-written insurance-claim summaries, checks whether human reviewers catch them, and shows each reviewer where their blind spots are.

Companies rely on people to check AI output. Decoy tests whether they really do.

**Status: work in progress**, built by a team of three.

## How it works

1. **Test.** A reviewer goes through a short queue of claims and approves or flags each AI summary. Some summaries contain a planted mistake: swapped digits, a wrong date, a missing exclusion or a wrong patient detail.
2. **Replay.** After the round, the results show which planted mistakes were caught or missed, and a replay shows what the reviewer opened before deciding.
3. **Adapt.** Round 2 is aimed at the kinds of mistake that reviewer tends to miss.
4. **Pair.** A team can see which teammates cover each other's blind spots.

All claims, hospitals and people in the app are invented sample data.

## Repository layout

| Folder | What it holds |
| --- | --- |
| `frontend/` | The web app (React and TypeScript). It uses sample data until the backend is connected. See `frontend/README.md`. |
| `contract/` | `openapi.yaml`, the API contract shared by the frontend and the backend. |
| `engine/` | Planting mistakes and the miss-prediction model. |
| `backend/` | The API server. |

Some folders arrive in later pull requests.

## Contributing

Work on a branch, open a pull request, and get one approval. Nobody pushes directly to `main`.
