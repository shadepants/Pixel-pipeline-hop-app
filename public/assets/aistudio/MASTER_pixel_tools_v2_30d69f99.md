# MASTER — Pixel Tools (FINAL v2) — 2026-12-10

> **Status:** FINAL master document **v2**, 2026-12-10. Supersedes v1 (same day, preserved as `MASTER-pixel-tools-2026-12-10-v1.md`), which merged the Dec inventory + reconciliation + v2 prompt frame + AI Studio additions. v2 incorporates Jordan's actual research document, the **Exhaustive 2026 Audit**, as primary source and restructures to its six-tier scheme.
> **Sources merged (source files unmodified):**
> 1. `~/workspace/pixel-pipeline/Free_AI_Pixel_Art_Audit.pdf` (63 pp.) / clean text `free-ai-pixel-art-audit-2026-12-10.txt` (1,023 lines, ~118K chars, tab-structured; supplied by Jordan replacing the mangled pdftotext extraction) — **primary research source [AUDIT]**. Where Audit and older inventory conflict on licence, limits, grid integrity, hardware, or commercial rights, **Audit wins** (conflicts recorded §11). Remaining `[span_NNN]` citation artifacts in the clean text were stripped; genuinely ambiguous facts stay `[UNVERIFIED]`.
> 2. `~/workspace/pixel-pipeline/external-inventory-dec-2026.md` — earlier Dec master inventory [INVENTORY]; entries preserved where Audit is silent, superseded where Audit speaks.
> 3. `~/workspace/pixel-pipeline/inventory-reconciliation-2026-12-09.md` — lane-verified corrections [RECONCILIATION] (Ludo CLI, seed gaps, hardware fit).
> 4. Blanco AI Studio hands-on 2026-12-10 [VERIFIED 2026-12-10] — Sprite Hop, NB3 Playground, Sticker Clicker, One shot arcade, Image to Voxel Art, Isometric Town Builder (Audit predates these; Tier 2).
> 5. `~/workspace/reference/pixel-art-pipeline.md` — Jordan's stack state.
> 6. `~/workspace/pixel-pipeline/deep-research-prompt-v2-2026-12-10.md` — research prompt, Appendix A (prompt, not findings).

## Table of contents
1. Executive summary — Audit headlines + top picks for Jordan's hardware
2. Jordan's stack / where each tool fits
3. How to read this document (tiers, tags, hardware filter)
4. Tier 1A — Open-weight models, checkpoints & LoRAs
5. Tier 1B — Free local studios, editors & engine plugins
6. Tier 2 — Free-tier web apps (recurring credits) + AI Studio additions
7. Tier 3 — Free-to-start / one-time trial credits
8. Tier 4 — Post-processing, grid-recovery & matting
9. Tier 5 — CLI, agentic & MCP tools
10. Grid-recovery benchmark comparison [AUDIT]
11. Conflicts resolved (Audit vs inventory vs reconciliation)
12. Licence & commercial-safety landmines
13. Zero-cost stacks A/B/C, adapted to Jordan
14. Gaps & open questions
- Appendix A — Deep Research Prompt v2 (verbatim)

---

## 1. Executive summary

**Hardware/budget filter (applies everywhere):** Dell Latitude 5500 (i7-8665U, 16GB single-channel), HP A9 (8GB), Pixel 10 Pro XL. CPU-only local inference — no CUDA, no Apple MLX. $0 default; no paid runs/API keys/subscriptions without Jordan's explicit approval. Tools failing the filter are flagged `[NOT RUNNABLE HERE]` and never recommended as Jordan's stack.

