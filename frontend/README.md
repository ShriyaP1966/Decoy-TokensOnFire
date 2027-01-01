# Decoy frontend

The web app for Decoy. It plants realistic mistakes in AI-written insurance claim summaries, checks whether the human reviewer catches them, and shows each reviewer's blind spots.

Built with Vite, React 19, strict TypeScript, React Router, TanStack Query and Motion. Tested with Vitest, Testing Library, MSW and Playwright.

The five screenshots used in the root README were taken from the live site and are in [`../docs/screenshots/`](../docs/screenshots/). `npm run test:e2e:shots` makes a full set from the sample-data build (every screen, 1280 and 390 px wide, light and dark). Those pictures are written to the same folder but are not committed.

## 1. Install

You need Node.js 20.19 or newer.

```bash
cd frontend
npm install
```

## 2. Run with the sample (mock) API. No backend needed

```bash
npm run dev:mocks
```

Open http://localhost:5173. A "Sample data" label shows while the mock API is on. The mock runs inside your browser and behaves like the real server, using the contract in `../contract/openapi.yaml`. To start fresh, use a private window or clear the site's data.

## 3. Run with the real backend

```bash
cp .env.example .env.local     # on Windows: copy .env.example .env.local
```

Edit `.env.local` and set the backend's address **without** `/api/v1`:

```
DEV_API_PROXY_TARGET=http://localhost:8000
```

Then:

```bash
npm run dev
```

Open http://localhost:5173. The dev server forwards `/api/v1/*` to the backend, so the browser only ever talks to `localhost:5173`. No CORS setup is needed and `VITE_API_URL` can stay empty.

- `DEV_API_PROXY_TARGET` is for development only. A production build ignores it completely (checked by tests).
- Alternative without the proxy: set `VITE_API_URL=http://localhost:8000/api/v1` (it includes `/api/v1`, with no trailing slash). The browser then calls the backend directly, so the backend's CORS must allow `http://localhost:5173`.
- `VITE_API_URL` is the only setting that points a **built** site at a backend. If it is empty the build uses `/api/v1` on the same address as the site.
- The dev server always uses port 5173 and stops with an error if that port is busy (`strictPort`).
- Mocks are off unless `VITE_USE_MOCKS=true` (and only in development).
- After the contract changes, regenerate the types: `npm run gen:api`.

## 4. Test it

```bash
npm run check          # lint, type check, unit tests, production build, mock-free check
npm run test:e2e       # real-browser tests (Playwright, Chromium, mock API)
```

First time with Playwright: `npx playwright install chromium`.

| Command | What it does |
| --- | --- |
| `npm run lint` | ESLint. Also bans `console`, so nothing from the API can be logged. |
| `npm run typecheck` | TypeScript, strict. |
| `npm test` | Unit and component tests. |
| `npm run build` | Type check and production build into `dist/`. |
| `npm run check:no-mocks` | Fails if `dist/` contains mock data or the mock service worker. |
| `npm run test:e2e:shots` | Regenerates all 64 screenshots in `../docs/screenshots/` (not committed). |

The browser tests cover the whole journey (homepage, Round 1, results, replay, Round 2, team pairing), keyboard-only use, an automated accessibility scan (WCAG A/AA) in light and dark, reduced motion, and no sideways scrolling at 360 px. They run against the mock API only.

## Rules this code follows

- No hardcoded API address, claim, score or result. Everything on screen comes through the API client.
- Planted-error information never reaches the browser during a round. The client discards any `/next`, `/events` or `/decisions` response that contains it, and nothing is logged.
- The session token is kept in `sessionStorage` only, never in a URL or a log.
- Amber is used only for planted errors and the bird's beak. Caught and missed always come with a word or icon.
- Works from 360 px wide, fully by keyboard, and respects reduced motion.

## Deploying

The build is a static site (`npm run build`, output in `dist/`). Set `VITE_API_URL` when you build (the proxy above is development only). Single-page-app hosts need a rewrite from `/*` to `/index.html`, otherwise refreshing a page like `/results/...` gives a 404.
