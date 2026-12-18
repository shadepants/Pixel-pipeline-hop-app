import {
  FRAME_ORDER,
  type GameView,
  type PipelineQaReport,
  type PixelPipelineConfig,
  type SpriteFrameAsset,
  type SpriteFrameItem,
  type SpriteFrameKey,
  type SpriteSet,
} from '../types.ts';
import { FRAME_SIZE, packAtlasMetadata } from './atlas.ts';
import {
  clampFps,
  createEmptyFourFrameStore,
  DEFAULT_FPS,
  fpsToDurationMs,
  getActiveFrameLayer,
  resolveExportPlan,
} from './frameStore.ts';
import { serializeGplPalette, serializeHexPalette } from './oklab.ts';
import { formatActionDisplay } from './prompts.ts';
import { loadImageElement } from './spritePacker.ts';

export type ExportScale = 1 | 2 | 4 | 8;

export function slugifyAssetName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'sprite-hop';
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Packs a horizontal sheet (albedo or _n tangent-space normals) across enabled frames
 * at exact 1x native pixel resolution or integer-scaled nearest-neighbor (2x/4x/8x).
 * Accepts either a dynamic SpriteFrameItem[] store (excluding disabled frames) or a legacy SpriteSet.
 */
export async function renderSheetCanvas(
  spritesOrFrames: SpriteSet | readonly SpriteFrameItem[],
  options: {
    baseFrameSize: number;
    scale: ExportScale;
    kind: 'albedo' | 'normals';
    crispPixels: boolean;
  },
): Promise<HTMLCanvasElement> {
  const cellSize = options.baseFrameSize * options.scale;

  if (Array.isArray(spritesOrFrames)) {
    const enabled = spritesOrFrames.filter((f) => f.enabled);
    // Pure RGBA buffer routing (audit P1-7): when every enabled frame has a
    // buffer and scaling is exact or crisp (nearest), pack pixels directly
    // instead of redrawing decoded images through canvas premultiply.
    const buffers = enabled.map((frame) =>
      options.kind === 'normals'
        ? frame.normal?.imageData
        : frame.processed?.imageData ??
          frame.normalized?.imageData ??
          frame.raw?.imageData,
    );
    const exactOrCrisp =
      options.crispPixels ||
      buffers.every((b) => !b || (b.width === cellSize && b.height === cellSize));
    if (enabled.length > 0 && buffers.every(Boolean) && exactOrCrisp) {
      const packed = packSheetRgbaBuffer(enabled, {
        baseFrameSize: options.baseFrameSize,
        scale: options.scale,
        kind: options.kind,
      });
      const sheet = document.createElement('canvas');
      sheet.width = packed.width;
      sheet.height = packed.height;
      const ctx = sheet.getContext('2d', {
        alpha: true,
        colorSpace: 'srgb',
        willReadFrequently: true,
      });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      ctx.putImageData(
        new ImageData(packed.data, packed.width, packed.height),
        0,
        0,
      );
      return sheet;
    }
    const count = Math.max(1, enabled.length);
    const sheet = document.createElement('canvas');
    sheet.width = cellSize * count;
    sheet.height = cellSize;
    const ctx = sheet.getContext('2d', { colorSpace: 'srgb', alpha: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.clearRect(0, 0, sheet.width, sheet.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = !options.crispPixels;
    if (!options.crispPixels) {
      ctx.imageSmoothingQuality = 'high';
    }

    for (let i = 0; i < enabled.length; i += 1) {
      const frame = enabled[i];
      let img: HTMLImageElement | null = null;
      if (options.kind === 'normals') {
        if (frame.normal?.image) {
          img = frame.normal.image;
        } else if (frame.normal?.url) {
          img = await loadImageElement(frame.normal.url);
        }
      } else {
        const layer = getActiveFrameLayer(frame, true);
        if (layer?.image) {
          img = layer.image;
        } else if (layer?.url) {
          img = await loadImageElement(layer.url);
        }
      }
      if (!img) continue;
      ctx.drawImage(img, i * cellSize, 0, cellSize, cellSize);
    }
    return sheet;
  }

  const sprites = spritesOrFrames as SpriteSet;
  const sheet = document.createElement('canvas');
  sheet.width = cellSize * FRAME_ORDER.length;
  sheet.height = cellSize;
  const ctx = sheet.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, sheet.width, sheet.height);
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = !options.crispPixels;
  if (!options.crispPixels) {
    ctx.imageSmoothingQuality = 'high';
  }

  for (let i = 0; i < FRAME_ORDER.length; i += 1) {
    const key = FRAME_ORDER[i];
    const asset: SpriteFrameAsset | undefined = sprites[key];
    if (!asset) {
      // Never silently duplicate idle into a missing slot (audit P1-10).
      console.warn(`[sprite-hop] export: missing legacy frame "${key}", cell left blank.`);
      continue;
    }

    let img: HTMLImageElement | null = null;
    if (options.kind === 'normals') {
      if (asset.normalImage) {
        img = asset.normalImage;
      } else if (asset.normalUrl) {
        img = await loadImageElement(asset.normalUrl);
      }
    } else {
      img = asset.image ?? (await loadImageElement(asset.url));
    }

    if (!img) continue;
    ctx.drawImage(img, i * cellSize, 0, cellSize, cellSize);
  }

  return sheet;
}

/**
 * Pure RGBA horizontal sheet packer (nearest-neighbor integer scaling)
 * that never composites onto an opaque background. Supports both legacy 4-frame maps
 * and dynamic SpriteFrameItem[] stores (automatically excluding disabled frames).
 */
export function packSheetRgbaBuffer(
  framesInput:
    | Partial<Record<SpriteFrameKey, ImageData>>
    | readonly SpriteFrameItem[],
  options: {
    baseFrameSize: number;
    scale: ExportScale;
    kind?: 'albedo' | 'normals';
  },
): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const cellSize = options.baseFrameSize * options.scale;
  const orderedBuffers: Array<ImageData | undefined> = Array.isArray(
    framesInput,
  )
    ? framesInput
        .filter((item) => item.enabled)
        .map((item) =>
          options.kind === 'normals'
            ? item.normal?.imageData ?? undefined
            : item.processed?.imageData ??
              item.normalized?.imageData ??
              item.raw?.imageData ??
              undefined,
        )
    : FRAME_ORDER.map(
        (key) =>
          (framesInput as Partial<Record<SpriteFrameKey, ImageData>>)[key],
      );

  const frameCount = Math.max(1, orderedBuffers.length);
  const width = cellSize * frameCount;
  const height = cellSize;
  const data = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < orderedBuffers.length; i += 1) {
    const src = orderedBuffers[i];
    if (!src) continue;
    const xStart = i * cellSize;

    for (let y = 0; y < cellSize; y += 1) {
      const sy = Math.min(
        src.height - 1,
        Math.floor((y / cellSize) * src.height),
      );
      for (let x = 0; x < cellSize; x += 1) {
        const sx = Math.min(
          src.width - 1,
          Math.floor((x / cellSize) * src.width),
        );
        const srcOff = (sy * src.width + sx) * 4;
        const dstOff = (y * width + (xStart + x)) * 4;
        data[dstOff] = src.data[srcOff];
        data[dstOff + 1] = src.data[srcOff + 1];
        data[dstOff + 2] = src.data[srcOff + 2];
        data[dstOff + 3] = src.data[srcOff + 3];
      }
    }
  }

  return { width, height, data };
}

