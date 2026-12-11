# Sprite Hop Remix — Fix Batch 1 v3 prompt (paste into AI Studio builder)
2026-12-10 · Post-Gemini-audit. Supersedes v1/v2. Phase 1 of 4 (Phase 0 first: export ZIP + repro which download button white-flattens).

Apply Fix Batch 1 to this app. Scope is strictly the seven items below — do not redesign the UI, do not change image generation (keep stock two-beat gemini-nano-banana-3), do not alter the deterministic OKLab k-means palette core, and do not add dependencies.
1. Fix white-flattened export downloads (P1): audit every PNG download/export path (sheet download, engine export, preview download) to ensure canvases are never composited onto an opaque white background and always export true RGBA PNGs with intact alpha. Report which path(s) caused white flattening.
2. Honest, mode-aware QA gate: define fringe explicitly as pixels with 0 < alpha < 255. In 1× Pixel mode, QA PASS requires ALL of: fringe === 0, footJitter <= 1px, uniqueColours <= configuredPaletteSize, and every individual frame has opaquePixelCount > 0 (not just sheet-wide). In Raw mode, display metrics labeled RAW without palette/fringe PASS/FAIL, but still show FAIL if any frame is completely empty or if the canvas has 0% transparent border pixels (white-flattened). Render qa.warnings in the QA strip and show the exact failed condition(s).
3. Failure visibility: any pipeline exception puts the QA strip into an explicit ERROR state and clears stale metrics — no silent console.warn leaving a stale PASS.
4. Aseprite export fix (intentional breaking fix): standardize strictly on meta.scale: "1" with frame coordinates matching the actual exported PNG pixel dimensions. Walk frame sequence identical across Godot, Aseprite, and PixiJS exports.
5. Honest strategy labels: display label "Uniform Median" for the uniform-grid luminance-median strategy, internal strategy ID unchanged so Tools Guide presets do not break. Same display-label honesty check on other named-tool approximations.
6. Debounced sliders + export-safe lazy normals: debounce pipeline re-runs on slider drags (100ms). In Raw mode, skip normals and extra preview data URLs until Normals/2.5D view is opened — but invalidate cached normals on any upstream change and compute them synchronously on-demand if the user triggers an Export that includes normals.
7. Palette parser: expand 3-digit #RGB to #RRGGBB; surface count of ignored/unparseable lines in UI or console.
Tests (wire into npm test if runnable in this environment; if not, state so explicitly and still deliver the test file):
- QA fixtures (1× mode, palette cap 16): all-empty sheet FAIL, 1 empty frame + 3 valid FAIL, jitter 3px FAIL, 200 colours FAIL, clean 16-colour binary-alpha sheet PASS.
- Determinism: identical input + config → identical raw RGBA pixel buffers across two runs (hash buffers, not PNG bytes).
- Alpha & export integrity: snapped alpha strictly binary (0/255); exported PNG download retains transparent pixels (not white-flattened).
- Palette parser: #RGB expands; unparseable lines counted.
- Aseprite JSON: meta.scale === "1", frame rects match exported PNG dimensions.
Report files changed, exact test output (or explicit cannot-run statement), root cause of the white-flattened download, and before/after QA gate results on the fixtures. Do not claim any fix you did not verify.
