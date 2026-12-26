# Sprite Hop

Turn a photo or doodle into an animated transparent sprite sheet:
Nano Banana 3 generation (single-call N×N sheets, stock two-beat chaining,
dual-reference cell regen) plus a local CPU pixel pipeline (grid recovery,
OKLab palette lock, binary alpha, per-frame QA gate, normals/2.5D preview,
Godot/Aseprite/PixiJS/GIF/ZIP exports, Frame Debugger).

React 19 + TypeScript + Vite client, Express server. The Gemini API key
lives server-side only; generation is proxied through `POST /api/generate-frame`.

## Features

- Generation: single-call 2×2 sheets (3×3/4×4 experimental), stock
  two-beat chaining, dual-reference cell regen with preview accept/reject,
  cancel with pre-run restore. Call-cost labels state worst case
  ("1 call · up to 3 attempts").
- Pixel pipeline + QA gate as above; Frame Debugger (shared FPS, onion
  skin, disabled frames excluded with tag remapping).
- Pixel Studio: one frame editor with timeline, manual edits, undo.
  Save/export actions queue until the pipeline settles and include
  unapplied strokes (see HANDOFF.md for known queue-semantics gaps).
- Starter characters / example packs, sketch and input editors,
  IndexedDB project library.
- Studio and Retro themes (design tokens in `src/styles/themes.css`;
  preference in localStorage). Mobile layout: bottom-sheet inspector
  with tabbed panels. Stage backdrops (Light/Checker/Dark) are
  theme-independent wells; accent/focus colours inside the stage follow
  the theme.

## Run

```sh
npm ci
cp .env.example .env   # set GEMINI_API_KEY
npm run dev            # explicit dev mode (VITE_DEV + NODE_ENV=development)
npm test               # full test suite
npm run typecheck
npm run build && npm start   # production (NODE_ENV=production)
```

Windows note: the commands above are POSIX. From PowerShell, set env vars
with `$env:NODE_ENV='development'; $env:VITE_DEV='true'` and run
`npx tsx server.ts` (dev) — `npm run dev`/`npm start` and `cp` assume a
POSIX shell. Git Bash works as written.

Runtime mode is fail-closed: production requires `K_SERVICE`, `APP_URL`, or
`NODE_ENV=production`; dev requires both `VITE_DEV=true` and
`NODE_ENV=development`; anything else refuses to start. See `.env.example`
for every variable.

## Deployment assumptions (read before exposing publicly)

- Built for AI Studio / Cloud Run. The Origin allowlist is a CSRF defence,
  **not authentication** — Origin/Referer headers are spoofable by
  non-browser clients. Do not expose the server URL publicly outside
  platform gating; whoever reaches `/api/generate-frame` spends the
  server API key, bounded only by the rate limits.
- Rate limits: per-IP 40/min + 4 concurrent, plus a global cap across all
  callers (`GLOBAL_GENERATION_MAX_PER_MINUTE`, default 120/min;
  `GLOBAL_GENERATION_MAX_CONCURRENT`, default 8). Limits are per-instance;
  multiple instances multiply the effective cap.
- `TRUST_PROXY_HOPS` (default 1) assumes exactly one appending Google
  front-end hop in front of the app. If your topology differs, set it to
  the real number of appending proxies — trusting too many makes the
  per-IP limiter spoofable via `X-Forwarded-For`.
- Each logical generation call makes at most 3 upstream attempts under a
  150 s deadline; the response reports the real `attempts` count.

## Exports

- Sheet PNG (transparent RGBA), normals, palette `.hex`/`.gpl`, GIF, ZIP
  bundle, CLI recipe (describes the pipeline settings; not executed).
- Aseprite JSON (array format, `meta.scale: "1"`, duplicate walk entries).
- PixiJS atlas JSON (separate file from the Aseprite export).
- Godot 4 `SpriteFrames` `.tres`: the sheet PNG must be downloaded
  separately and placed at the path the `.tres` references
  (`res://assets/sprites/<slug>-sheet[-Nx].png`). The `.tres` structure is
  unit-tested but has **not** been validated by importing into Godot.
- Pixel determinism is in-browser: the pipeline is deterministic for the
  same inputs in the same browser; PNG encoder bytes may vary by browser.

## Repository workflow (protection)

GitHub `main` is the source of truth and is protected by the
`protect-main` ruleset: changes land only via pull request, force pushes
and deletions are blocked, nobody bypasses. In particular, **AI Studio's
direct sync push to `main` is rejected by the ruleset** — that is the
protection working as designed (it is why the Dec 25 updates landed via
Claude on PR branches). Working flow: AI Studio **pulls** from GitHub;
changes made anywhere land via branch + PR (Claude/Blanco seat), then AI
Studio pulls again. Never copy an AI Studio export over this repo.

CI (`.github/workflows/ci.yml`) runs typecheck, tests, and build on PRs
and pushes to `main`, but as of 2026-12-26 GitHub Actions cannot start
jobs on this account (billing lock) — CI execution is UNVERIFIED; run
`npm test && npm run typecheck && npm run build` locally (108 tests).

## Licence

MIT — see `LICENSE`. Generated-image rights depend on the model provider's
terms, not this licence. Starter-character artwork is not in this repo:
it loads from an external AI Studio CDN (`src/lib/gstaticUrl.ts`), its
provenance/licence is undocumented, and a self-hosted build without that
CDN will show broken starter thumbnails.