/**
 * Pure nearest-neighbour RGBA rescale (audit P1-7): exact copy when sizes
 * match, integer/floor sampling otherwise. No canvas, no premultiply.
 */
export function scaleRgbaBufferNearest(
  src: ImageData,
  cellSize: number,
): { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } {
  const data = new Uint8ClampedArray(cellSize * cellSize * 4);
  for (let y = 0; y < cellSize; y += 1) {
    const sy = Math.min(src.height - 1, Math.floor((y / cellSize) * src.height));
    for (let x = 0; x < cellSize; x += 1) {
      const sx = Math.min(src.width - 1, Math.floor((x / cellSize) * src.width));
      const srcOff = (sy * src.width + sx) * 4;
      const dstOff = (y * cellSize + x) * 4;
      data[dstOff] = src.data[srcOff];
      data[dstOff + 1] = src.data[srcOff + 1];
      data[dstOff + 2] = src.data[srcOff + 2];
      data[dstOff + 3] = src.data[srcOff + 3];
    }
  }
  return { width: cellSize, height: cellSize, data };
}

export async function downloadPipelineSheetPng(
  spritesOrFrames: SpriteSet | readonly SpriteFrameItem[],
  characterName: string,
  options: {
    baseFrameSize: number;
    scale: ExportScale;
    kind: 'albedo' | 'normals';
    crispPixels: boolean;
  },
): Promise<void> {
  const canvas = await renderSheetCanvas(spritesOrFrames, options);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (!b) {
        reject(new Error('Could not encode PNG sheet.'));
        return;
      }
      resolve(b);
    }, 'image/png');
  });
  const slug = slugifyAssetName(characterName);
  const scaleTag = options.scale > 1 ? `-${options.scale}x` : '';
  const suffix =
    options.kind === 'normals' ? `_n${scaleTag}.png` : `${scaleTag}.png`;
  triggerBlobDownload(blob, `${slug}-sheet${suffix}`);
}

/**
 * Generates a valid Godot 4 SpriteFrames `.tres` resource referencing the packed horizontal sheet.
 * Excludes disabled frames, remaps AtlasTexture regions, omits all-disabled animations, and
 * writes `"speed"` from the live FPS setting.
 */
