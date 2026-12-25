# Handoff

Last updated: 2026-12-25, by Claude (Claude Code)

## What changed
- PRs #3 to #7 are merged into `main` (merge commit `24b3c31`). `CONTEXT.md` lists what each one did.
- Decisions: two themes only, replacing the cream look. Dark is the default stage backdrop. Saves and exports are queued until the pixel pipeline has caught up (`src/hooks/useSettledActions.ts`).

## Verified on 2026-12-25
- Type check, client and server builds, 108 tests and a secrets scan passed on the PR #7 branch. `main` was identical to it after the merge.
- Headless Edge at 375px and 1440px, with no real Gemini calls:
  - text contrast of at least 4.5:1 on the main screens in both themes
  - cancel, rate-limit error, swipe to close, stroke autosave and FPS controls
  - Sheet PNG, Normals, GIF, ZIP and both save buttons keep unapplied strokes
- PR #7: the qlty check passed with no blocking issues.

## Not checked
- Real Gemini generation, a physical phone, and opening exports in Godot, Aseprite or PixiJS.
- 3x3 and 4x4 sheets in a browser.
- Dropping a queued save when another character is opened.
- `npm run dev` from PowerShell. ASSUMED to fail, because the script uses POSIX syntax. Git Bash works with `NODE_ENV=development VITE_DEV=true npx tsx server.ts`.

## Known gaps
- The repo has no automated browser tests. The browser checks above were throwaway scripts.
- The merged branches still exist on GitHub.

## Next steps
1. Try the app by hand on a phone and on desktop, including one real generation if the cost is acceptable.
2. Import one exported sheet and its `.tres` file into Godot and confirm that it plays.
3. Resolve the GitHub billing lock, then re-run the `test` workflow on `main`.
4. Decide whether to add the browser checks to the repo as Playwright tests.
