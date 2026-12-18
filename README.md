# Sprite Hop

Turn a photo or doodle into an animated transparent sprite sheet:
Nano Banana 3 generation (single-call N×N sheets, stock two-beat chaining,
dual-reference cell regen) plus a local CPU pixel pipeline (grid recovery,
OKLab palette lock, binary alpha, per-frame QA gate, normals/2.5D preview,
Godot/Aseprite/PixiJS/GIF/ZIP exports, Frame Debugger).

React 19 + TypeScript + Vite client, Express server. The Gemini API key
lives server-side only; generation is proxied through `POST /api/generate-frame`.

## Run

```sh
npm ci
cp .env.example .env   # set GEMINI_API_KEY
npm run dev            # explicit dev mode (VITE_DEV + NODE_ENV=development)
npm test               # full test suite
npm run typecheck
npm run build && npm start   # production (NODE_ENV=production)
```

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

- Sheet PNG (transparent RGBA), normals, palette `.hex`/`.gpl`, GIF, ZIP bundle.
- Aseprite JSON (array format, `meta.scale: "1"`, duplicate walk entries).
- PixiJS atlas JSON (separate file from the Aseprite export).
- Godot 4 `SpriteFrames` `.tres`: the sheet PNG must be downloaded
  separately and placed at the path the `.tres` references
  (`res://assets/sprites/<slug>-sheet[-Nx].png`). The `.tres` structure is
  unit-tested but has **not** been validated by importing into Godot.
- Pixel determinism is in-browser: the pipeline is deterministic for the
  same inputs in the same browser; PNG encoder bytes may vary by browser.

## Licence

MIT — see `LICENSE`. Generated-image rights depend on the model provider's
terms, not this licence.
