import type { GridRecoveryMethod } from '../types.ts';

export type ToolTier = '1A' | '1B' | '2' | '3' | '4' | '5';

export type CommercialStatus = 'safe' | 'public' | 'non-commercial' | 'unclear';

export interface PixelToolEntry {
  id: string;
  name: string;
  tier: ToolTier;
  url?: string;
  capability: string;
  gridIntegrity: string;
  accessModel: string;
  commercialStatus: CommercialStatus;
  commercialNote: string;
  cpuRunnable: boolean;
  hardwareNote: string;
  inSpine?: boolean;
  inAppPreset?: GridRecoveryMethod;
}

export interface GridBenchmarkRow {
  tool: string;
  strength: string;
  weakness: string;
  pickFor: string;
  inAppPreset?: GridRecoveryMethod;
  warning?: string;
}

export interface ZeroCostStack {
  id: 'A' | 'B' | 'C';
  title: string;
  verdict: string;
  stages: readonly { stage: string; tools: string }[];
}

export interface LicenseLandmine {
  title: string;
  summary: string;
  safeAlternative: string;
}

export const TIER_LABELS: Record<ToolTier, string> = {
  '1A': 'Tier 1A · Open Weights',
  '1B': 'Tier 1B · Local Studios',
  '2': 'Tier 2 · Free Web',
  '3': 'Tier 3 · Trial Credits',
  '4': 'Tier 4 · Grid, Matte & Normals',
  '5': 'Tier 5 · CLI & MCP',
};

