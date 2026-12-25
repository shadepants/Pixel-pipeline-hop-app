# Sprite Hop: project context

## Goal
Turn a photo or doodle into an animated, transparent pixel-art sprite sheet that is ready for a game engine.

## Tech Stack
React 19, TypeScript, Vite, an Express server that proxies Gemini, IndexedDB for saved projects, and node:test run through tsx. See `README.md` for setup and deployment notes.

## Current State
- [x] AI Studio export of 2026-12-25 synced, with fixes for lost pixel edits (PR #3)
- [x] Mobile layout: bottom sheets and a tabbed inspector (PR #4)
- [x] One pixel editor, frame timeline, starter packs (PR #5)
- [x] Studio and Retro themes built on design tokens (PR #6)
- [x] Saves and exports include unapplied Pixel Studio strokes (PR #7)

Blocker: GitHub Actions cannot start because the account has a billing lock. The `test` check is red on every PR and on `main` for that reason, so run the checks locally.

## Don't Forget
- GitHub `main` is the source of truth. The AI Studio copy has none of PRs #3 to #7, so never copy a new export over this repo. Bring changes across on a branch and review the diff.
- `main` only accepts changes through a pull request.
- Every save or export button must go through `runWithLatestEdits` in `src/App.tsx`. The pixel pipeline is asynchronous, so calling a handler directly would use old frames.
- Colours come from the variables in `src/styles/themes.css`. Do not add raw colours to components.
- Stage backdrops (Light, Checker, Dark) are deliberately independent of the theme.
- Style files load in this order: `src/index.css`, then `shell.css`, `workspace.css`, `themes.css` in `src/styles/`.
- Some tests read the source as text (image count, export labels, consent wording, touch target size). Read the failing test before renaming things.
- Real generation costs money. Use the starter characters or a mocked API for testing.
- The Gemini key stays on the server, in `.env` only.