### Audit headline findings [AUDIT], with Jordan-hardware reality checks
1. **Grid-pure adapters exist** — Apache-2.0-base adapters on FLUX.2-klein-4B / MOSS-Image-Base (rhinoc/xpixel-flux2 author-measured 98.8%–100% grid purity; Angais/MOSS-Image-PixelArt-16x16 0.988 median) produce true discrete lattices with binary alpha instead of painterly diffusion. **Reality check: [NOT RUNNABLE HERE]** — CUDA (~10.1 GB VRAM) or Apple MLX; Jordan's CPU machines cannot run them. The one true-native CPU generator in the Audit is **PXG-Tiny-AI** (483K params, MIT/CC0, 16×16, 38 classes, ~0.6 s/sprite on 2 cores) — narrow but genuinely runnable here, worth a trial for icons/items.
2. **Grid recovery is now a solved-ish deterministic layer** — @xprite/pixelate (MIT, CPU/WASM) is the strongest general static restorer in author benchmarks (uneven cells, drop shadows, painterly shading); Retro-Diffusion/pixel-art-fixer (MIT Rust, ~40 ms) wins batch upscales; **proper-pixel-art (ppa, already in Jordan's spine)** is #1 on off-white backgrounds and large pitch, lowest ΔE, and the animated GIF/MP4 pick. **Actionable warning:** Sprite Fusion Pixel Snapper (also in spine) leaves 91.0% semi-transparent alpha fringe in Xprite's benchmark — v3 needs a binary alpha-threshold pass after snapping before engine import (§10).
3. **MIT matting vs BRIA NC trap** — BiRefNet, Lucida, BEN2/BEN3 (open weights) are MIT commercial-safe; BRIA RMBG-2.0/3.0 are CC BY-NC, and **MIT rembg silently defaults to rmbg-2.0** unless overridden (`-m birefnet-general`). Lane already pins u2net deliberately; BiRefNet-general is the Audit-endorsed upgrade path. CPU route exists via rembg ONNX.
4. **MCP painting** — local MCP servers let coding agents paint native 1× canvases in Aseprite/Pixelorama with zero per-image cost. **Pixelorama-MCP** is the $0 end-to-end option (free editor, MIT, Godot .tres export, CPU-only) — the only Audit Stack C component that fits Jordan's hardware and budget without an Aseprite purchase. Hosted MCPs (PixelLab/Celgrid/PixelZ/Retro Diffusion) draw on free tiers; BYOK shells (PerfectPixel Studio, game-sprite-gen-mcp) are paid-upstream wrappers, not free.
5. **Hosted free-tier rights are worse than the old inventory claimed** — Scenario Free is non-commercial **and** requires a credit card; Recraft Free outputs are **owned by Recraft**, public, non-commercial; Sprite-AI Free is non-commercial/public-gallery. Audit overrides inventory on all three (§11). Commercial-safe recurring free tiers per Audit: PixelLab, Retro Diffusion, PixelZ (SpriteLab/SpriteCook allowed but public/non-exclusive).

**Top picks for Jordan, in order:**
1. **Keep the spine:** Solstice 80M + Prism (Apache-2.0, native 32×32 RGBA, ONNX Dell CPU ~7.4 s/sprite) → Pixelsmith/Pixelbolt → `pixel_pipeline.py` v3 (ppa + OKLab snap + palette.hex + atlas/autotile/QA + Godot .tres). Consolidation complete; **Cascade** first target (2026-12-10). Add the alpha-threshold pass after snapper (Audit fringe finding).
2. **Sprite Hop** (AI Studio/NB3) [VERIFIED 2026-12-10] — best upstream consistent-frame generator (doodle → Idle/Walk/Action, clean native alpha, two-beat chaining); painterly 256px, feeds v3, account-bound, export file still not in hand.
3. **New CPU-runnable candidates from Audit:** PXG-Tiny-AI (16×16 CC0 icons), @xprite/pixelate (grid recovery head-to-head vs ppa), Pixelorama-MCP (agent painting, $0), BiRefNet-general via rembg ONNX (matting upgrade), @ludoai/cli offline toolbox (already verified).
4. **Adjacent:** Sticker Clicker (Art Lab/Double Take) [VERIFIED]; NB3 Playground live = API-key spend gate.

## 2. Jordan's stack / where each tool fits

From `~/workspace/reference/pixel-art-pipeline.md` (2026-12-09; Cascade ruling 2026-12-10):
- **Admitted:** Pixelsmith 1.1.0, Solstice (ONNX Dell = production; LoRAs teacher-route only), Pixelbolt. Dell via Pixel jump (`ssh mob`), agy agent seat; Dell source builds blocked (no MSVC).
- **Spine:** `pixel_pipeline.py` v3 (make_set v2.2 OKLab snap + palette.hex, palette-merge, batch generator, finish_set normals + Godot .tres, walk cycle PASS, improvement A–F done). Two-path audit complete; both paths archived frozen/hash-locked.
- **Consolidation COMPLETE 2026-12-09** incl. Godot 4 `.tres` exporter — **editor import NOT CHECKED** (no Godot on Dell).
- **Cascade vertical slice** first: designed palette → terrain + hero walk + enemies/items → Godot export + import check. Slow Dungeon/Pixel Sim excluded for now.
- **Fit of Audit/inventory tools:** generation alternatives only on capability gap (web tiers account/credit-bound, against lane ruling); Tier 4 grid-recovery as head-to-head candidates vs ppa/snapper; Sprite Hop upstream for Cascade sets; Sticker Clicker/NB3 in Art Lab lane.

## 3. How to read this document

- **Tiers** follow the Audit: 1A open-weight models/LoRAs, 1B free local studios/editors/plugins, 2 recurring free web, 3 one-time trials, 4 post-processing/grid-recovery/matting, 5 CLI/agentic/MCP. One primary entry per tool; cross-references noted, not duplicated. Never conflate recurring vs one-time; BYOK flagged.
- **Source tags:** [AUDIT] primary research; [INVENTORY] older Dec inventory (only where Audit silent); [RECONCILIATION] lane-verified correction; [VERIFIED 2026-12-10] Blanco hands-on; [VENDOR-CLAIMED] card/marketing claim; [UNVERIFIED] not confirmed on primary source;  [UNVERIFIED] PDF extraction garbled it; [NOT RUNNABLE HERE] fails Jordan hardware filter; [EXPERIMENTAL] <20 stars/early.
- **Grid claims** are author/vendor-measured unless lane-measured (Solstice, ppa, snapper, Sprite Hop alpha/consistency).
- No invented prices/licences/quotas: absent facts stay [UNVERIFIED].
- **Tool count: 125 primary rows** — Tier 1A 25, 1B 21, 2 20 (incl. 6 AI Studio), 3 5, 4 29, 5 25. Audit contributes 106 rows; lane seeds/inventory/AI Studio add 19. Cross-references not double-counted.

---
## Tier 1A — Open-Weight Models, Checkpoints & LoRAs [AUDIT unless noted]

Open-weight generation splits on base-model licensing: Apache-2.0 4B–6B foundations (FLUX.2-klein-4B, Z-Image-Turbo, MOSS-Image-Base, Qwen-Image-2512, Wan 2.2) displaced SDXL/FLUX.1-dev for commercial work. FLUX.2-klein-9B is FLUX Non-Commercial — every 9B sprite LoRA inherits that. Almost everything here is CUDA/MLX: **[NOT RUNNABLE HERE]** except PXG-Tiny-AI (CPU) and Solstice (lane seed, ONNX CPU).

| Tool & URL | Primary Capability | Grid Integrity | Free Access Model & Limits | Commercial Rights | Integration/Export | Last Verified |
|---|---|---|---|---|---|---|
| **Solstice 80M + Prism** (ThalisAI) [RECONCILIATION/lane seed — absent from Audit & inventory] | Native 32×32 RGBA generator + text encoder; lane production generator | True native 32×32, binary alpha [lane-verified] | Apache-2.0 generator; ONNX Dell CPU ~7.4 s/sprite | Allowed (Apache-2.0) | ONNX Dell; LoRAs teacher-route only | **ADMITTED — production** |
| **XPixel FLUX.2** (rhinoc/xpixel-flux2) https://huggingface.co/rhinoc/xpixel-flux2 [NOT RUNNABLE HERE] | Image-to-pixel + transparent RGBA sprites 32/64px; outline controls, Side-by-Side alpha | True native 1× exact 8× blocks; author-measured 98.8%–100% purity (Exact Lattice Medoid) | Base FLUX.2-klein-4B Apache-2.0; LoRA/MLX weights CC BY-SA 4.0 (~92 MB / ~2.0 GiB 4-bit); CUDA ~10.1 GB VRAM 0.30–1.73s RTX 3090; MLX 3.3–3.8 GB RAM | Allowed images commercially; redistributing weights CC BY-SA share-alike | xpixel CLI, ComfyUI, Diffusers, MLX, Draw Things; 1× RGBA PNG | 2026-12 |
| **Limbicnation Pixel Art LoRA** https://huggingface.co/Limbicnation/pixel-art-lora [NOT RUNNABLE HERE] | Static character sprites 16/32-bit/chibi, transparent bg, CC0-trained | Mixed 512×512 RGBA; requires downscale/snap for strict 1× [AUDIT overrides inventory "true native"] | Apache-2.0 base + CC0 dataset (1,010 manifest / 500 training table); CUDA bf16 exact VRAM [UNVERIFIED], MPS | Allowed, CC0 provenance, Steam/B2B positioned | Diffusers, ComfyUI, Draw Things; 512×512 RGBA | 2026-05 |
| **adirik FLUX.2-klein-4B Pixel LoRA** https://huggingface.co/adirik/pixel-art-lora-flux.2-klein-4B [NOT RUNNABLE HERE] | Sprites, isometric towns/interiors/scenes, trigger PXART4 | Mixed 512×512 from 8× upscaled 64×64; benefits from snap | Apache-2.0 base; 370 MB rank-128; CUDA/MPS VRAM [UNVERIFIED] | Allowed Apache-2.0; sample provenance [UNVERIFIED] | ComfyUI, Diffusers, A1111, InvokeAI; PNG | 2026-08 |
| **Angais MOSS-Image PixelArt 16×16** https://huggingface.co/Angais/MOSS-Image-PixelArt-16x16 [NOT RUNNABLE HERE] | Single centered 16×16 icons on #FF00FF key | True native 1×; author 0.988 median purity, 79/80 clean key | Apache-2.0 MOSS-Image-Base; 550 CC0 synthetic icons; CUDA/MPS, 50-step ~9.1s A100 | Allowed Apache-2.0 + CC0 | Diffusers + color-key script; 16×16 RGBA | 2026-11 |
| **Angais Krea 2 PixelArt 16×16** https://huggingface.co/Angais/Krea-2-PixelArt-16x16 [NOT RUNNABLE HERE] | Single 16×16 icon + 2×2 sheet LoRAs, 6–8 steps | True native 1×; author 0.989 purity | Krea 2 Community License; CC0 dataset; CUDA VRAM [UNVERIFIED] | Restricted: commercial only <US$1M revenue; above use MOSS sibling | Diffusers + extraction; 16×16 RGBA / sheet | 2026-11 |
| **Wan 2.2 Pixel Animate** (styly-agents) https://huggingface.co/styly-agents/Wan2-2-pixel-animate [NOT RUNNABLE HERE] | Image-to-video sprite animation 8–45 frames | Faux pixel video 600×370/480p; purity [UNVERIFIED] | Apache-2.0 Wan2.2-I2V-A14B; 2.45 GB; CUDA or 8–16 GB GGUF; MPS high RAM | Allowed Apache-2.0; clip provenance [UNVERIFIED] | ComfyUI; video → sheet | 2025-12 |
| **16Bit Pixel MiniMax H3** (KennethFal) https://huggingface.co/KennethFal/16bit-pixel-lora-minimax-h3 [NOT RUNNABLE HERE] | SNES-era animated clips/sprite motion | Faux pixel video; pair with Krea2 Refiner | MiniMax H3 Community License; fal.ai endpoint paid; CUDA VRAM [UNVERIFIED] | Restricted/unclear, terms [UNVERIFIED] | ComfyUI, fal.ai, HF Space; MP4 → frames | 2026-09 |
| **Z-Image-Turbo Pixel Art Style** (tarn59) https://huggingface.co/tarn59/pixel_art_style_lora_z_image_turbo [NOT RUNNABLE HERE] | 8-step text-to-pixel sprites/scenes, 6B DiT | Faux pixel; snapped inside SpriteKiln | Apache-2.0 base+LoRA; CUDA/MPS VRAM [UNVERIFIED] | Allowed Apache-2.0; dataset provenance [UNVERIFIED] | Diffusers, ComfyUI, SpriteKiln; PNG | 2026-12 |
| **Pixel-artist-Z** (SkyAsl) https://huggingface.co/SkyAsl/Pixel-artist-Z [NOT RUNNABLE HERE] | Blocky characters, nouns fine-tune 512×512 | Mixed; requires snap | LoRA licence [UNVERIFIED]; Apache-2.0 base; CUDA/MPS | Unclear, licence missing | Diffusers, ComfyUI; PNG | 2025-12 |
| **PIXELART-REDMOND-ZIMAGETURBO** https://huggingface.co/artificialguybr/PIXELART-REDMOND-ZIMAGETURBO [NOT RUNNABLE HERE] | Retro scenes/characters/assets 8-step | Faux pixel | LoRA licence [UNVERIFIED]; Apache-2.0 base | Unclear | Diffusers, ComfyUI; PNG | 2026-07 |
| **Qwen-Image-2512 Pixel Art LoRA** https://huggingface.co/prithivMLmods/Qwen-Image-2512-Pixel-Art-LoRA [NOT RUNNABLE HERE] | 8/16-bit scenes, portraits, bosses, arcade text | Faux pixel 1024×1024 | Apache-2.0 base+LoRA [AUDIT resolves inventory licence gap]; CUDA high VRAM / 12–16 GB GGUF | Allowed Apache-2.0 (≠ NC Qwen-Image-2.1-Turbo) | Diffusers, ComfyUI; PNG | 2026-01 |
| **tiny.london Isometric LoRA** [EXPERIMENTAL] https://huggingface.co/ktoyame/tiny-london-lora [NOT RUNNABLE HERE] | Isometric map/building redraw from 3D renders | Faux pixel 1024×1024 | Qwen Research License via Qwen-Image-2.1-Turbo; 159 MB; CUDA | **Non-commercial** research only | ai-toolkit; PNG | 2026-12 |
| **FLUX.2-klein Sprite Sheet LoRA** (Mystic07) [EXPERIMENTAL] https://huggingface.co/Mystic07/flux-lora-spritesheet [NOT RUNNABLE HERE] | 4-dir LPC walk/action sheets, 18,706 LPC training sheets | Faux pixel sheet; snap+slice | FLUX NC via klein-base-9B; ~29 GB VRAM BF16 | **Non-commercial** without BFL licence | Diffusers, ComfyUI; PNG sheet | 2026-04 |
| **LPC Four-Direction Walk** (Baragi-AI) [EXPERIMENTAL] https://huggingface.co/Baragi-AI/LPC-FourDirection-Walk-Flux-Klein-9B [NOT RUNNABLE HERE] | 4-dir walk-cycle sheets | Faux pixel; purity [UNVERIFIED] | FLUX NC base-9B; adapter tag [UNVERIFIED]; ~29 GB | **Non-commercial** | Diffusers, ComfyUI; PNG | 2026-07 |
| **PIXELART-REDMOND-FLUXKLEIN9B** https://huggingface.co/artificialguybr/PIXELART-REDMOND-FLUXKLEIN9B [NOT RUNNABLE HERE] | Fantasy/retro/sci-fi/animals | Faux pixel | FLUX NC 9B base; ~29 GB / MPS | **Non-commercial** | ComfyUI, Diffusers; PNG | 2026-07 |
| **UmeAiRT Modern Pixel Art** https://huggingface.co/UmeAiRT/FLUX.1-dev-LoRA-Modern_Pixel_art [NOT RUNNABLE HERE] | Landscapes/scenes/characters 1024×1024 | Faux pixel | LoRA tagged MIT but requires FLUX.1-dev NC; 12–24 GB | **NC trap** — MIT tag cannot override base | Diffusers, ComfyUI; PNG | 2024-09 |
| **Retro-Pixel-Flux-LoRA** https://huggingface.co/prithivMLmods/Retro-Pixel-Flux-LoRA [NOT RUNNABLE HERE] | 8-bit sprites/characters/objects | Faux pixel | creativeml-openrail-m tag, FLUX.1-dev NC inference | **NC trap** | Diffusers, ComfyUI; PNG | 2024-11 |
| **Pixel Art XL** (nerijs) https://huggingface.co/nerijs/pixel-art-xl [NOT RUNNABLE HERE] | Isometric/non-isometric SDXL, LCM 4–8 step | Faux pixel | HF creativeml-openrail-m vs Civitai restrictions; 6–8 GB | Restricted/disputed; creator fee request (HF Disc. #7) | ComfyUI, A1111, Krita; PNG | 2026-12 |
| **Pixel Icon LoRA SDXL** (lizozom) [EXPERIMENTAL] https://huggingface.co/lizozom/pixel-icon-lora-sdxl [NOT RUNNABLE HERE] | 16×16 icons black bg | True native 1× author-measured | Adapter licence [UNVERIFIED]; SDXL OpenRAIL++; 6–8 GB | Unclear/high IP risk: training icons derived from third-party artwork | Diffusers, ComfyUI; 16×16 PNG | 2026-07 |
| **Pixel Art Diffusion XL** https://civitai.com/models/277680/pixel-art-diffusion-xl [NOT RUNNABLE HERE] | SDXL checkpoint 6.46 GB, scenes/sprites/anim | Faux pixel, imperfect pixels admitted | Free; creator "total freedom"; formal licence [UNVERIFIED]; 8 GB+ | Allowed per creator; metadata [UNVERIFIED] | ComfyUI, A1111, Krita; PNG | 2024-02 |
| **Pixel Art Styles** (ArsMJStyle) https://civitai.com/models/629354/pixel-art-styles [NOT RUNNABLE HERE] | Pony/Illustrious/Flux LoRA family | Faux pixel, style-inspired | Civitai free; licence [UNVERIFIED]; per-variant base licences | Unclear/restricted (Flux/Illustrious/Pony terms) | ComfyUI, A1111; PNG | 2026-12 |
| **Illustrious Pixel Art LoRAs** (Oktaze/Pixo/creativehotia) https://civitai.com/models/1288970/pixel-art-style-lora-or-illustrious [NOT RUNNABLE HERE] | Anime/JRPG sprites/monsters/weapons | Faux pixel | Fair AI 1.0-SD (v0.1/NoobAI) vs OpenRAIL-M (v2.0 STABLE); 6–8 GB | Restricted/high-risk; prefer v2.0 STABLE | ComfyUI, A1111, Krita; PNG | 2025-07 |
| **PXG-Tiny-AI** [EXPERIMENTAL] https://github.com/tarulahsan/PXG-Tiny-AI | Offline text-to-16×16 RPG sprites, 38 classes, verifier sampling | True native 1× exact grids, 32-colour palette, index0 alpha | MIT code, CC0 weights ~1 MB, 483K params; **CPU-only NumPy+Pillow ~0.6 s/sprite** | Allowed MIT/CC0; capped 16×16/38 classes | CLI, Python API, HF Space; 16×16 RGBA | 2026-08 |
| **Black Magik Pixel Art LoRAs** https://blackmagikstudios.itch.io/pixelart-loras [NOT RUNNABLE HERE] | 6 LoRAs FLUX.3 Klein, 16×16 icons–128×128 chars | True native vendor-claimed, unverified | Free/PWYW itch.io; licence [UNVERIFIED]; CUDA VRAM [UNVERIFIED] | Unclear | Local pipelines; PNG | 2026-12 |

## Tier 1B — Free Local Studios, Editors & Engine Plugins [AUDIT unless noted]

"Free local studio" ≠ free generation: PerfectPixel is BYOK-paid-upstream; PolyPix64 cloud modes, Sprite Fusion Godot, Ludo Unity gate generation. CPU-viable here: Pixel Forge, Krita (slow), cloud/remote-dependent entries, plus lane seeds.

| Tool & URL | Primary Capability | Grid Integrity | Free Access Model & Limits | Commercial Rights | Integration/Export | Last Verified |
|---|---|---|---|---|---|---|
| **Pixelsmith 1.1.0** [lane seed] | Animation authoring | Lane-verified | Admitted; licence [UNVERIFIED] in sources | [UNVERIFIED] | Feeds v3 spine | **ADMITTED** |
| **Pixelbolt** [lane seed] | Recipe-based authoring backbone | Lane-verified | Admitted; licence [UNVERIFIED] | [UNVERIFIED] | Feeds v3 spine | **ADMITTED** |
| **Cosprite** [lane seed] | Authoring seat | [UNVERIFIED] | Seed; verified seat per reconciliation | [UNVERIFIED] | — | Seed |
| **Pivxel** [lane seed] | Authoring; --mcp-stdio verified on Dell | [UNVERIFIED] | v0.2.0 installer Dell, unsigned | [UNVERIFIED] | MCP stdio | Installed Dell |
| **sprite-stacking** [lane seed] | Stacking technique/tooling | n/a | Seed-listed | [UNVERIFIED] | — | Seed |
| **GameAssetStudio** https://github.com/JaySpiffy/GameAssetStudio [NOT RUNNABLE HERE local gen] | Full 2D studio: sprites, pose kits, turnarounds, rigs, Wan/H3/LTX anim, autotiles, 9-slice, PBR maps, editor, audio | True native 1× BiRefNet + OKLab lock + bbox registration | MIT 265★; CUDA 12–16 GB+ Docker+ComfyUI; CPU/Mac via remote ComfyUI only | Allowed; core weights Apache/MIT; H3 Community; some weights [UNVERIFIED] | Godot .tres/Live Sync, Unity, LDtk, Tiled, Aseprite, 126-tool MCP | 2026-12 |
| **SpriteKiln** https://github.com/brunocpf/spritekiln [NOT RUNNABLE HERE] | 41 ComfyUI nodes/30 workflows: rotations, 35+ actions, paper-doll, Wang16/Blob47, SAM rig, normals, palettes | True native 1× snap + palette lock | GPL-3.0 60★; ~73 GB models; MPS tested 48 GB, CUDA author-untested | Allowed; core Apache-2.0; SAM Meta licence; some [UNVERIFIED] | ComfyUI; RGBA/APNG/GIF, Aseprite JSON, parts.json, Lospec palettes | 2026-12 |
| **PolyPix64** [EXPERIMENTAL] https://github.com/ilyassyaf/polypix64 [NOT RUNNABLE HERE local gen] | 13 MB Rust studio: sprites, Wan anim, turntable, char packs, BEN3 eraser, VFX, playtest | True native 1× anti-boil lock | Licence [UNVERIFIED] 3★; Win/Mac/Linux + mock mode; CUDA 8 GB ComfyUI GGUF + WebGPU | Unclear root licence; cloud BYOK paid | .ase, Godot .tres, Unity, Tiled, Phaser, GIF/APNG, 29-tool MCP | 2026-12 |
| **Krita AI Diffusion** https://github.com/Acly/krita-ai-diffusion | Live-canvas inpaint/outpaint/ControlNet, pixel LoRAs | Faux pixel, LoRA-dependent | GPL-3.0 11k★; local ComfyUI; CUDA ≥6 GB/ROCm/XPU/MPS/CPU slow | Allowed locally; rights follow checkpoint | Krita layers; managed/custom ComfyUI | 2026-12 |
| **Spriteloom** https://vkarach.itch.io/spriteloom [NOT RUNNABLE HERE] | Aseprite Lua + Python FLUX.2-klein-4B sprite/edit/inpaint/rotate/palette pin | Mixed, post-processed crop/quantize | Apache-2.0; ~15 GB; Windows+NVIDIA only 12+ GB, Legacy 8 GB; no CPU/Mac | Allowed Apache-2.0 both | Aseprite layers .aseprite/PNG/GIF | 2026-12 |
| **PerfectPixel Studio** https://github.com/gykim80/perfectpixel-studio | Desktop anim studio: prompt → 100+ actions/8-dir, matting, slicing, alignment, palette quantize | True native 1× post-process | MIT 664★ **BYOK-only** paid Gemini/OpenRouter/fal/Seedream keys; CPU desktop | App MIT; generation/rights per cloud provider | Sheet PNG, Aseprite JSON, manifest, GIF/APNG | 2026-12 |
| **SpriteBrew** https://github.com/GAlbanese09/spritebrew | Web editor/slicer/previewer/resizer + hosted AI (private Retro Diffusion) | True native 1× editor | AGPL-3.0 frontend 92★; editor free no account; hosted AI lifetime cap 30 Fast + 10 Plus/Pro/Anim | Editor allowed (AGPL re-host duty); free AI rights [UNVERIFIED] | Godot/Unity/GameMaker/RPG Maker/TexturePacker/.aseprite/PNG/GIF | 2026-12 |
| **Pixel Forge** [EXPERIMENTAL] https://github.com/misterw2000/pixel-forge | Offline Gradio image-to-pixel, ONNX rembg u2net, retro presets, dithering | True native 32–256 canvas | MIT 0★; offline after ~170 MB u2net; CPU/GPU | MIT code; u2net licence [UNVERIFIED] in repo | PNG/JPG/WebP 1×–8× | 2026 |
| **PixelForge AI** [INVENTORY — absent Audit] https://github.com/Suturobery/pixelforge-ai | Local-first editor + AI sprites/anim/tilesets/VFX, early 0★ | True native editor + AI | AGPL-3.0 | Allowed AGPL | MCP, Godot/Unity/Phaser, Aseprite | 2026-12 |
| **ComfyUI Sprite Generator** [EXPERIMENTAL] https://github.com/Tidwell32/comfyui-sprite-generator [NOT RUNNABLE HERE] | Pose-folder transfer via Qwen Image Edit, pixel LoRA, downscale 64px | Mixed high-res + downscale | Free workflow; licence/stars [UNVERIFIED]; CUDA VRAM [UNVERIFIED] | Unclear; weights-dependent | ComfyUI JSON; batch PNG | 2026-12 |
| **Unity-ComfyUI-Bridge** https://github.com/Amin-HP/Unity-ComfyUI-Bridge | Unity↔local ComfyUI workflows sprites/pixel/3D/audio | Inherits workflow | Free package; licence/stars [UNVERIFIED]; LAN ComfyUI GPU | Unclear code licence | Unity Texture2D/RenderTexture/GLB | 2026-12 |
| **AI Horde Godot Addon** https://github.com/Haidra-Org/AI-Horde-Godot-Addon | Crowdsourced free SD + Civitai LoRA gen in Godot | Faux pixel | MIT 68★; anonymous key free, kudos priority; CPU local, remote volunteer GPUs | MIT code; rights per checkpoint; **not private** | Godot ImageTextures, LoRA picker | 2026-12 |
| **Sprite Fusion for Godot** [EXPERIMENTAL] https://github.com/Hugo-Dz/spritefusion-godot | Godot dock 16–128 sprites/anim via Sprite Fusion cloud | True native 1× | MIT 11★; account required, free/trial [UNVERIFIED], paid $9/mo+ | Restricted/unclear generation | Godot project save | 2026-12 |
| **Ludo AI Unity Plugin** https://github.com/Ludo-AI/ludo-unity-plugin | Free Convert to Pixel Art + Normal Map (20 calls/5min), paid Ignis generation | Mixed grid recovery | Free plugin; API keys Pro $35/mo+; licence [UNVERIFIED] | Restricted API gate | Unity sheets/_normal/GIF/GLB | 2026-11 |
| **PixelAI for Aseprite** [EXPERIMENTAL] https://red335.itch.io/ [NOT RUNNABLE HERE] | Local AI gen in Aseprite |  [UNVERIFIED] | Free itch.io; licence [UNVERIFIED]; local GPU VRAM [UNVERIFIED] | Unclear | Aseprite plugin | 2026-10 |
| **Sprite Sheep** [EXPERIMENTAL] https://itch.io/tools/ai-assisted/free/tag-pixel_art [NOT RUNNABLE HERE] | Single sprite → animated transparent sheets, local GPU |  [UNVERIFIED] | Free itch.io; licence/model [UNVERIFIED] | Unclear | Transparent PNG sheets | 2026-12 |

## Tier 2 — Free-Tier Web Apps (Recurring Credits) [AUDIT unless noted]

Commercial-safe recurring free: PixelLab, Retro Diffusion, PixelZ. Allowed-but-public: SpriteLab, SpriteCook, Leonardo. **Non-commercial free: Scenario, Recraft, Rosebud.** Retro Diffusion and MagicPixel move here from inventory Tier 3 per Audit.

| Tool & URL | Capability | Grid | Free Limits | Commercial Rights (free) | Integration | Verified |
|---|---|---|---|---|---|---|
| **PixelLab** https://www.pixellab.ai/ | Sprites/UI, 4/8-dir, inpaint, text anim; paid skeleton/tilesets/maps/Game Builder | True native 1× binary alpha | 40 fast starter + 5/day bank 20, no card, ≤200×200; watermark [UNVERIFIED]; Aseprite extension separate $65 purchase reported, [UNVERIFIED] primary | **Allowed**, no training; privacy default [UNVERIFIED] | PNG/sheet/GIF/.aseprite/ZIP, API v2, MCP free | 2026-12 |
| **SpriteLab** https://spritelab.dev/ | Sprite/img2pixel/rotation/anim/packs≤9/editor/utilities; Micro paid | True native 1× | 25 + 5/day refill, no card; costs Epic1/Mythic6/Anim20–30; autotiles etc Ranger $7.99+ | Allowed **public/non-exclusive** | PNG/sheet/GIF; API/MCP top-up/paid | 2026-12 |
| **SpriteCook** https://www.spritecook.ai/ | Sprites/items/icons/anim/textures/tilesets/UI/style packs | Mixed third-party models via pixel pipeline | 40cr/30d no rollover, no card, 10 saved cap 2026-12-14; engine packs Starter $12+ | Allowed **public gallery** | PNG/ZIP free; engine packs paid; API/MCP free | 2026-12 |
| **Retro Diffusion** https://retrodiffusion.ai/ | RD Lite/Core/Pro, Retro Craft, 84+ styles, 4–16f anim, Wang tiles, Low-Poly 3D, free local Fixer etc | True native 1× purpose-built | Daily free ~3 RD Pro start + refresh exact [UNVERIFIED]; $0.50 starter (~10 Lite/5 Core); no card, **no watermark** | **Allowed** full ownership FAQ; privacy [UNVERIFIED] | 1× PNG/sheet/GIF, Blockbench, API v2, MCP | 2026-12 |
| **PixelZ** https://pixelz.io/ | Offline editor 1024², Core v1 AI, inpaint, anim, converter, free VFX | True native 1× editable layers | 9cr/mo no rollover, no card, 20 projects, offline editor no account, 1,000 free API calls/24h utilities | **Allowed** full ownership, no scraping/training, local data | PNG/GIF/.aseprite/VFX/API/MCP | 2026-12 |
| **Spritix** https://spritix.ai/ | Reference → animated sheets Idle/Walk/Run/Jump/Attack/8-dir, loop tools | Mixed; purity [UNVERIFIED] | 20cr/mo 30d validity, no card; **2 downloads/mo cap**; big sheets Starter $12+ | Allowed export-gated; explicit clause [UNVERIFIED] | PNG sheet/GIF/Atlas JSON/ZIP | 2026-12 |
| **SpriteGen.io** https://spritegen.io/ | Editor layers/frames/palettes/manual anim + AI gen | True native 1× editor | 5 AI cr/mo no rollover, no card, 10 saved, unlimited PNG, manual free; engine export Indie $12+ | Unclear [UNVERIFIED] | PNG free; Aseprite/Unity/Godot paid | 2026-12 |
| **MagicPixel** https://magicpixel.art/pricing | Editor + AI gen, library, paid game sync | True native editor; AI purity [UNVERIFIED] | 1 gen/day + manual editor; trial 32/64cr renders conflict; card/watermark [UNVERIFIED]; Hobby $10+ | Unclear [UNVERIFIED] | [UNVERIFIED]; sync paid | 2026-12 |
| **Leonardo.Ai** https://leonardo.ai/ | Concept/pixel-style/sprite ideation, canvas | Faux pixel | 150 tokens/day no rollover, no card, Auto model; private Essential $12+ | Restricted: non-exclusive licence, **all free public/remixable** | PNG; API separate | 2026-12 |
| **Scenario** https://www.scenario.com/ | 750+ asset models, textures, 3D, style training Pro | Mixed by model | 50cr/day no rollover; **credit card required** [AUDIT overrides inventory] | **Non-commercial free** personal/evaluation only; Starter $15+ | PNG/3D/API | 2026-11 |
| **Recraft** https://www.recraft.ai/ | Pixel/vector icons/illustrations | Faux pixel | 3 gen/style/day, 3 uploads/day primary page (30cr/day third-party [UNVERIFIED]) | **Non-commercial; Recraft owns free outputs, public**; Basic $10+ | PNG/SVG; API/MCP paid | 2026-12 |
| **NightCafe** https://creator.nightcafe.studio/tools/pixel-art-generator | Pixel templates 30+ models | Faux pixel | Daily credits exact [UNVERIFIED], no card/account initial | Allowed, no rights retained; privacy [UNVERIFIED] | PNG/JPG | 2026-12 |
| **Adobe Firefly** https://www.adobe.com/products/firefly/app.html | Pixel Art mode, Generative Fill, references | Faux pixel | Daily gens exact unpublished; Adobe ID, no card, C2PA | Allowed **Adobe models only**; partner models user risk; indemnity Enterprise | PNG/JPG, Photoshop sync paid | 2026-10 |
| **Rosebud AI** https://rosebud.ai/ | Browser AI game maker, embedded 2D/pixel assets | Mixed | 10,000 starting credits; weekly refill third-party [UNVERIFIED] | **Non-commercial free** third-party; primary terms [UNVERIFIED]; $30/mo reported | Hosted link; code $50/mo reported | 2026 |

### Tier 2 additions — Google AI Studio (Blanco 2026-12-10; Audit predates)
Hosted on Jordan's Pro account, preview-only; no quota/price text seen [VERIFIED] ≠ unlimited; output rights [UNVERIFIED].

| Tool | Capability | Grid | Access | Rights | Export | Verification |
|---|---|---|---|---|---|---|
| **Sprite Hop** https://aistudio.google.com/apps/bundled/sprite_hop | Photo/doodle → Idle/Walk1/Walk2/Action, 3 views, free-text action | Faux pixel painterly 256px, clean native alpha, feeds v3 | Gallery preview no Remix/key [VERIFIED]; Remix 429s, server GEMINI_API_KEY | [UNVERIFIED] | sprite-sheet.png 1024×256 + JSON schema [VERIFIED code]; file not in hand | Hands-on + code: two-beat chaining, gemini-nano-banana-3 native alpha; Dizzy Walk/Attack survived |
| **NB3 Playground** https://aistudio.google.com/apps/bundled/nb3_playground | Hard-mask, native alpha, layer decomposition, layered SVG [VENDOR-CLAIMED] | n/a editing | **Live API-key gated** [VERIFIED]; demo pre-baked | [UNVERIFIED] | Demo layer zip, SVG toggle | Demo only; quality unproven |
| **Sticker Clicker** https://aistudio.google.com/apps/bundled/sticker_clicker_fun | Die-cut stickers, Pixel/Kawaii/Ink styles, 3D rack, print | Faux pixel style | Live preview no key [VERIFIED] | [UNVERIFIED] | Download, A4 PDF dialog [VERIFIED; PDF unverified] | Hands-on excellent simple subject |
| **One shot arcade** https://aistudio.google.com/apps/bundled/one_shot_arcade | Photo → playable 8-bit maze sprite [VENDOR-CLAIMED] | Claimed 8-bit unverified | Two photo uploads required, no examples [VERIFIED] | [UNVERIFIED] | In-app game; export [UNVERIFIED] | Not run (photo rule) |
| **Image to Voxel Art** (gallery) | Voxel scenes from image [VENDOR-CLAIMED] | Voxel | Card only [UNVERIFIED] | [UNVERIFIED] | [UNVERIFIED] | Screenshot only |
| **Isometric Town Builder** (gallery) | 2:1 dimetric builder, 16/22 grids, 256 tiles [VENDOR-CLAIMED] | Tile grid claimed | Card only [UNVERIFIED] | [UNVERIFIED] | Tile catalogue pattern Nov 17 | Card only |

## Tier 3 — One-Time Trial Credits [AUDIT]

| Tool & URL | Capability | Grid | Free Limits | Commercial Rights | Integration | Verified |
|---|---|---|---|---|---|---|
| **Celgrid** https://celgrid.ai/ | Indexed sprites 4–64, Claude critique, anim, turnarounds, tilesets, 9-slice, free editor/Snapper | True native indexed 1–32 colours, 1-bit alpha | 25 one-time credits no card (~5–6 Fast) + $0.50 BYOK credit + 2 keys; editor/polish/exports $0 forever; BYOK Anthropic +15% | **Allowed 100% private/commercial Starter** | PNG/sheet, Godot .tres/.tscn, Unity, Phaser, Tiled, Aseprite JSON, API, MCP | 2026-12 |
| **pixie.haus** https://pixie.haus/ | Text/img pixel 32/64/128/Auto, anim, Lospec lock, bg removal, timeline | True native 1:1 snap | 50 one-time credits no card; anim ~60cr; packs 600cr+ | Unclear/conditional; gallery posts reusable reported | PNG/WebP/JPG, GIF/WebP/MP4/sheet | 2026-11 |
| **Sprite-AI** https://www.sprite-ai.art/ | Text sprite, 4–16f animator, bg removal, editor, converters | Mixed; purity [UNVERIFIED] | 15 signup +10 Discord =25, no card; plugin/MCP paid | **Non-commercial/public free**; commercial+private paid $8/mo or $10/100 | PNG sheet/JSON/GIF/ZIP | 2026-12 |
| **Ludo.ai** https://ludo.ai/ | Sheets/anim Ignis/Hydra/Griffin, 3D-to-pixel, audio/3D, offline CLI Tier 5 | Mixed low-res target | Trial exact [UNVERIFIED] primary; third-party 30 credits + **watermarked sheets** | Restricted; free rights [UNVERIFIED]; API/MCP Pro $35+ | PNG/GIF/MP3/GLB; engine via free CLI | 2026-12 |
| **MakePixel** https://makepixel.ai/ | Browser editor, live-canvas AI agent, anim, autotiles, linked assets, scenes, Godot | True native editor | Editor/anim/tilesets/import-export/50MB free; AI trial exact [UNVERIFIED]; Pro paywalls sync/history/playtest | Unclear [UNVERIFIED] | .aseprite, Godot, tilesets, PNG/GIF | 2026-12 |

## Tier 4 — Post-Processing, Grid-Recovery & Matting [AUDIT unless noted]

CPU-viable bench for Jordan: @xprite/pixelate, Retro fixer, proper-pixel-art (in spine), unfake.js, Sprite Fusion snapper (in spine, fringe warning), PixelRefiner, Real-PixelArt, SpriteGrid, palette snapper, sprite normals, rembg ONNX with pinned MIT weights.

| Tool & URL | Capability | Grid | Free Access | Commercial | Integration | Verified |
|---|---|---|---|---|---|---|
| **@xprite/pixelate** https://github.com/rhinoc/xprite-pixelate | Elastic DP grid recovery, tilt/shear, flat-bg keying | True 1× uneven cells, 0.1% fringe author bench, static | MIT 111★, web demo xprite.cc + npm | Allowed MIT | Browser WASM/Node CPU 0.17–1.07s; 1× RGBA PNG | 2026-10 |
| **Retro Diffusion Pixel Art Fixer** https://github.com/Retro-Diffusion/pixel-art-fixer | K-means structure voting, preserves rare highlights | True 1× fractional/AA/JPEG, 0.0% fringe, weak severe wobble | MIT 716★, Rust/Python CLI + browser; bulk API $0.002–0.005/img | Allowed MIT | Rust CLI 0.04–0.18s CPU; JSON metadata, ≤4MP PNG | 2026-12 |
| **Proper Pixel Art (ppa)** https://github.com/KennethJAllen/proper-pixel-art | Canny/Hough snapping static/GIF/MP4 | True 1× uneven, ΔE 0.64, shared mesh+palette anim | MIT 620★ CLI/API/Gradio/HF Space | Allowed MIT | Python CPU pip; PNG/GIF/MP4 | 2026-12 — **in spine** |
| **unfake.js & unfake.py** https://github.com/jenissimo/unfake.js | Rust-WASM fractional/elastic grid, quantization, alpha binarize, SVG | True 1× jittering cells ≥8px, static | MIT 1.0k★/66★, CLIs + jenissimo.itch.io/unfaker | Allowed MIT | Browser/CLI/Python/ComfyUI CPU; PNG/SVG | 2026-09 v1.4 |
| **Sprite Fusion Pixel Snapper** https://github.com/Hugo-Dz/spritefusion-pixel-snapper | Rust/WASM snapper, K-means, hex palette, batch | True 1× moderate; **91.0% alpha fringe — threshold pass required** | MIT 3.7k★ web/desktop/CLI/WASM/ComfyUI port | Allowed MIT | CPU; PNG | 2026-12 — **in spine** |
| **perfectPixel** https://github.com/theamusing/perfectPixel | FFT+Sobel ultra-fast grid estimation | True 1× mild uneven, 2–30ms, no alpha/GIF base | Licence [UNVERIFIED] README badge, 2.4k★; forks MIT | Unclear primary — inspect LICENSE | Python CPU pip; API/ComfyUI-PerfectPixel; PNG | 2026-12 |
| **Real-PixelArt** https://github.com/Bocchi-The-Glock/Real-PixelArt | FFT restorer, 1px protection, palettes, batch ZIP, GIF/WebP | True 1× local uneven, hard alpha toggle, shared grid anim | MIT 227★ web/desktop/CLI; web batch ≤50/256MiB | Allowed MIT | Browser/Win/Mac/Python CPU; PNG/ZIP/GIF | 2026-12 |
| **PixelRefiner** https://github.com/HappyOnigiri/PixelRefiner | Browser cleaner: AA removal, candidate grids, bg/hole fill, OKLab palettes, dither, outlines | True 1× static batch, clean alpha | MIT 304★ client-side pixel-refiner.app unlimited | Allowed MIT | Browser worker CPU zero upload; PNG/ZIP | 2026-12 |
| **SpriteGrid** [EXPERIMENTAL] https://github.com/marksverdhei/spritegrid | Idempotent gradient/SciPy grid recovery, bg removal, video | True 1× uniform pitch, idempotent, GIF/APNG/MP4/WebM shared grid | MIT 10★ CLI + ComfyUI | Allowed MIT | Python CPU; PNG/GIF/APNG/MP4 | 2026-12 |
| **PixelOE** https://github.com/KohakuBlueleaf/PixelOE | Hi-res photo/art → pixel art, outline expansion, LAB downsample | Converts to 1×; not pseudo-grid fixer; alpha [UNVERIFIED] | Apache-2.0 624★ PyTorch/Slang/ComfyUI | Allowed Apache-2.0 | GPU Slang >180 img/s 4090 author + CPU fallback | 2026-12 |
| **Black Magik Neural Pixelate V5** https://blackmagikstudios.itch.io/grimoire-neural-pixelate | Neural restoration + PixelSeg hard-edge matting | True 1× vendor 72.2% exact, 0% half-alpha; independent [UNVERIFIED] | Free/PWYW desktop Win/Mac/Linux; licence [UNVERIFIED] | Unclear EULA [UNVERIFIED] | Local ~2–3s/img; transparent PNG | 2026-12 |
| **ComfyUI Krea2/H3 Refiner** https://github.com/envy-ai/ComfyUI-Krea2-Pixel-Art-Refiner | OKLab palette, modal collapse, auto-mesh sheets, pose compositor | True 1× uneven + video batches flicker-free | MIT 39★ | Allowed MIT | ComfyUI CPU/GPU nodes | 2026-12 |
| **ComfyUI-PixelArt-Unfaker** https://github.com/CalaKuad1/ComfyUI-PixelArt-Unfaker | unfake.js node, exact 32/64, bg removal, batch anim lock | True 1× non-integer scales | MIT 20★ | Allowed MIT | ComfyUI; RGBA/mask/JSON | 2026-12 |
| **ComfyUI-Unfake-Pixels** [INVENTORY; Audit lists as unfake integration] https://github.com/tauraloke/ComfyUI-Unfake-Pixels | In-pipeline grid recovery node | True 1× | MIT | Allowed | ComfyUI Pixel Art Scaler; PNG | 2026-07 |
| **ComfyUI AI Pixel Art Enhancer** [EXPERIMENTAL] https://github.com/HSDHCdev/ComfyUI-AI-Pixel-Art-Enhancer | Grain modes, K-means+dither, palette swatch | Pixel-grain conversion, RGBA preserved | Licence/stars [UNVERIFIED] | Unclear | ComfyUI; image + 32×32 swatch | 2026-12 |
| **SpriteDX Anti-Corruption v1** [EXPERIMENTAL] https://huggingface.co/sprited/sprite-dx-anti-corruption-v1 | 13.3M U-Net denoise/quantize+matte | True 1× fixed 128×128 RGBA static | MIT safetensors | Allowed MIT | PyTorch CUDA/MPS/CPU; PNG | 2026-01 |
| **Pixilate** [EXPERIMENTAL] https://github.com/Shilo/pixilate | Browser exact-dimension converter, palettes, bg removal | True 1× exact dims static | MIT 4★ offline browser | Allowed MIT | Svelte CPU zero upload; PNG | 2026-12 |
| **AI Pixel Art Fixer** [EXPERIMENTAL] https://voidless-dev.itch.io/ai-pixel-art-fixer | Browser fractional-block rebuild, palette reduction | True 1× fractional static; no multi-frame jitter fix | Free browser; licence [UNVERIFIED] | Unclear | Client CPU zero upload; PNG | 2026-11 |
| **Super Pyxelate** [INVENTORY] https://github.com/sedthh/pyxelate | Image-to-8-bit, palette transfer, dithering | True 1× | MIT legacy v2.1.1 | Allowed | Python API/CLI PNG/RGBA | Legacy |
| **BiRefNet (+Lucida)** https://github.com/ZhengPeng7/BiRefNet | Hi-res matting/segmentation incl. toonOut, Lucida fine-tune | Soft matte; binarize for sprites | MIT code+weights 4.5k★ | Allowed; RMBG alternative | CUDA 2.0–5.5GB, ONNX/rembg CPU, ComfyUI; RGBA/mask | 2026-12 |
| **BEN2 & BEN3** https://huggingface.co/PramaLLC/BEN3 | DINOv3 segmentation static + transparent video | Matte static/video; threshold hard alpha | MIT open weights 465MB; fusion head paid API only | Allowed open weights | CUDA/WebGPU ONNX/ComfyUI; PNG/WebM | 2026-12 |
| **BRIA RMBG-2.0 & 3.0** https://huggingface.co/briaai/RMBG-2.0 | Segmentation / 8B generative matting | 8-bit matte; binarize | CC BY-NC 4.0 gated | **NC trap** without paid BRIA licence/API | CUDA [3.0 NOT RUNNABLE HERE]; Transformers.js | 2026-12 |
| **rembg & ComfyUI-RMBG** https://github.com/danielgatis/rembg | Multi-model matting suites, watch/API/video | Matte, decontamination | rembg MIT 26.1k★; ComfyUI-RMBG GPL-3.0 | **Default rmbg-2.0 NC — pin `-m birefnet-general`** | CPU ONNX or CUDA; CLI/API/Docker/ComfyUI | 2026-12 — lane pins u2net |
| **Sprite Fusion Sprite Normals** https://github.com/Hugo-Dz/spritefusion-sprite-normals | Pixel-exact normal maps static/anim sheets | Preserves 1×/alpha ≤256f/4MP | MIT ~894★ CLI/WASM/web | Allowed MIT | Rust/WASM CPU; _n.png/frames.json Godot/Unity | 2026-12 |
| **@xprite/lighter & phase** https://github.com/rhinoc/xprite-lighter | Faceted normals/relight/delight; 2.5D phase weather/VFX + Godot shaders | Preserves 1× discrete accumulation | MIT 40★/70★ | Allowed MIT | Browser/Node/WebGL2; npm, Godot shaders | 2026-12 |
| **Sprite Fusion Palette Snapper** https://github.com/Hugo-Dz/spritefusion-palette-snapper | OKLab palette reducer Lospec .hex/.gpl | Preserves 1×/alpha indexed ≤256 | MIT CLI/WASM/web | Allowed MIT | Rust/WASM CPU ms; indexed PNG | 2026-12 |
| **SpriteAI Sheet Inspector** [EXPERIMENTAL] https://github.com/spriteai-org | Offline Chrome slicer, foot-jitter, GIF unpacker + Unity importer | Preserves 1× Point filtering | Licence [UNVERIFIED] 0★ | Unclear | Chrome CPU; GIF/PNG/XML/JSON/Godot .tres | 2026-12 |
| **Hexprite** https://github.com/showmik/hexprite/releases | Alpha-island/grid slicer, GIF/video, code delta sync | Preserves 1× | Licence/stars [UNVERIFIED] | Unclear | Desktop CPU; PNG/GIF/C arrays/.hexp | 2026-08 |
| **Spritesheet-Maker** https://github.com/Kavex/Spritesheet-Maker | Pack/slice/edit/preview sheets | Preserves 1× static | 57★ licence [UNVERIFIED] | Unclear | Python/Tkinter CPU; sheet+JSON | 2026-12 |

## Tier 5 — CLI, Agentic & MCP [AUDIT unless noted]

Cost architectures: 100% local / draws on free hosted tier / BYOK paid upstream — stated per row. Cross-refs (not counted): GameAssetStudio 126-tool MCP and PolyPix64 29-tool MCP (Tier 1B), PixelZ VFX (Tier 2).

| Tool & URL | Capability | Grid | Cost Architecture & Limits | Commercial | Integration | Verified |
|---|---|---|---|---|---|---|
| **Aseprite AI Artist** https://github.com/with-pebbly/aseprite-ai-artist | 18-tool MCP + 62 craft rules + 2,000 palettes, text-grid painting, self-critique | True native Aseprite canvas | **100% local** MIT 847★; needs Aseprite 1.3+ paid/compiled | Allowed MIT, full ownership | Node CPU; Claude/Codex/Gemini/Cursor; .aseprite/sheet/GIF | 2026-12 |
| **diivi Aseprite MCP** https://github.com/diivi/aseprite-mcp | 123 tools: pixels/iso/text/dither/anim/tilemaps/lint/Lua | True native | **100% local** MIT 1.1k★; Aseprite + Python/uv/Docker | Allowed MIT | CPU; any MCP client; .aseprite/PNG/GIF/sheets | 2026-12 |
| **pixel-mcp & pixel-plugin** https://github.com/willibrandon/pixel-mcp | Go 48-tool MCP + slash commands, palette harmony, AA hints | True native indexed/RGB | **100% local** MIT 167★; Aseprite 1.3+ Go 1.23+ | Allowed MIT | CPU binary; Claude; PNG/GIF/sheet+JSON | 2026-12 |
| **Pixelorama-MCP** https://github.com/abidoo22/Pixelorama-MCP | MCP + PixMcpBridge for free Pixelorama, dither, 32× inspection, pixelizer | True native .pxo UndoRedo | **100% local $0 end-to-end** MIT 58★; no Aseprite purchase | Allowed MIT + free editor | Node CPU Pixelorama 1.1.10–1.2.4+; .pxo/PNG/GIF/APNG/Godot .tres | 2026-12 |
| **ComfyUI MCP & Agent Panel** https://github.com/artokun/comfyui-mcp | Author/wire/debug/run ComfyUI graphs, VRAM mgmt | Mixed, workflow-dependent | **100% local** Ollama or existing subscription; MIT 994★ | MIT code; rights follow weights | ComfyUI GPU [NOT RUNNABLE HERE]; Node | 2026-12 |
| **Ludo CLI Toolbox** https://ludo.ai/llms.txt | 32 offline tools slice/pack/collide/video/loop/recolor/audit exit 12 | Preserves 1× deterministic | **100% local MIT no account/key $0**; hosted gen/MCP Pro $35+ | Toolbox allowed; hosted paid-gated | Node CPU @ludoai/cli; Godot/Unity/Phaser/PixiJS/GIF | 2026-12 [RECONCILIATION verified] |
| **MingfengHong Pixel Art Studio Skill** [EXPERIMENTAL] https://github.com/MingfengHong/pixel-art-studio | SKILL.md + Pillow recipes sheets/autotiles/HUDs/GIFs | True native explicit grids | **100% local** MIT+CC0 6★; optional PixelLab API key | Allowed local | Python CPU agents; atlas/GIF | 2026-12 |
| **Synero Pixel Art Studio Skill** [EXPERIMENTAL] https://github.com/Synero/pixel-art-studio | Wu photo-to-pixel 40+ palettes + Pollinations images/video | Mixed; Pollinations ≤768 may need snap | **Free hosted** Pollinations no key ~1/60s; MIT 12★ | Code allowed; Pollinations terms [UNVERIFIED] | Python CPU + cloud; PNG/MP4/GIF | 2026-12 |
| **SaltyScientistStudios aseprite-mcp** [EXPERIMENTAL] https://github.com/SaltyScientistStudios/aseprite-mcp | 16-tool persistent MCP + recipe CLI, 22 anim presets, rig, ingest cleanup | True native + majority downscale | **Local $0; BYOK Replicate** optional generate; MIT 0★ | Local allowed; generate paid | Node CPU Aseprite; Godot .tres/Bevy/JSON/PNG/GIF | 2026-12 |
| **ayigityol aseprite-mcp** [EXPERIMENTAL] https://github.com/ayigityol/aseprite-mcp | 43-tool headless MCP, 1px algorithms, Lua sanitization | True native | **100% local** licence [UNVERIFIED] 8★ | Unclear licence | Node CPU Aseprite/Docker; .aseprite/PNG/GIF | 2026-12 |
| **sprite-forge-mcp** [EXPERIMENTAL] https://github.com/kitepon/sprite-forge-mcp | ComfyUI character bible → LoRA training → RGBA gates | Mixed; strict 1× [UNVERIFIED] | **100% local** MIT 5★ ~30GB VRAM [NOT RUNNABLE HERE] | MIT code; audit weights | Python + CUDA ComfyUI; RGBA PNG | 2026-12 |
| **Vollkorn-Games aseprite-mcp** [EXPERIMENTAL] https://github.com/Vollkorn-Games/aseprite-mcp | Stateless stdio+HTTP MCP draw_grid round-trips, zoom inspection | True native | **100% local** licence [UNVERIFIED] 3★ | Unclear licence | Node CPU Aseprite ≥1.2.10; PNG/GIF/sheet | 2026-12 |
| **DreamC0der-AI pixel-snap** [EXPERIMENTAL] https://github.com/DreamC0der-AI/pixel-snap | Autocorrelation grid snap skill icon/scene modes | Recovers 1× static | **100% local** Node+sharp licence [UNVERIFIED] 6★ | Unclear licence | Claude skill; PNG | 2026-03 |
| **PixelLab MCP** https://github.com/pixellab-code/pixellab-mcp | Remote MCP chars/anim/inpaint/tilesets + free utilities | True native | **Free hosted** 40+5/day ≤200×200 | Allowed commercial Free | api.pixellab.ai/mcp; ZIP/sheet/.aseprite/GIF | 2026-12 |
| **Celgrid MCP** https://celgrid.ai/api | 11-tool remote MCP indexed sprites, pixel_mask repair, engine packs | True native indexed 1-bit alpha | **Free hosted** 25 starter + $0.50 BYOK credit, 2 keys; BYOK Anthropic +15% | Allowed private/commercial | celgrid.ai/mcp; Godot/Unity/Phaser/Aseprite pack.zip | 2026-12 |
| **PixelZ MCP** https://pixelz.io/effects | Generate/animate/pixelize/remove-bg/VFX MCP | True native | **Free hosted** 9cr/mo + free VFX + 1,000 utility calls/24h | Allowed full ownership | Remote MCP; PNG/GIF/VFX/.aseprite | 2026-12 |
| **Retro Diffusion MCP** [EXPERIMENTAL] https://github.com/Retro-Diffusion/retro-diffusion-mcp | 41 hosted tools gen/anim/Wang/3D/fix + $0 QA/prep | True native | **Free hosted** $0.50 starter/daily; gens $0.03–0.18, fix $0.002–0.005 | Allowed commercial | mcp.retrodiffusion.ai/mcp; PNG/sheet/GIF/3D | 2026-12 |
| **SpriteCook MCP** https://www.spritecook.ai/llms.txt | Hosted MCP+skills sprites/anim/textures/packs | Mixed | **Free hosted** 40cr/30d no card | Allowed public; engine packs paid | Remote MCP/REST; PNG/ZIP | 2026-12 |
| **Sprite Fusion MCP & Skills** [EXPERIMENTAL] https://github.com/Sprite-Fusion/spritefusion-skills | 10 skills + OAuth MCP sprites/views/palettes/free normals/VFX | True native | **Paid-gated gen** $9/mo+ or trial [UNVERIFIED]; normals free | Restricted gen; terms [UNVERIFIED] | spritefusion.com/mcp; Godot/Unity/Unreal | 2026-12 |
| **game-sprite-gen-mcp** [EXPERIMENTAL] https://github.com/oliwenfly/game-sprite-gen-mcp | Fixed 8-frame sheets, bg removal, QC/retries/GIF | Mixed upstream-dependent | **BYOK paid only** OpenAI-compatible API; licence [UNVERIFIED] 10★ | Unclear/BYOK paid | Python CPU + remote API; sheet+GIF | 2026-12 |
| **PixelKiln CLI** [EXPERIMENTAL] https://github.com/gfargo/pixelkiln | Manifest CLI orchestrating PixelLab/RD/Scenario/local ComfyUI, provenance | True native tested MPS | **Hybrid** local ComfyUI [NOT RUNNABLE HERE GPU mode] or hosted accounts; licence [UNVERIFIED] 7★ | Unclear code; backend rights | TS CLI; Godot/Tiled + manifests | 2026-12 |
| **simplepixelart-mcp** [INVENTORY] https://mcpservers.org/servers/comficker/pixel-art-mcp | Image-to-pixel, palette extract/remap, integer upscale | True 1× | Free local/hosted 20 req/min no key; licence [UNVERIFIED] | [UNVERIFIED]; palettes CC BY 4.0 | npx/HTTP MCP; PNG/.gpl | 2026 |
| **Pixel Art Snap Skill** [INVENTORY] https://mcpmarket.com/tools/skills/pixel-art-snap | Grid detect, bg removal, crop/center, NN scale | Recovers 1× | Free CLI skill no key; licence [UNVERIFIED] | [UNVERIFIED] | Claude skill/CLI; RGBA PNG | 2026 |
| **SpriteLab MCP** [INVENTORY] https://spritelab.dev/docs/mcp | Sprites/anim/rotations | True native | **Paid top-up** from $5 on free plan | Allowed public (Tier 2) | MCP/REST; PNG/sheet | 2026 |
| **Ludo Hosted CLI/MCP** [INVENTORY+AUDIT] https://ludo.ai/pricing | Hosted generation sheets/tilesets/anim | Mixed | **Paid Pro $35+** mcp.ludo.ai/mcp; ≠ free offline toolbox | Restricted | CLI/MCP/REST; PNG/GIF/JSON | 2026 |

## 10. Grid-recovery benchmark comparison [AUDIT]

No independent third-party benchmark covers all leading fixers on a common holdout. Largest evaluations are author-published: @xprite/pixelate (1,746-case AI Suite + 7,651-case pixel-bench v1) and Retro-Diffusion/pixel-art-fixer (4,300 distorted inputs). Secondary metrics (pixel match, ΔE, fringe) measured only on each tool's exact-size successes — subsets vary, not strictly apples-to-apples.

| Tool | Strength | Weakness | Pick for |
|---|---|---|---|
| @xprite/pixelate | Uneven/wobble 72.7% gen_wobble, 83.6% AI Suite, 87.2% pixel-bench; ΔE 0.84, 0.1% fringe, flat-bg keying | Static only | **Static production**, drop shadows/painterly/drift |
| Retro-Diffusion fixer | Upscales 77.8% pixel-bench, 77% exact/94% alignment author bench; rare 1px accents, 0.0% fringe, 0.04–0.18s | Wobble 30.8% | High-throughput resampled upscales |
| proper-pixel-art (ppa) | #2 AI Suite 72.2%, #1 off-white 82.1%, large pitch 78.0%, ΔE 0.64 lowest, GIF/MP4 shared mesh | 16.5% pixel-bench upscales | Animation + spine default |
| unfake.js v1.4 | Fractional + Elastic Grid, 293/300 bghira author-verified, alpha binarize | Core static; old unfake.py 3% pixel-bench | Fractional scales; ComfyUI batch lock |
| Sprite Fusion Snapper | Folder batch, palette clamp | 56.8% AI, 6.6% pixel-bench, ΔE 1.93, **91.0% alpha fringe** | Spine use **only with alpha-threshold pass** |
| perfectPixel | 2–30ms, 53.3% AI Suite | ΔE 2.42, 0% drop shadows, licence [UNVERIFIED] | Speed, licence check first |
| Real-PixelArt / PixelRefiner / SpriteGrid | 1px protection+GIF; interactive candidates+AA; idempotent+video shared grid | Benchmarks [UNVERIFIED] | Animation / ambiguous grids |
| PixelOE | Hi-res→pixel conversion, >180 img/s 4090 author | Not pseudo-grid fixer; alpha [UNVERIFIED] | Photo/illustration conversion |

Animation rule: per-frame static snapping of Wan/MiniMax video = pixel boiling. Use proper-pixel-art, Real-PixelArt, SpriteGrid, or Krea2 Refiner pose compositor.

## 11. Conflicts resolved

Audit wins over inventory unless noted; reconciliation wins on lane-verified facts.
1. **Scenario:** inventory "allowed, user owns, 50 daily" → **Audit: non-commercial personal/evaluation + credit card required.** Moved to avoid-list for commercial work.
2. **Recraft:** inventory "50 daily, commercial included" → **Audit: 3 gen/style/day primary, Recraft owns free outputs, public, non-commercial.**
3. **Sprite-AI:** inventory allowed/unverified trial → **Audit: non-commercial/public free; commercial+private paid.**
4. **Leonardo:** inventory allowed/public display → **Audit refined: non-exclusive commercial licence, all free public/remixable.**
5. **Retro Diffusion:** inventory Tier 3, 50 starter non-recurring → **Audit Tier 2 daily free + $0.50 starter, no watermark.** Exact daily count [UNVERIFIED].
6. **MagicPixel:** inventory Tier 3 1-day/32cr → **Audit Tier 2 1/day + trial 32 or 64cr (count conflict unresolved).**
7. **MakePixel:** inventory Tier 4 converter → **Audit Tier 3 editor/AI agent; converter facts merged, single entry.**
8. **SpriteCook/PixelZ/PixelLab/SpriteLab quotas:** reconciliation-unverified → Audit figures adopted (40/30d public; 9/mo full ownership local; 40+5/day; 25+5/day public). PixelLab Aseprite extension $65 reported [UNVERIFIED] primary.
9. **xpixel purity:** inventory >99.4% → **Audit author-measured 98.8–100% exact lattice.**
10. **Limbicnation grid:** inventory true native → **Audit mixed 512×512, requires snap.**
11. **Qwen-Image-2512 LoRA licence:** inventory [UNVERIFIED] → **Audit Apache-2.0 base+LoRA** (distinct from NC Qwen-Image-2.1-Turbo).
12. **PolyPix64 MCP count:** inventory 23 → **Audit 29 tools** (version ambiguity noted).
13. **Ludo:** inventory paid CLI/MCP → **reconciliation + Audit agree: @ludoai/cli offline toolbox free MIT 32 tools no account/key; hosted generation/MCP/Unity API Pro $35+.** Hosted trial/watermark: Audit third-party 30cr + watermarked sheets, primary [UNVERIFIED].
14. **perfectPixel licence:** inventory open-source allowed → **Audit [UNVERIFIED] primary README; forks MIT.** Inspect before commercial use.
15. **SpriteGrid / pixfix:** inventory omitted unresolved → **Audit includes SpriteGrid [EXPERIMENTAL] MIT; pixfix remains absent/unresolved.**
16. **Sprite Fusion Snapper:** v1 positive spine entry → Audit adds 91.0% fringe + weak pixel-bench; **kept in spine with mandatory alpha-threshold pass.**
17. **Seed tools absent Audit** (Solstice, Pixelsmith, Pixelbolt, Cosprite, Pivxel, sprite-stacking): preserved as lane seeds, not Audit findings. PixelForge AI [INVENTORY] kept distinct from Pixel Forge (misterw2000) [AUDIT].
18. **rembg:** lane pins u2net deliberately; Audit adds default is NC rmbg-2.0 and BiRefNet-general is preferred MIT pin.

## 12. Licence & commercial-safety landmines [AUDIT + lane]

1. **Base-weight inheritance:** permissive LoRA badge never overrides NC base. UmeAiRT (MIT tag) and Retro-Pixel (OpenRAIL-M) require FLUX.1-dev NC. FLUX.2-klein-4B Apache-2.0 vs 9B/base-9B NC (Mystic07, Baragi-AI, REDMOND-FLUXKLEIN9B). Qwen-Image-2512 Apache vs Qwen-Image-2.1-Turbo Research NC (tiny.london). Krea 2 commercial only <US$1M revenue. xpixel weights CC BY-SA 4.0 share-alike on redistribution; images commercial.
2. **HF vs Civitai / Illustrious:** nerijs OpenRAIL-M on HF vs Civitai restrictions + creator fee email. Illustrious/NoobAI Fair AI/copyleft/commercial prohibitions; prefer clean Apache bases, v2.0 STABLE if Illustrious.
3. **Silent NC matting:** BRIA RMBG-2.0/3.0 CC BY-NC gated; rembg defaults rmbg-2.0 — pin `-m birefnet-general` or BiRefNet/Lucida/BEN2/BEN3 open weights. ComfyUI-RMBG bundles MIT + NC weights/adapters. BEN fusion head paid only.
4. **Hosted traps:** Recraft owns/public/NC; Scenario personal/evaluation + card; Sprite-AI commercial paid only; Rosebud reported $30/mo gate; SpriteLab/SpriteCook/Leonardo public; pixie.haus gallery reuse; Ludo free watermark reported; Spritix 2 downloads/mo. Safe contrasts: Celgrid private/commercial/$0 exports; PixelLab/PixelZ/Retro Diffusion commercial without public mandate (PixelLab/RD privacy defaults [UNVERIFIED]; PixelZ local).
5. **BYOK shells:** PerfectPixel Studio and game-sprite-gen-mcp are MIT/free shells requiring paid upstream tokens — not $0 generation. Sprite Fusion MCP generation paid, normals free. Celgrid BYOK = own Anthropic key + 15% fee.
6. **Provenance:** lizozom icons derived from third-party artwork. Prefer CC0-trained Limbicnation, Angais MOSS, PXG-Tiny-AI, or Firefly first-party (partner models user responsibility).
7. **Copyleft/code:** SpriteKiln GPL-3.0, Krita GPL-3.0, SpriteBrew AGPL frontend, PixelForge AI AGPL, ComfyUI-RMBG GPL-3.0 — rehost/distribution duties. Unverified licences: PolyPix64 root, PixelAI, Sprite Sheep, perfectPixel primary, Black Magik EULA, several Tier 4/5 [EXPERIMENTAL] repos, lane seeds Pixelsmith/Pixelbolt/Cosprite/Pivxel/sprite-stacking, AI Studio outputs.

## 13. Zero-cost stacks A/B/C, adapted to Jordan

**Stack A — Browser-only [AUDIT], Jordan verdict: optional, account-bound.** Generate PixelLab Free / Retro Diffusion Free / Celgrid Starter / PixelZ Free → matte PixelRefiner or PixelZ bg removal → snap @xprite/pixelate WASM + Palette Snapper → animate/light Celgrid Studio, PixelZ VFX, Sprite Normals → export Godot/Unity/Phaser/Tiled/Aseprite via Celgrid/SpriteBrew, QA sheet inspector. Fits hardware (browser) but conflicts with lane local/$0 ruling and account/credit dependence; Sprite Hop already covers upstream consistency. Use only for capability gaps, commercial-safe four only.

**Stack B — Local/offline [AUDIT as specced NOT RUNNABLE HERE; Jordan CPU version below].** Audit CUDA path (GameAssetStudio + FLUX.2-klein-4B/Limbicnation/xpixel, MOSS icons, Qwen pose kits, Wan anim, BiRefNet/BEN3, @xprite/Retro fixer, proper-pixel-art/SpriteGrid/Krea2) and Apple path (xpixel MLX 16GB, SpriteKiln 32–48GB) require CUDA/MLX — flagged, not Jordan's stack. **Jordan Stack B:** Solstice ONNX Dell → Pixelsmith/Pixelbolt → pixel_pipeline.py v3 (ppa/snapper+alpha threshold/OKLab palette/atlas/Godot .tres) + PXG-Tiny-AI CPU icons trial + @xprite/pixelate head-to-head + rembg pinned MIT weights + @ludoai/cli offline + finish_set normals. Cascade vertical slice is the proving run.

**Stack C — Agentic/MCP [AUDIT], Jordan version:** Pixelorama-MCP + free Pixelorama ($0, CPU, Godot .tres) as agent canvas; Aseprite MCPs only if Aseprite owned/compiled. Hosted MCPs PixelLab/Celgrid/PixelZ/Retro Diffusion draw free tiers (accounts); local GPU comfyui-mcp/GameAssetStudio MCP [NOT RUNNABLE HERE]. Deterministic post: @ludoai/cli toolbox + @xprite/pixelate/pixel-snap + sprite normals + ludo export into assets/. Coding agent assumed available; no per-image spend without Jordan approval.

## 14. Gaps & open questions

- Sprite Hop export PNG/JSON still not confirmed in hand; pipeline fidelity run pending file. Remix generation 429, keyless Remix unproven; NB3 live API-key gate = spend decision. AI Studio output rights [UNVERIFIED]. One shot arcade untested (photo rule); Image to Voxel / Isometric Town card-only.
- Godot editor import of v3 .tres NOT CHECKED. Cascade art direction, palette size, tile size 32 vs 16, import route open. Watch-mode defaults.qa loop untested; rembg+GIF combo unexecuted. Add/verify alpha-threshold pass after snapper (Audit fringe).
- New trials queued by evidence, not yet run: PXG-Tiny-AI on Dell CPU, @xprite/pixelate vs ppa head-to-head on Cascade/Sprite Hop frames, Pixelorama-MCP $0 canvas, BiRefNet-general ONNX vs u2net pin.
- Audit [UNVERIFIED] residue: exact daily quotas/watermarks/privacy defaults (Retro Diffusion, PixelLab, NightCafe, Firefly, Rosebud, MagicPixel trial count, Ludo trial), licences (PolyPix64, PixelAI, Sprite Sheep, perfectPixel, Black Magik, Tier 4/5 experimentals), VRAM figures, commit dates, Sprite Sheep/PixelAI direct URLs (Audit gives author/tag pages only), Illustrious grouped row single URL, benchmark author-published only.
- Seed licences/details still unverified in sources: Pixelsmith, Pixelbolt, Cosprite, Pivxel, sprite-stacking.
- Head-to-heads missing: Solstice vs Sprite Hop→v3 on same Cascade brief; grid fixers on lane frames; matting pins on lane sprites.

---
## Appendix A — Deep Research Prompt v2 (verbatim; prompt, not findings)

> Reproduced from `~/workspace/pixel-pipeline/deep-research-prompt-v2-2026-12-10.md` for the next audit run. Its hardware filter, seed list, tier discipline, schema, and landmine sections are the frame used above.

# Deep Research Prompt v2: Exhaustive 2026 Audit of Freely Available AI Pixel Art Tools & Asset Pipelines

## Role & Objective
Act as a principal technical researcher and game-dev asset pipeline auditor. Conduct an exhaustive, multi-source web investigation to compile the definitive, up-to-date inventory of **freely available AI pixel art tools** across every ecosystem (open-weight models/LoRAs, local GUI studios, ComfyUI/Aseprite/Krita/Godot/Unity plugins, hosted web apps, post-processing/grid-recovery utilities, and CLI/MCP servers).

Your goal is maximum recall *and* zero hallucination: surface niche, indie, and newly released tools that standard top-10 lists miss, while ruthlessly verifying every URL, license, free-tier limit, and paywall against primary sources — with a citable source for every such claim.

## Who This Inventory Is For (Filter Everything Through This)
The reader builds tile-based 2D games (Godot 4 and web/PixiJS targets) on **CPU-only Windows hardware** (Intel i7-8665U / 16 GB RAM; AMD A9 / 8 GB) — **no NVIDIA CUDA, no Apple Silicon MLX**. Budget is **$0**: no paid tiers, and a strong preference for tools needing **no account at all**. A tool that cannot run on this hardware, or that requires a paid plan to be useful, is not disqualified from the inventory — but it must be flagged `[NOT RUNNABLE HERE]` / `[PAID-IN-PRACTICE]` wherever it appears, and it must never appear in a recommended stack for this reader.

## Seed List (Mandatory Coverage)
The following tools are known to exist and are in scope. Each one **must** appear in the inventory, or be listed in an "Excluded Seeds" appendix with the specific reason (dead link, out of scope, superseded — with evidence). Silently omitting a seed is a failure of the audit.
- **Solstice 80M + Prism** (ThalisAI, Hugging Face — native 32×32 RGBA generator + text encoder)
- **Pixelsmith** (animation authoring), **Pixelbolt** (recipe-based authoring), **Cosprite**, **Pivxel**, **sprite-stacking**
- **Proper Pixel Art (`ppa`)**, **Sprite Fusion palette-snapper + sprite-normals**
- **@ludoai/cli** — audit the *offline toolbox* separately from Ludo's hosted generation; do not conflate their access models.

## Mandatory Search Surfaces (Do Not Rely on Generic Blog Listicles)
Systematically query and cross-reference **all** of the following ecosystems:
1. **Model & Weight Hubs:** Hugging Face (Models + Spaces for FLUX.2-klein, FLUX.1, SDXL, Illustrious, Pony, Qwen-Image, Z-Image-Turbo, Wan 2.2 pixel/sprite LoRAs and checkpoints) and Civitai (`pixel art` / `pixelart` / `sprite` tags — explicitly note license differences between HF and Civitai). **Also search beyond the LoRA ecosystems** for small native-grid models: terms like `native pixel`, `32x32 sprite`, `binary alpha`, `rectified flow pixel`, `indexed sprite generation` — the most relevant local generators may not be LoRAs at all.
2. **Code & Plugin Repositories:** GitHub (search topics/repos for pixel-art grid recovery, sprite snapping, ComfyUI custom nodes, Aseprite Lua/AI extensions, Krita AI Diffusion, Pixelorama/LibreSprite AI plugins, Godot/Unity AI sprite plugins, and local Rust/Python/MLX studios).
3. **Indie & Browser Ecosystems:** itch.io (free/open-source pixel art AI tools, grid fixers, palette quantizers), standalone browser studios, and WebGPU/WASM utilities.
4. **Agentic & MCP Registries:** GitHub, Glama, Smithery, LobeHub, and official vendor docs for pixel-art MCP servers, Claude Code / Cursor skills, and CLI wrappers.
5. **Hosted Web Platforms:** Dedicated AI sprite/tileset generators, plus general generators *only* if they have a documented dedicated pixel-art mode or free tier with verified sprite workflows.

## Strict Classification Tiers
Group every tool into **one primary tier**. Never conflate recurring free tiers with one-time starter credits, and never list a BYOK-only wrapper as "free" without flagging the upstream API requirement. Tools spanning tiers get **one full row in their primary tier** plus a one-line cross-reference (`→ also Tier 5`) in the other tier — never duplicate full rows, which diverge.

1. **Tier 1A — Open-Weight Models, Checkpoints & LoRAs (Local / Self-Hosted)**
2. **Tier 1B — Free & Open-Source Local Studios, Editors & Engine Plugins**
3. **Tier 2 — Free-Tier Web Apps (Recurring Credits):** regenerating daily/weekly/monthly allowance; state exact cadence, rollover/cap, resolution caps, watermark status.
4. **Tier 3 — Free-to-Start / One-Time Trial Credits:** non-recurring signup credits, **no credit card required** (plus any permanently free editor/export features bundled).
5. **Tier 4 — Free AI Post-Processing, Grid-Recovery & Utility Tools:** distinguish static-image vs. animated GIF/MP4 support.
6. **Tier 5 — CLI, Agentic & MCP Tools:** state explicitly whether 100% local, drawing on a free hosted tier, or requiring a paid upstream key/top-up.

## Required Data Schema (Markdown Table per Tier)
For **every** entry, populate all columns. Where a fact cannot be verified on a primary source, write `[UNVERIFIED]` — never guess.

1. **Tool & Direct URL** (official repo/HF page/product site; no aggregator redirects unless no official site exists)
2. **Primary Capability** (static sprites, walk-cycle/animation, 4/8-dir rotation, seamless tilesets, **autotiling** — which bitmask format, isometric, VFX, normal maps, image-to-pixel, grid-fixing)
3. **Grid Integrity** (`True native 1×` / `Mixed` / `Faux pixel — requires downscale/snap`; Tier 4: `Recovers true 1× grid` + uneven-cell/GIF handling). **Tag every grid claim `[VENDOR-CLAIMED]` unless you independently measured it** (inspected sample output at pixel level, cell-purity count, etc.) — vendor marketing is not evidence.
4. **Set Consistency & Palette Discipline** (can it hold one character/style/palette across a multi-sprite set? indexed-palette output? palette lock/import? shared-palette batch mode?) — this is the hard problem in production; "generates a sprite" is not enough.
5. **Free Access Model & Exact Limits** (exact license, OR exact recurring/one-time credit count, resolution cap, watermark policy)
6. **Reference-Asset Cost** (hosted tools only: credits needed for ONE finished reference asset — a 4-direction animated character, and separately one autotile-ready tileset — expressed also as days of free allowance. Credit counts without asset economics are meaningless.)
7. **Licenses & Rights — three separate facts:** (a) code license, (b) weights/model license, (c) output/commercial rights on the free tier (Allowed / Restricted / Non-Commercial / Unclear). Flag hidden paywalls (gated tilesets, gated MCP/API, non-commercial weights) and free-tier training-use / public-remix clauses.
8. **Account Friction** (no account / email signup / card required; does the free tier train on your inputs or publish them?)
9. **Hardware / Runtime** (Browser/WASM, WebGPU, NVIDIA CUDA + est. VRAM, Apple Silicon MLX, CPU-only; **Windows support yes/no**; headless/batch/CLI operation yes/no). Flag `[NOT RUNNABLE HERE]` per the reader profile above.
10. **Integration & Export** (PNG, RGBA binary alpha, indexed palette, sprite sheet + JSON, GIF, `.aseprite`, Godot `.tres`/`SpriteFrames`/`TileSet`, Unity, Phaser, Tiled, ComfyUI, REST API, MCP)
11. **Activity & Verification Dates — two separate facts:** (a) last release/commit `YYYY-MM`, (b) date *you* verified pricing/license on the primary source. Exclude dead links and abandoned repos with broken dependencies; flag new (<20 stars) or unmaintained repos `[EXPERIMENTAL]` / `[LEGACY]`.
12. **Sources** — for every license, quota, and rights claim: the primary-source URL you checked (LICENSE file, model card, `/pricing`, `/terms`). A claim without a source link is treated as `[UNVERIFIED]`.

## Strict Verification & Anti-Hallucination Rules
- **Primary sources only** for licenses, credit counts, and commercial rights: actual `LICENSE` files, `README.md`, HF model cards, `/pricing` & `/terms` pages. Third-party summaries are leads, not evidence.
- **Explicit uncertainty tagging:** anything not explicitly stated on the primary source is `[UNVERIFIED]`. Never extrapolate a quota or a right.
- **Failure protocol:** if a tool cannot be verified at all (site unreachable, no license, no pricing), list it in an "Unverifiable" appendix stating what you checked and what failed — do not silently drop it, and do not pad the main tables with it.
- **No padding:** exclude generic editors (GIMP, Krita, Aseprite, LibreSprite) unless listing a specific AI plugin for them; exclude generic AI generators without a dedicated pixel-art mode or documented free sprite workflow.
- **Offline vs. hosted split:** when a product has both a local/offline component and a hosted/paid component (e.g., a free CLI toolbox beside paid generation), audit and report them as separate access models. Conflating them is a known error class.

## Required Synthesis Sections (After the Tables)
1. **Grid-Recovery Benchmark Comparison:** compare the top open-source grid fixers (e.g., `xprite-pixelate`, `Retro Diffusion pixel-art-fixer`, `Sprite Fusion Pixel Snapper`, `Proper Pixel Art`, `perfectPixel`, `PixelRefiner`, `unfake.js`, `PixelOE`) on uneven cell widths, anti-aliasing, transparency, and animated GIF/video inputs. State plainly whether the comparison is documentation-based or fixture-tested; if fixture-tested, describe the shared fixture.
2. **License & Commercial-Safety Landmines:** the biggest traps (FLUX.1 [dev] non-commercial LoRAs, share-alike weight licenses such as CC BY-SA, Civitai vs. HF license conflicts, CC BY-NC background-removal weights like RMBG-2.0 vs. MIT BiRefNet, free-tier "public remix" and training-use clauses).
3. **Top 3 Zero-Cost End-to-End Stacks** (Generation + Background/Alpha + Grid Snapping + Animation + Engine Export), each stating total accounts required and any `[NOT RUNNABLE HERE]` exclusions applied:
   - **(a) Browser-Only, Zero-Setup**
   - **(b) Local / Offline, CPU-Only Windows** (the reader's hardware — no CUDA, no MLX; if no complete stack exists, say so and name the missing stage)
   - **(c) Agentic / MCP-Driven Coding Workflow** (Claude Code / Cursor / Gemini CLI)
   A CUDA/MLX stack may be included as a bonus (d), clearly labelled as not runnable on the reader's hardware.
4. **Excluded Seeds & Unverifiable Appendix** (per the seed list and failure protocol above).