export const PIXEL_TOOLS_CATALOG: readonly PixelToolEntry[] = [
  // Tier 1A
  {
    id: 'solstice-80m',
    name: 'Solstice 80M + Prism',
    tier: '1A',
    capability: 'Native 32×32 RGBA generator + text encoder; production spine generator',
    gridIntegrity: 'True native 32×32, binary alpha',
    accessModel: 'Apache-2.0; ONNX CPU ~7.4 s/sprite',
    commercialStatus: 'safe',
    commercialNote: 'Allowed (Apache-2.0)',
    cpuRunnable: true,
    hardwareNote: 'ONNX CPU-runnable',
    inSpine: true,
  },
  {
    id: 'pxg-tiny-ai',
    name: 'PXG-Tiny-AI',
    tier: '1A',
    url: 'https://github.com/tarulahsan/PXG-Tiny-AI',
    capability: 'Offline text-to-16×16 RPG sprites (38 classes, 32-color palette)',
    gridIntegrity: 'True native 1× exact grid, index0 alpha',
    accessModel: 'MIT code / CC0 weights (~1 MB, 483K params)',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT/CC0',
    cpuRunnable: true,
    hardwareNote: 'CPU-only NumPy+Pillow (~0.6 s/sprite)',
  },
  {
    id: 'xpixel-flux2',
    name: 'XPixel FLUX.2 (rhinoc)',
    tier: '1A',
    url: 'https://huggingface.co/rhinoc/xpixel-flux2',
    capability: 'Image-to-pixel + transparent RGBA sprites 32/64px with outline controls',
    gridIntegrity: 'True native 1× (98.8%–100% author-measured purity)',
    accessModel: 'FLUX.2-klein-4B Apache-2.0 + CC BY-SA 4.0 LoRA',
    commercialStatus: 'safe',
    commercialNote: 'Commercial images allowed; weight redistribution share-alike',
    cpuRunnable: false,
    hardwareNote: 'NOT RUNNABLE ON CPU (~10.1 GB CUDA VRAM or Apple MLX)',
  },
  {
    id: 'moss-pixelart-16',
    name: 'Angais MOSS-Image PixelArt 16×16',
    tier: '1A',
    url: 'https://huggingface.co/Angais/MOSS-Image-PixelArt-16x16',
    capability: 'Single centered 16×16 icons on #FF00FF chroma key',
    gridIntegrity: 'True native 1× (0.988 median purity)',
    accessModel: 'Apache-2.0 base + 550 CC0 synthetic icons',
    commercialStatus: 'safe',
    commercialNote: 'Allowed Apache-2.0 + CC0',
    cpuRunnable: false,
    hardwareNote: 'NOT RUNNABLE ON CPU (CUDA / MPS)',
  },
  {
    id: 'flux-klein-9b-nc',
    name: 'FLUX.2-klein-9B / FLUX.1-dev Pixel LoRAs',
    tier: '1A',
    capability: '4-dir LPC sheets & scenes (Mystic07, Baragi-AI, UmeAiRT)',
    gridIntegrity: 'Faux pixel; requires snap & slice',
    accessModel: 'Inherits FLUX Non-Commercial base weights',
    commercialStatus: 'non-commercial',
    commercialNote: 'NC TRAP — permissive LoRA tag cannot override NC base',
    cpuRunnable: false,
    hardwareNote: 'NOT RUNNABLE ON CPU (12–29 GB VRAM)',
  },

  // Tier 1B
  {
    id: 'pixelsmith-pixelbolt',
    name: 'Pixelsmith 1.1.0 & Pixelbolt',
    tier: '1B',
    capability: 'Animation authoring & recipe-based sprite backbone feeding v3 spine',
    gridIntegrity: 'True 1× lane-verified authoring',
    accessModel: 'Admitted local tools',
    commercialStatus: 'unclear',
    commercialNote: 'Upstream license unverified in sources',
    cpuRunnable: true,
    hardwareNote: 'CPU local desktop',
    inSpine: true,
  },
  {
    id: 'spritebrew',
    name: 'SpriteBrew',
    tier: '1B',
    url: 'https://github.com/GAlbanese09/spritebrew',
    capability: 'Web editor/slicer/previewer/resizer + Godot/Unity/Aseprite export',
    gridIntegrity: 'True native 1× editor',
    accessModel: 'AGPL-3.0 free editor (no account); hosted AI lifetime cap',
    commercialStatus: 'safe',
    commercialNote: 'Editor allowed (AGPL re-host duty)',
    cpuRunnable: true,
    hardwareNote: 'Browser CPU',
  },
  {
    id: 'pixel-forge-offline',
    name: 'Pixel Forge (misterw2000)',
    tier: '1B',
    url: 'https://github.com/misterw2000/pixel-forge',
    capability: 'Offline Gradio image-to-pixel, ONNX rembg u2net, retro presets, dithering',
    gridIntegrity: 'True native 32–256 canvas',
    accessModel: 'MIT offline after ~170 MB u2net',
    commercialStatus: 'safe',
    commercialNote: 'MIT code',
    cpuRunnable: true,
    hardwareNote: 'CPU / GPU local',
  },
  {
    id: 'gameassetstudio',
    name: 'GameAssetStudio',
    tier: '1B',
    url: 'https://github.com/JaySpiffy/GameAssetStudio',
    capability: 'Full 2D studio: sprites, rigs, autotiles, PBR normals, Godot .tres, 126-tool MCP',
    gridIntegrity: 'True native 1× BiRefNet + OKLab lock',
    accessModel: 'MIT studio; local gen requires CUDA 12–16 GB ComfyUI',
    commercialStatus: 'safe',
    commercialNote: 'Allowed core Apache/MIT weights',
    cpuRunnable: false,
    hardwareNote: 'NOT RUNNABLE ON CPU (local gen needs CUDA 12–16 GB)',
  },
  {
    id: 'perfectpixel-studio',
    name: 'PerfectPixel Studio',
    tier: '1B',
    url: 'https://github.com/gykim80/perfectpixel-studio',
    capability: 'Desktop anim studio: matting, slicing, alignment, palette quantize',
    gridIntegrity: 'True native 1× post-process',
    accessModel: 'MIT desktop app; BYOK-only paid cloud API keys for gen',
    commercialStatus: 'safe',
    commercialNote: 'BYOK shell — not $0 generation',
    cpuRunnable: true,
    hardwareNote: 'CPU desktop + paid cloud keys',
  },

  // Tier 2
  {
    id: 'sprite-hop',
    name: 'Sprite Hop (This App)',
    tier: '2',
    capability: 'Photo/doodle → Idle/Walk1/Walk2/Action + integrated 1× pixel pipeline & Godot export',
    gridIntegrity: 'Painterly 256px native alpha → True 1× via built-in pipeline',
    accessModel: 'AI Studio preview + 100% local CPU post-processing',
    commercialStatus: 'unclear',
    commercialNote: 'AI Studio preview output rights unverified; local CPU pipeline MIT/zero-cost',
    cpuRunnable: true,
    hardwareNote: 'Browser + server-side Nano Banana 3',
    inSpine: true,
  },
  {
    id: 'pixellab',
    name: 'PixelLab',
    tier: '2',
    url: 'https://www.pixellab.ai/',
    capability: 'Sprites/UI, 4/8-dir rotations, inpaint, text anim, API v2 & MCP',
    gridIntegrity: 'True native 1× binary alpha',
    accessModel: '40 fast starter + 5/day (bank 20), no card, ≤200×200',
    commercialStatus: 'safe',
    commercialNote: 'Allowed commercially, no training',
    cpuRunnable: true,
    hardwareNote: 'Browser / MCP',
  },
  {
    id: 'retro-diffusion',
    name: 'Retro Diffusion',
    tier: '2',
    url: 'https://retrodiffusion.ai/',
    capability: 'RD Lite/Core/Pro, 84+ styles, 4–16f anim, Wang tiles, free local Fixer',
    gridIntegrity: 'True native 1× purpose-built',
    accessModel: 'Daily free + $0.50 starter, no card, no watermark',
    commercialStatus: 'safe',
    commercialNote: 'Allowed full ownership per FAQ',
    cpuRunnable: true,
    hardwareNote: 'Browser / API / MCP',
  },
  {
    id: 'pixelz',
    name: 'PixelZ',
    tier: '2',
    url: 'https://pixelz.io/',
    capability: 'Offline editor 1024², Core v1 AI, inpaint, anim, converter, free VFX',
    gridIntegrity: 'True native 1× editable layers',
    accessModel: '9 cr/mo + offline editor (no account) + 1,000 free utility API calls/24h',
    commercialStatus: 'safe',
    commercialNote: 'Allowed full ownership, no scraping/training',
    cpuRunnable: true,
    hardwareNote: 'Browser offline editor / MCP',
  },
  {
    id: 'spritelab-spritecook',
    name: 'SpriteLab & SpriteCook',
    tier: '2',
    url: 'https://spritelab.dev/',
    capability: 'Sprites, img2pixel, rotations, packs & editor utilities',
    gridIntegrity: 'True 1× (SpriteLab) / Mixed (SpriteCook)',
    accessModel: '25+5/day (SpriteLab) or 40 cr/30d (SpriteCook), no card',
    commercialStatus: 'public',
    commercialNote: 'Allowed commercially but PUBLIC / non-exclusive gallery',
    cpuRunnable: true,
    hardwareNote: 'Browser',
  },
  {
    id: 'scenario-recraft-nc',
    name: 'Scenario & Recraft (Free Tiers)',
    tier: '2',
    capability: 'General asset / icon generation with pixel styles',
    gridIntegrity: 'Mixed / Faux pixel',
    accessModel: 'Scenario requires credit card; Recraft 3/day',
    commercialStatus: 'non-commercial',
    commercialNote: 'NON-COMMERCIAL FREE — Recraft owns free outputs & publishes them',
    cpuRunnable: true,
    hardwareNote: 'Browser (avoid for commercial free work)',
  },

  // Tier 3
  {
    id: 'celgrid',
    name: 'Celgrid',
    tier: '3',
    url: 'https://celgrid.ai/',
    capability: 'Indexed sprites 4–64, anim, turnarounds, tilesets, Godot .tres/.tscn, MCP',
    gridIntegrity: 'True native indexed 1–32 colors, 1-bit alpha',
    accessModel: '25 one-time credits no card; editor/polish/exports $0 forever',
    commercialStatus: 'safe',
    commercialNote: 'Allowed 100% private/commercial on Starter',
    cpuRunnable: true,
    hardwareNote: 'Browser / MCP',
  },
  {
    id: 'sprite-ai-nc',
    name: 'Sprite-AI',
    tier: '3',
    url: 'https://www.sprite-ai.art/',
    capability: 'Text sprite, 4–16f animator, bg removal, converters',
    gridIntegrity: 'Mixed',
    accessModel: '15 signup + 10 Discord one-time credits',
    commercialStatus: 'non-commercial',
    commercialNote: 'NON-COMMERCIAL / public gallery on free tier',
    cpuRunnable: true,
    hardwareNote: 'Browser',
  },

  // Tier 4
  {
    id: 'xprite-pixelate',
    name: '@xprite/pixelate',
    tier: '4',
    url: 'https://github.com/rhinoc/xprite-pixelate',
    capability: 'Elastic DP grid recovery, tilt/shear correction, flat-bg keying',
    gridIntegrity: 'True 1× uneven cells (83.6% AI Suite, 0.1% fringe)',
    accessModel: 'MIT, Browser WASM / Node CPU (0.17–1.07s)',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT',
    cpuRunnable: true,
    hardwareNote: 'Browser WASM / Node CPU',
    inAppPreset: 'structure-vote',
  },
  {
    id: 'retro-fixer',
    name: 'Retro Diffusion Pixel Art Fixer',
    tier: '4',
    url: 'https://github.com/Retro-Diffusion/pixel-art-fixer',
    capability: 'K-means structure voting, preserves rare 1px highlights & accents',
    gridIntegrity: 'True 1× resampled upscales (0.0% fringe, 0.04–0.18s)',
    accessModel: 'MIT Rust/Python CLI + browser',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT',
    cpuRunnable: true,
    hardwareNote: 'CPU Rust CLI / Browser',
    inAppPreset: 'structure-vote',
  },
  {
    id: 'proper-pixel-art',
    name: 'Proper Pixel Art (ppa)',
    tier: '4',
    url: 'https://github.com/KennethJAllen/proper-pixel-art',
    capability: 'Canny/Hough snapping for static & animated GIF/MP4 with shared mesh+palette',
    gridIntegrity: 'True 1× uneven (ΔE 0.64 lowest, zero walk-cycle boil)',
    accessModel: 'MIT Python CLI / Gradio',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT',
    cpuRunnable: true,
    hardwareNote: 'Python CPU (pip)',
    inSpine: true,
    inAppPreset: 'shared-mesh',
  },
  {
    id: 'spritefusion-snapper',
    name: 'Sprite Fusion Pixel Snapper',
    tier: '4',
    url: 'https://github.com/Hugo-Dz/spritefusion-pixel-snapper',
    capability: 'Rust/WASM snapper, K-means palette clamp, folder batch',
    gridIntegrity: 'True 1× moderate — WARNING: 91.0% alpha fringe without threshold pass',
    accessModel: 'MIT web/desktop/CLI/WASM',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT (always add binary alpha pass)',
    cpuRunnable: true,
    hardwareNote: 'Rust / WASM CPU',
    inSpine: true,
    inAppPreset: 'nearest-snap',
  },
  {
    id: 'pixeloe',
    name: 'PixelOE',
    tier: '4',
    url: 'https://github.com/KohakuBlueleaf/PixelOE',
    capability: 'Hi-res photo/illustration → crisp pixel art via outline expansion + LAB downsample',
    gridIntegrity: 'Converts painterly art to 1×',
    accessModel: 'Apache-2.0 PyTorch/Slang + CPU fallback',
    commercialStatus: 'safe',
    commercialNote: 'Allowed Apache-2.0',
    cpuRunnable: true,
    hardwareNote: 'CPU fallback or GPU',
    inAppPreset: 'outline-expand',
  },
  {
    id: 'spritefusion-palette-normals',
    name: 'Sprite Fusion Palette Snapper & Sprite Normals',
    tier: '4',
    url: 'https://github.com/Hugo-Dz/spritefusion-sprite-normals',
    capability: 'OKLab Lospec .hex/.gpl palette clamp & pixel-exact _n.png tangent normal maps',
    gridIntegrity: 'Preserves 1×/alpha exactly',
    accessModel: 'MIT Rust/WASM CLI & web',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT',
    cpuRunnable: true,
    hardwareNote: 'Rust / WASM CPU (ms)',
    inSpine: true,
  },
  {
    id: 'birefnet-rembg',
    name: 'BiRefNet-general / rembg ONNX',
    tier: '4',
    url: 'https://github.com/danielgatis/rembg',
    capability: 'Commercial-safe alpha matting (pin `-m birefnet-general` or `u2net`)',
    gridIntegrity: 'Soft matte; binarize to 1-bit alpha for sprites',
    accessModel: 'MIT code + MIT BiRefNet weights via ONNX CPU',
    commercialStatus: 'safe',
    commercialNote: 'SAFE ONLY WHEN PINNED — default rembg rmbg-2.0 is BRIA CC BY-NC!',
    cpuRunnable: true,
    hardwareNote: 'CPU ONNX (rembg -m birefnet-general)',
    inSpine: true,
  },
  {
    id: 'bria-rmbg-nc',
    name: 'BRIA RMBG-2.0 / 3.0',
    tier: '4',
    url: 'https://huggingface.co/briaai/RMBG-2.0',
    capability: 'High-accuracy segmentation / generative matting',
    gridIntegrity: '8-bit matte',
    accessModel: 'CC BY-NC 4.0 gated weights',
    commercialStatus: 'non-commercial',
    commercialNote: 'SILENT NC TRAP — rembg defaults here unless overridden!',
    cpuRunnable: false,
    hardwareNote: 'NC without paid BRIA license',
  },

  // Tier 5
  {
    id: 'pixelorama-mcp',
    name: 'Pixelorama-MCP',
    tier: '5',
    url: 'https://github.com/abidoo22/Pixelorama-MCP',
    capability: '100% local MCP agent painting in free Pixelorama with Godot .tres export',
    gridIntegrity: 'True native 1× .pxo canvas',
    accessModel: '100% local $0 end-to-end MIT (no Aseprite license needed)',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT + free open editor',
    cpuRunnable: true,
    hardwareNote: 'Node CPU + Pixelorama 1.1.10+',
  },
  {
    id: 'ludo-cli-offline',
    name: '@ludoai/cli Offline Toolbox',
    tier: '5',
    url: 'https://ludo.ai/llms.txt',
    capability: '32 deterministic offline tools: slice, pack, collide, loop, recolor, QA audit',
    gridIntegrity: 'Preserves 1× deterministic',
    accessModel: '100% local MIT, no account/key $0 (distinct from paid hosted Pro $35+)',
    commercialStatus: 'safe',
    commercialNote: 'Offline toolbox allowed MIT',
    cpuRunnable: true,
    hardwareNote: 'Node CPU',
    inSpine: true,
  },
  {
    id: 'aseprite-mcps',
    name: 'Aseprite AI Artist / diivi Aseprite MCP',
    tier: '5',
    url: 'https://github.com/diivi/aseprite-mcp',
    capability: '18–123 MCP tools for native 1× pixel drawing, dithering, iso, Lua, tilemaps',
    gridIntegrity: 'True native Aseprite canvas',
    accessModel: '100% local MIT (requires Aseprite 1.3+ paid or self-compiled)',
    commercialStatus: 'safe',
    commercialNote: 'Allowed MIT, full ownership',
    cpuRunnable: true,
    hardwareNote: 'Node / Python CPU + Aseprite',
  },
];

