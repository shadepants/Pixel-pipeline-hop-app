# Gemini Audit of Blanco's Sprite Hop Package — 2026-12-10
Source: Gemini audit pasted by Jordan 2026-12-10 17:35 CST. Gemini also lacked source access; source-level claims UNVERIFIED pending exported ZIP.

## Verdict
Package not ready to execute as written. Six material gaps Blanco's self-audit missed:
1. White-flattened download P1 omitted from Fix Batch 1 + §1 contradiction (white-flattened export vs verified binary-alpha sheet — two download paths must exist; repro which button flattens).
2. Whole-sheet empty check misses blank frames → per-frame opaquePixelCount > 0; define fringe = 0<alpha<255.
3. Aseprite contract ambiguous → pin meta.scale "1", coords = exported PNG pixels.
4. Lazy normals can break export → cache invalidation + synchronous on-demand compute at export.
5. 3×3 slicing non-integer on 1024 (341.33px/cell) → integer-safe boundary math / centred crop.
6. ±5% bbox height false-fails squash-and-stretch (crouch/tuck legitimately 15–30%) → ±20% warning + onion-skin, no auto-normalize.

## Other rulings
- Mode-aware QA correct with per-frame + Raw catastrophic FAIL (empty frame, exception, 0% transparent border).
- Determinism UNVERIFIED; check canvas colour-space/resampling, JSON timestamps, stage loops. RGBA buffer hash is right test.
- 2×2 single-call + per-cell regen = right default; 3×3/4×4 behind 5-gen adherence gate, chaining fallback.
- GIF: ship gifenc (~3KB gz) instead of hand-rolled LZW; hand-roll store-only ZIP only. Tests: independent decode, disposal-2 no ghosting, 16-col + 256-col, ZIP CRC-32.
- Performance ranking UNVERIFIED; profile slider re-runs, toDataURL, raw normals, rAF allocations before optimizing beyond debounce+lazy.

## Execution plan (Gemini, adopted)
Phase 0: export ZIP for real code audit; repro white-flatten path; baseline metrics on fixtures.
Phase 1: Fix Batch 1 v3 (7 items, alpha-preserving downloads first). Exit: transparent downloads verified, 0/4 false-pass, determinism hash, export walk-sequence match.
Phase 2: dynamic store + Frame Debugger. Exit: 2×2 parity metrics identical, debugger reflects live in stage.
Phase 3: single-call 2×2 + dual-ref cell regen (±20% warning). Exit: clean single-cell replace, shared alpha path.
Phase 4: gated 3×3 (integer-safe) / 4×4, gifenc GIF + store ZIP, 390px. Exit: decoder tests, zero overflow, pose manifests mapped.

## Blanco assessment
All six gaps valid; conceded. Note on #1: Jordan's sent sheet was white-flattened, Blanco's Engine Export download was transparent — path difference is real and unreproduced; Phase 0 repro is correct first step, and v3 item 1 correctly audits every download path rather than assuming one bug. gifenc adds a dependency — acceptable in Phase 4, outside Fix Batch 1's no-dependency fence.
