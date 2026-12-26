# Handoff

Last updated: 2026-12-26, by Blanco (P1 data-loss fixes on `fix/p1-data-loss-2026-12-26`; delta audit at `74837a0`; prior handoff 2026-12-25 by Claude)

## What changed
- PRs #3 to #8 are merged into `main` (`74837a0`). `CONTEXT.md` lists what each one did. PRs #3–#8 were done by Claude because AI Studio could not sync to GitHub: its direct push to `main` is rejected by the `protect-main` ruleset (PR required, no bypass) — protection working as designed. Flow: AI Studio pulls; changes land via branch + PR.
- 2026-12-26 delta audit: all 14 Dec 18 P0/P1 fixes still hold, no test weakening, 108/108 tests + typecheck + build verified locally. New findings are mostly client data-loss edges (below); full report kept outside the repo by the maintainer.
- Decisions: two themes only, replacing the cream look. Dark is the default stage backdrop. Saves and exports are queued until the pixel pipeline has caught up (`src/hooks/useSettledActions.ts`).
- 2026-12-26 P1 data-loss fixes (branch `fix/p1-data-loss-2026-12-26`, pure logic in `src/lib/dataLossGuards.ts`, regression suite `tests/p1DataLoss.test.mjs`): dirty Pixel Studio strokes survive displayFrames identity changes (Action typing debounced 250ms; sprite replaced under strokes keeps them orphaned with a footer warning; character switch / reset edits / reset frame confirm before discarding); editor dirty is derived from a baseline pixel comparison (reset on Apply, history-cap safe); queued save/export binds to workspace identity at click time, dedupes double-clicks, and drops with a notice when the sprite changes; chaining/sheet/regen failure restores the pre-run sprite like cancel, and cancelled in-flight calls are recorded in "Last run". Design defaults awaiting maintainer ratification are listed in the PR description.

## Verified on 2026-12-25
- Type check, client and server builds, 108 tests and a secrets scan passed on the PR #7 branch. `main` was identical to it after the merge.
- Headless Edge at 375px and 1440px, with no real Gemini calls:
  - text contrast of at least 4.5:1 on the main screens in both themes (2026-12-26 audit exceptions: Retro accent on light/checker stage ~1.44:1 non-text, pressed primary ~3.82:1, Studio accent on hover surface ~4.27:1)
  - cancel, rate-limit error, swipe to close, stroke autosave and FPS controls
  - Sheet PNG, Normals, GIF, ZIP and both save buttons keep unapplied strokes (other exports share the path by inspection, not by test)
- PR #7: the qlty check passed with no blocking issues.

## Not checked
- Real Gemini generation, a physical phone, and opening exports in Godot, Aseprite or PixiJS.
- 3x3 and 4x4 sheets in a browser.
- `npm run dev`/`npm start` and README `cp` from PowerShell fail (POSIX syntax); Git Bash or `$env:` vars work (README has the note).

## Known gaps (2026-12-26 audit; P1 data-loss items fixed on `fix/p1-data-loss-2026-12-26`)
- Queued save/export still has no pending UI (drops now surface a notice; identity binding and double-click dedupe are fixed).
- Starter artwork loads from an external AI Studio CDN, provenance/licence undocumented, load failures silent.
- `ais-dev-` Vite-mount check (`server/security.ts:shouldMountViteDevMiddleware`) isn't hostname-anchored to `.run.app` (conditional, low exploitability).
- The repo has no automated browser tests. The browser checks above were throwaway scripts.

## Next steps
1. Review/merge the P1 data-loss branch; ratify or adjust its design defaults (confirm-before-discard, orphaned-stroke keep, partial-failure restore, cancelled-attempt counting).
2. Try the app by hand on a phone and on desktop, including one real generation if the cost is acceptable.
3. Import one exported sheet and its `.tres` file into Godot and confirm that it plays (still UNVERIFIED).
4. Resolve the GitHub billing lock, then re-run the `test` workflow on `main`.
5. Decide whether to add the browser checks to the repo as Playwright tests.