export const GRID_RECOVERY_BENCHMARKS: readonly GridBenchmarkRow[] = [
  {
    tool: '@xprite/pixelate',
    strength: 'Uneven/wobble 72.7%, AI Suite 83.6%, pixel-bench 87.2%; ΔE 0.84, 0.1% fringe, flat-bg keying',
    weakness: 'Static frames only',
    pickFor: 'Static production, drop shadows, painterly drift',
    inAppPreset: 'structure-vote',
  },
  {
    tool: 'Retro-Diffusion fixer',
    strength: 'Upscales 77.8% pixel-bench, preserves rare 1px highlights, 0.0% fringe, 40–180ms Rust CLI',
    weakness: 'Severe wobble (30.8%)',
    pickFor: 'High-throughput resampled upscales',
    inAppPreset: 'structure-vote',
  },
  {
    tool: 'proper-pixel-art (ppa)',
    strength: '#2 AI Suite 72.2%, #1 off-white 82.1%, lowest ΔE 0.64, shared mesh+palette for GIF/MP4',
    weakness: '16.5% on resampled pixel-bench',
    pickFor: 'Animated walk/action sets (zero pixel boil) & spine default',
    inAppPreset: 'shared-mesh',
  },
  {
    tool: 'unfake.js v1.4',
    strength: 'Fractional + Elastic grid, 293/300 author-verified, built-in alpha binarize',
    weakness: 'Core is static (use ComfyUI batch lock for anim)',
    pickFor: 'Fractional scales & jagged web PNGs',
    inAppPreset: 'shared-mesh',
  },
  {
    tool: 'Sprite Fusion Snapper',
    strength: 'Fast folder batch + OKLab palette clamp',
    weakness: '56.8% AI Suite, ΔE 1.93, 91.0% semi-transparent alpha fringe',
    pickFor: 'Spine use ONLY with mandatory binary alpha-threshold pass',
    inAppPreset: 'nearest-snap',
    warning: '91.0% alpha fringe without binary alpha pass',
  },
  {
    tool: 'PixelOE',
    strength: 'Outline expansion + LAB downsample converts high-res photos/paintings cleanly',
    weakness: 'Converter rather than pseudo-grid fixer',
    pickFor: 'Converting painterly Sprite Hop renders or photos to 16–32px',
    inAppPreset: 'outline-expand',
  },
];