export function buildGodotSpriteFramesTres(options: {
  character: string;
  actionLabel?: string;
  frameSize: number;
  scale?: ExportScale;
  fps?: number;
  resourceDir?: string;
  frames?: readonly SpriteFrameItem[];
}): string {
  const slug = slugifyAssetName(options.character);
  const scale = options.scale ?? 1;
  const cellSize = options.frameSize * scale;
  const fps = clampFps(options.fps ?? DEFAULT_FPS);
  const scaleTag = scale > 1 ? `-${scale}x` : '';
  const sheetFilename = `${slug}-sheet${scaleTag}.png`;
  const dir = (options.resourceDir ?? 'res://assets/sprites').replace(
    /\/+$/,
    '',
  );

  const sourceItems =
    options.frames && options.frames.length > 0
      ? options.frames
      : createEmptyFourFrameStore(options.actionLabel);

  const plan = resolveExportPlan(sourceItems, options.actionLabel);
  const loadSteps = plan.enabledFrames.length + 2;

  const subResources = plan.enabledFrames
    .map(
      (desc) =>
        `[sub_resource type="AtlasTexture" id="${desc.godotSubId}"]\natlas = ExtResource("1_sheet")\nregion = Rect2(${desc.exportIndex * cellSize}, 0, ${cellSize}, ${cellSize})`,
    )
    .join('\n\n');

  const animationBlocks = plan.animations.map((anim) => {
    const frameLines = anim.frames
      .map(
        (desc) =>
          `{\n"duration": 1.0,\n"texture": SubResource("${desc.godotSubId}")\n}`,
      )
      .join(', ');
    return `{\n"frames": [${frameLines}],\n"loop": ${anim.loop ? 'true' : 'false'},\n"name": &"${anim.name}",\n"speed": ${fps.toFixed(1)}\n}`;
  });

  const lines = [
    `[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]`,
    ``,
    `[ext_resource type="Texture2D" path="${dir}/${sheetFilename}" id="1_sheet"]`,
    ``,
    subResources,
    ``,
    `[resource]`,
    `animations = [${animationBlocks.join(', ')}]`,
    ``,
  ];

  return lines.join('\n');
}

export function downloadGodotTres(options: {
  character: string;
  actionLabel?: string;
  frameSize: number;
  scale?: ExportScale;
  fps?: number;
  frames?: readonly SpriteFrameItem[];
}): string {
  const content = buildGodotSpriteFramesTres(options);
  const slug = slugifyAssetName(options.character);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${slug}.tres`);
  return content;
}

/**
 * Generates an Aseprite sprite-sheet JSON manifest (array format, so tag
 * from/to indices never depend on object key order surviving an importer).
 * This is NOT a PixiJS atlas — it has frameTags, no `animations`; the PixiJS
 * file is packAtlasMetadata (atlas.ts). `meta.scale: "1"`, frame rects match
 * exported PNG pixels, per-frame `duration = Math.round(1000 / fps)` ms.
 */
export function buildAsepriteJson(options: {
  character: string;
  view: GameView;
  actionLabel?: string;
  frameSize: number;
  scale?: ExportScale;
  fps?: number;
  frames?: readonly SpriteFrameItem[];
}): Record<string, unknown> {
  const slug = slugifyAssetName(options.character);
  const scale = options.scale ?? 1;
  const cellSize = options.frameSize * scale;
  const scaleTag = scale > 1 ? `-${scale}x` : '';
  const imageName = `${slug}-sheet${scaleTag}.png`;
  const duration = fpsToDurationMs(options.fps ?? DEFAULT_FPS);

  const sourceItems =
    options.frames && options.frames.length > 0
      ? options.frames
      : createEmptyFourFrameStore(options.actionLabel);

  const plan = resolveExportPlan(sourceItems, options.actionLabel);

  const makeEntry = (exportIndex: number) => ({
    frame: {
      x: exportIndex * cellSize,
      y: 0,
      w: cellSize,
      h: cellSize,
    },
    rotated: false,
    trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w: cellSize, h: cellSize },
    sourceSize: { w: cellSize, h: cellSize },
    duration,
  });

  const frames: Array<Record<string, unknown>> = [];
  const frameTags: Array<{
    name: string;
    from: number;
    to: number;
    direction: 'forward';
  }> = [];

  let timelineIndex = 0;
  for (const anim of plan.animations) {
    if (anim.frames.length === 0) continue;
    const from = timelineIndex;
    anim.frames.forEach((desc, i) => {
      const frameFilename =
        anim.frames.length === 1 && anim.name !== 'walk'
          ? `${slug}_${anim.name}.aseprite`
          : `${slug}_${anim.name}_${i}.aseprite`;
      frames.push({ filename: frameFilename, ...makeEntry(desc.exportIndex) });
      timelineIndex += 1;
    });
    const to = timelineIndex - 1;
    if (to >= from) {
      frameTags.push({
        name: anim.name,
        from,
        to,
        direction: 'forward',
      });
    }
  }

  return {
    frames,
    meta: {
      app: 'Sprite Hop Pixel Pipeline',
      version: '2.0',
      image: imageName,
      format: 'RGBA8888',
      size: { w: cellSize * plan.enabledFrames.length, h: cellSize },
      scale: '1',
      frameTags,
    },
  };
}

export function downloadAsepriteJson(options: {
  character: string;
  view: GameView;
  actionLabel?: string;
  frameSize: number;
  scale?: ExportScale;
  fps?: number;
  frames?: readonly SpriteFrameItem[];
}): void {
  const slug = slugifyAssetName(options.character);
  const json = buildAsepriteJson(options);
  const blob = new Blob([JSON.stringify(json, null, 2)], {
    type: 'application/json',
  });
  triggerBlobDownload(blob, `${slug}-aseprite.json`);
}

export function downloadScaledAtlasJson(options: {
  character: string;
  view: GameView;
  actionLabel?: string;
  frameSize?: number;
  scale?: ExportScale;
  fps?: number;
  frames?: readonly SpriteFrameItem[];
  pivotNormalize?: boolean;
}): void {
  const slug = slugifyAssetName(options.character);
  const scale = options.scale ?? 1;
  const cellSize = (options.frameSize ?? FRAME_SIZE) * scale;
  const scaleTag = scale > 1 ? `-${scale}x` : '';
  const atlas = packAtlasMetadata({
    character: options.character,
    view: options.view,
    actionLabel: options.actionLabel,
    frameSize: cellSize,
    imageName: `${slug}-sheet${scaleTag}.png`,
    frames: options.frames,
    fps: options.fps,
    pivotNormalize: options.pivotNormalize,
  });
  const blob = new Blob([JSON.stringify(atlas, null, 2)], {
    type: 'application/json',
  });
  triggerBlobDownload(blob, `${slug}-atlas.json`);
}

export function downloadPaletteHex(
  characterName: string,
  colors: readonly string[],
): void {
  const slug = slugifyAssetName(characterName);
  const text = serializeHexPalette(colors);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${slug}-palette.hex`);
}

