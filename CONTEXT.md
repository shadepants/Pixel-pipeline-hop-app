# Sprite Hop: project context

## Goal
Turn a photo or doodle into an animated, transparent pixel-art sprite sheet that is ready for a game engine.

## Tech Stack
React 19, TypeScript, Vite, an Express server that proxies Gemini, IndexedDB for saved projects, and node:test (first two suites plain `node --test`, the rest through tsx). See `README.md` for setup and deployment notes.

## Current State
- [x] AI Studio export of 2026-12-25 synced, with fixes for lost pixel edits (PR #3)
- [x] Mobile layout: bottom sheets and a tabbed inspector (PR #4)
- [x] One pixel editor, frame timeline, starter packs (PR #5)
- [x] Studio and Retro themes built on design tokens (PR #6)
- [x] Saves and exports include unapplied Pixel Studio strokes (PR #7)

Blocker (as of 2026-12-26): GitHub Actions cannot start because the account has a billing lock. The `test` check is red on every PR and on `main` for that reason, so run the checks locally (127 tests, typecheck, build — verified 2026-12-26 on `fix/p1-data-loss-2026-12-26`).

## Don't Forget
- GitHub `main` is the source of truth. The AI Studio copy has none of PRs #3 to #8, so never copy a new export over this repo. Bring changes across on a branch and review the diff.
- `main` only accepts changes through a pull request (`protect-main` ruleset, no bypass, force pushes blocked). AI Studio's direct sync push to `main` is therefore rejected — by design; that is why PRs #3–#8 were done by Claude. Flow: AI Studio pulls; changes land via branch + PR; AI Studio pulls again.
- Every save or export button must go through `runWithLatestEdits` in `src/App.tsx`. The pixel pipeline is asynchronous, so calling a handler directly would use old frames. Queued actions bind to the workspace identity at click time (`src/lib/dataLossGuards.ts`): generation, pixelize, input apply and character switches bump it, stale actions drop with a notice, and double-clicks dedupe. Any new sprite-replacing path must bump the identity (`bumpWorkspaceIdentity` in App / `onSpriteIdentityChange` in `useSpriteGeneration`), and any path that would discard unapplied Pixel Studio strokes must go through `confirmDiscardPendingPixelEdits` in App.
- Colours should come from the variables in `src/styles/themes.css`; do not add raw colours to components. (Existing exceptions: raw hex in `index.css` backdrop colours, shell.css scrim, canvas painting code; font tokens in `index.css`, nav tokens in `shell.css`.)
- Stage backdrop wells (Light, Checker, Dark) are theme-independent, but accent/focus colours inside the stage follow the theme — Retro accent on the light stage is only ~1.44:1 (known gap).
- Style files load in this order: `src/index.css`, then `shell.css`, `workspace.css`, `themes.css` in `src/styles/`.
- Some tests read the source as text (image count, export labels, consent wording, touch target size). Read the failing test before renaming things.
- Real generation costs money. Use the starter characters or a mocked API for testing.
- The Gemini key stays on the server (`GEMINI_API_KEY`, `API_KEY` fallback, from deployment env or `.env`), never in client code.