export const ZERO_COST_STACKS: readonly ZeroCostStack[] = [
  {
    id: 'B',
    title: 'Stack B — Local CPU-Only Spine (Recommended)',
    verdict: '100% CPU-runnable on Dell i7-8665U / browser, $0 default, Godot 4 .tres ready',
    stages: [
      { stage: '1. Upstream Frames', tools: 'Solstice 80M ONNX (32×32 native) or Sprite Hop (consistent 4-frame set) or PXG-Tiny-AI (16×16 CC0 icons)' },
      { stage: '2. Matting & Binary Alpha', tools: 'Native alpha or rembg -m birefnet-general (MIT) + mandatory 1-bit Binary Alpha Threshold pass (0.0% fringe)' },
      { stage: '3. Grid & OKLab Palette', tools: 'proper-pixel-art (shared mesh, zero boil) / @xprite/pixelate + OKLab shared palette.hex lock' },
      { stage: '4. Normals & QA', tools: 'Sprite Normals (_n.png) + @ludoai/cli offline audit + 1× pixel touch-up' },
      { stage: '5. Engine Export', tools: '1×/integer-scaled PNG sheet + _n.png + Godot 4 SpriteFrames .tres + Aseprite JSON' },
    ],
  },
  {
    id: 'A',
    title: 'Stack A — Browser-Only Commercial-Safe',
    verdict: 'Zero GPU required; account-bound free tiers (commercial-safe four only)',
    stages: [
      { stage: 'Generate', tools: 'PixelLab Free / Retro Diffusion Free / Celgrid Starter / PixelZ Free' },
      { stage: 'Clean & Snap', tools: 'PixelRefiner / @xprite/pixelate WASM + Palette Snapper + Binary Alpha' },
      { stage: 'Light & Export', tools: 'Sprite Normals + Celgrid / SpriteBrew → Godot, Unity, Phaser, Aseprite' },
    ],
  },
  {
    id: 'C',
    title: 'Stack C — Agentic / MCP Coding Workflow',
    verdict: '$0 end-to-end on CPU using Pixelorama-MCP (no Aseprite license required)',
    stages: [
      { stage: 'Canvas MCP', tools: 'Pixelorama-MCP + free Pixelorama (MIT, native 1× .pxo, Godot .tres export)' },
      { stage: 'Deterministic Post', tools: '@ludoai/cli offline toolbox + @xprite/pixelate + spritefusion-sprite-normals' },
    ],
  },
];