export function downloadPaletteGpl(
  characterName: string,
  colors: readonly string[],
): void {
  const slug = slugifyAssetName(characterName);
  const text = serializeGplPalette(characterName, colors);
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${slug}-palette.gpl`);
}

/**
 * Exports a reproducible pipeline manifest & local CLI companion recipe
 * aligned with MASTER Pixel Tools v2 (Stack B CPU-only spine).
 */
export function buildPipelineRecipe(options: {
  character: string;
  view: GameView;
  actionLabel?: string;
  config: PixelPipelineConfig;
  qa: PipelineQaReport;
  fps?: number;
}): Record<string, unknown> {
  const slug = slugifyAssetName(options.character);
  const action = formatActionDisplay(options.actionLabel);
  const fps = clampFps(options.fps ?? DEFAULT_FPS);
  return {
    schema: 'sprite-hop-pixel-pipeline/v2',
    character: options.character,
    slug,
    view: options.view,
    action,
    fps,
    pipelineConfig: options.config,
    qaReport: options.qa,
    recommendedCpuSpineCommands: {
      mattingCommercialSafe: `rembg i -m birefnet-general ${slug}-raw.png ${slug}-matted.png`,
      gridRecoveryAnimated: `ppa --input ${slug}-sheet.png --output ${slug}-1x.png`,
      offlineToolboxAudit: `npx @ludoai/cli audit ${slug}-sheet.png`,
      normalMapGeneration: `spritefusion-sprite-normals --input ${slug}-sheet.png --output ${slug}-sheet_n.png`,
      godotResourceTarget: `res://assets/sprites/${slug}.tres`,
    },
    complianceNotes: [
      'Binary 1-bit alpha pass applied to avoid semi-transparent engine fringe.',
      'OKLab perceptual color quantization keeps palette consistent across all animation frames.',
      'For local CLI matting, pin `-m birefnet-general` (MIT) instead of default BRIA rmbg-2.0 (CC BY-NC).',
    ],
  };
}

export function downloadPipelineRecipe(options: {
  character: string;
  view: GameView;
  actionLabel?: string;
  config: PixelPipelineConfig;
  qa: PipelineQaReport;
  fps?: number;
}): void {
  const slug = slugifyAssetName(options.character);
  const recipe = buildPipelineRecipe(options);
  const blob = new Blob([JSON.stringify(recipe, null, 2)], {
    type: 'application/json',
  });
  triggerBlobDownload(blob, `${slug}-pipeline-recipe.json`);
}