export const LICENSE_LANDMINES: readonly LicenseLandmine[] = [
  {
    title: 'Silent NC Matting Default (rembg)',
    summary: 'MIT rembg silently defaults to BRIA RMBG-2.0 (CC BY-NC 4.0) unless you explicitly override the model flag.',
    safeAlternative: 'Always pin `rembg i -m birefnet-general` (MIT) or `u2net`, or use native alpha + binary threshold.',
  },
  {
    title: 'Base-Weight NC Inheritance',
    summary: 'Permissive MIT/OpenRAIL LoRA badges never override a non-commercial base (FLUX.1-dev, FLUX.2-klein-9B, Qwen-Image-2.1-Turbo).',
    safeAlternative: 'Use Apache-2.0 bases only (Solstice 80M, FLUX.2-klein-4B, MOSS-Image-Base, Qwen-Image-2512) or CC0 PXG-Tiny-AI.',
  },
  {
    title: 'Hosted Free-Tier Ownership & NC Traps',
    summary: 'Recraft Free owns your outputs and makes them public (NC); Scenario Free is NC + requires a credit card; Sprite-AI Free is NC/public.',
    safeAlternative: 'Prefer local CPU pipeline or commercial-safe free tiers (Celgrid private Starter, PixelZ local, PixelLab, Retro Diffusion).',
  },
  {
    title: 'Semi-Transparent Alpha Fringe (91% in Snapper)',
    summary: 'Some grid snappers leave soft semi-transparent edge pixels that cause dark outlines and bleeding artifacts in Godot/Unity shaders.',
    safeAlternative: 'Always run a Binary 1-Bit Alpha threshold pass and inspect the Alpha Fringe mask for 0.0% fringe before export.',
  },
];
