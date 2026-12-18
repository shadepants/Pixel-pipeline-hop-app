import {
  FRAME_ORDER,
  type AlphaBounds,
  type GameView,
  type SpriteAtlasMetadata,
  type SpriteFrameAsset,
  type SpriteFrameKey,
  type SpriteSet,
} from '../types.ts';
import {
  FRAME_SIZE,
  getFrameBaselineY,
  packAtlasMetadata,
} from './atlas.ts';

const ALPHA_THRESHOLD = 12;
const MAX_UPLOAD_EDGE = 1024;
const TARGET_ANCHOR_HEIGHT = 204;
const TARGET_ANCHOR_WIDTH = 208;
const SAFE_MAX_HEIGHT = 224;
const SAFE_MAX_WIDTH = 228;

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error(`Could not load image: ${src.slice(0, 80)}`));
    img.src = src;
  });
}

export function dataUrlFromBase64(
  base64: string,
  mimeType = 'image/png',
): string {
  return `data:${mimeType};base64,${base64}`;
}

export function stripDataUrlPrefix(dataUrl: string): {
  base64: string;
  mimeType: string;
} {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    return { base64: dataUrl, mimeType: 'image/png' };
  }
  return { mimeType: match[1], base64: match[2] };
}

export async function prepareUploadImage(
  file: Blob,
): Promise<{ previewUrl: string; base64: string; mimeType: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const scale = Math.min(
      1,
      MAX_UPLOAD_EDGE / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
    );
    const targetW = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const targetH = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Export lossless PNG to preserve any transparency in doodles or cutouts.
    const dataUrl = canvas.toDataURL('image/png');
    const { base64, mimeType } = stripDataUrlPrefix(dataUrl);
    return { previewUrl: dataUrl, base64, mimeType };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function fetchUrlAsBase64(
  url: string,
): Promise<{ base64: string; mimeType: string }> {
  const isHttpUrl = /^https?:\/\//i.test(url);
  const response = await fetch(
    url,
    isHttpUrl ? { mode: 'cors', credentials: 'omit' } : undefined,
  );
  if (!response.ok) {
    throw new Error(`Could not fetch asset (${response.status}).`);
  }
  const blob = await response.blob();
  const prepared = await prepareUploadImage(blob);
  return { base64: prepared.base64, mimeType: prepared.mimeType };
}

export function measureAlphaBounds(canvas: HTMLCanvasElement): AlphaBounds {
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) {
    return {
      minX: 0,
      minY: 0,
      maxX: canvas.width - 1,
      maxY: canvas.height - 1,
      width: canvas.width,
      height: canvas.height,
      opaquePixels: canvas.width * canvas.height,
      totalPixels: canvas.width * canvas.height,
      transparentRatio: 0,
    };
  }
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let opaquePixels = 0;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const alpha = data[rowOffset + x * 4 + 3];
      if (alpha > ALPHA_THRESHOLD) {
        opaquePixels += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const totalPixels = Math.max(1, width * height);
  if (maxX < minX || maxY < minY) {
    return {
      minX: 0,
      minY: 0,
      maxX: width - 1,
      maxY: height - 1,
      width,
      height,
      opaquePixels: 0,
      totalPixels,
      transparentRatio: 1,
    };
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    opaquePixels,
    totalPixels,
    transparentRatio: Number((1 - opaquePixels / totalPixels).toFixed(4)),
  };
}

interface DecodedRawFrame {
  key: SpriteFrameKey;
  canvas: HTMLCanvasElement;
  bounds: AlphaBounds;
  rawBase64: string;
  rawMimeType: string;
}

async function decodeRawBase64Frame(
  key: SpriteFrameKey,
  base64: string,
  mimeType: string,
): Promise<DecodedRawFrame> {
  const img = await loadImageElement(dataUrlFromBase64(base64, mimeType));
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 1024;
  canvas.height = img.naturalHeight || 1024;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  const bounds = measureAlphaBounds(canvas);
  return {
    key,
    canvas,
    bounds,
    rawBase64: base64,
    rawMimeType: mimeType,
  };
}

function renderNormalizedFrame(
  decoded: DecodedRawFrame,
  sharedScale: number,
  actionLabel?: string,
  pivotNormalize = true,
): { url: string; bounds: AlphaBounds } {
  const out = document.createElement('canvas');
  out.width = FRAME_SIZE;
  out.height = FRAME_SIZE;
  const ctx = out.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (!pivotNormalize) {
    // Raw unshifted cell placement: fit entire source canvas without alpha-bounds crop or foot-anchor shift
    const srcW = Math.max(1, decoded.canvas.width);
    const srcH = Math.max(1, decoded.canvas.height);
    const rawScale = Math.min(FRAME_SIZE / srcW, FRAME_SIZE / srcH);
    const drawW = srcW * rawScale;
    const drawH = srcH * rawScale;
    const drawX = Math.round((FRAME_SIZE - drawW) * 0.5);
    const drawY = Math.round((FRAME_SIZE - drawH) * 0.5);
    ctx.drawImage(decoded.canvas, 0, 0, srcW, srcH, drawX, drawY, drawW, drawH);
    return {
      url: out.toDataURL('image/png'),
      bounds: measureAlphaBounds(out),
    };
  }

  const { bounds } = decoded;
  const safeScale = Math.min(
    sharedScale,
    SAFE_MAX_WIDTH / Math.max(1, bounds.width),
    SAFE_MAX_HEIGHT / Math.max(1, bounds.height),
  );

  const drawW = bounds.width * safeScale;
  const drawH = bounds.height * safeScale;
  const baselineY = getFrameBaselineY(decoded.key, actionLabel);
  const drawX = Math.round((FRAME_SIZE - drawW) * 0.5);
  const drawY = Math.round(Math.max(10, baselineY - drawH));

  ctx.drawImage(
    decoded.canvas,
    bounds.minX,
    bounds.minY,
    bounds.width,
    bounds.height,
    drawX,
    drawY,
    drawW,
    drawH,
  );

  return {
    url: out.toDataURL('image/png'),
    bounds: measureAlphaBounds(out),
  };
}

export async function normalizeSpriteFrames(
  rawFrames: Partial<
    Record<SpriteFrameKey, { base64: string; mimeType: string }>
  >,
  actionLabel?: string,
  options?: { pivotNormalize?: boolean },
): Promise<SpriteSet> {
  const pivotNormalize = options?.pivotNormalize ?? true;
  const entries = (
    await Promise.all(
      FRAME_ORDER.map(async (key) => {
        const raw = rawFrames[key];
        if (!raw) return null;
        return decodeRawBase64Frame(key, raw.base64, raw.mimeType);
      }),
    )
  ).filter((item): item is DecodedRawFrame => item !== null);

  if (entries.length === 0) return {};

  // Anchor scale to idle so character height stays rock-steady across every frame.
  const idleDecoded = entries.find((e) => e.key === 'idle') ?? entries[0];
  let sharedScale = Math.min(
    TARGET_ANCHOR_WIDTH / Math.max(1, idleDecoded.bounds.width),
    TARGET_ANCHOR_HEIGHT / Math.max(1, idleDecoded.bounds.height),
  );

  // Clamp shared scale gently if a walk/action limb extends wider than the safe box.
  for (const entry of entries) {
    const cap = Math.min(
      SAFE_MAX_WIDTH / Math.max(1, entry.bounds.width),
      SAFE_MAX_HEIGHT / Math.max(1, entry.bounds.height),
    );
    if (cap < sharedScale) {
      sharedScale = cap;
    }
  }

  const normalized: SpriteSet = {};
  await Promise.all(
    entries.map(async (entry) => {
      const rendered = renderNormalizedFrame(
        entry,
        sharedScale,
        actionLabel,
        pivotNormalize,
      );
      const image = await loadImageElement(rendered.url);
      normalized[entry.key] = {
        key: entry.key,
        url: rendered.url,
        rawBase64: entry.rawBase64,
        rawMimeType: entry.rawMimeType,
        width: FRAME_SIZE,
        height: FRAME_SIZE,
        bounds: rendered.bounds,
        image,
      };
    }),
  );

  return normalized;
}

export interface NormalizedManifestAsset {
  key: string;
  role: import('../types.ts').SpriteFrameRole;
  label: string;
  grounded: boolean;
  url: string;
  rawBase64: string;
  rawMimeType: string;
  width: number;
  height: number;
  bounds: AlphaBounds;
  image: HTMLImageElement;
}

/**
 * Normalizes any N×N manifest (`2 | 3 | 4`) raw captures onto 256×256 cells
 * anchored to the first idle cell's scale so height stays rock-steady across 9 or 16 frames.
 */
export async function normalizeManifestFrames(
  rawFrames: Record<string, { base64: string; mimeType: string } | undefined>,
  manifest: ReadonlyArray<{
    key: string;
    role: import('../types.ts').SpriteFrameRole;
    grounded: boolean;
    defaultLabel: string;
  }>,
  actionLabel?: string,
  options?: { pivotNormalize?: boolean },
): Promise<Record<string, NormalizedManifestAsset>> {
  const pivotNormalize = options?.pivotNormalize ?? true;

  const decodedEntries = (
    await Promise.all(
      manifest.map(async (cell) => {
        const raw = rawFrames[cell.key];
        if (!raw) return null;
        const img = await loadImageElement(
          dataUrlFromBase64(raw.base64, raw.mimeType),
        );
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 1024;
        canvas.height = img.naturalHeight || 1024;
        const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const bounds = measureAlphaBounds(canvas);
        return {
          cell,
          canvas,
          bounds,
          rawBase64: raw.base64,
          rawMimeType: raw.mimeType,
        };
      }),
    )
  ).filter((item): item is NonNullable<typeof item> => item !== null);

  if (decodedEntries.length === 0) return {};

  const idleDecoded =
    decodedEntries.find((e) => e.cell.role === 'idle') ?? decodedEntries[0];
  let sharedScale = Math.min(
    TARGET_ANCHOR_WIDTH / Math.max(1, idleDecoded.bounds.width),
    TARGET_ANCHOR_HEIGHT / Math.max(1, idleDecoded.bounds.height),
  );

  for (const entry of decodedEntries) {
    const cap = Math.min(
      SAFE_MAX_WIDTH / Math.max(1, entry.bounds.width),
      SAFE_MAX_HEIGHT / Math.max(1, entry.bounds.height),
    );
    if (cap < sharedScale) {
      sharedScale = cap;
    }
  }

  const normalized: Record<string, NormalizedManifestAsset> = {};
  await Promise.all(
    decodedEntries.map(async (entry) => {
      const out = document.createElement('canvas');
      out.width = FRAME_SIZE;
      out.height = FRAME_SIZE;
      const ctx = out.getContext('2d', { colorSpace: 'srgb', alpha: true });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      ctx.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);
      ctx.globalCompositeOperation = 'source-over';
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (!pivotNormalize) {
        const srcW = Math.max(1, entry.canvas.width);
        const srcH = Math.max(1, entry.canvas.height);
        const rawScale = Math.min(FRAME_SIZE / srcW, FRAME_SIZE / srcH);
        const drawW = srcW * rawScale;
        const drawH = srcH * rawScale;
        const drawX = Math.round((FRAME_SIZE - drawW) * 0.5);
        const drawY = Math.round((FRAME_SIZE - drawH) * 0.5);
        ctx.drawImage(
          entry.canvas,
          0,
          0,
          srcW,
          srcH,
          drawX,
          drawY,
          drawW,
          drawH,
        );
      } else {
        const { bounds } = entry;
        const safeScale = Math.min(
          sharedScale,
          SAFE_MAX_WIDTH / Math.max(1, bounds.width),
          SAFE_MAX_HEIGHT / Math.max(1, bounds.height),
        );
        const drawW = bounds.width * safeScale;
        const drawH = bounds.height * safeScale;
        const baselineY =
          entry.cell.role === 'jump' || entry.cell.role === 'fall'
            ? getFrameBaselineY(entry.cell.role)
            : getFrameBaselineY(entry.cell.role, actionLabel);
        const drawX = Math.round((FRAME_SIZE - drawW) * 0.5);
        const drawY = Math.round(Math.max(10, baselineY - drawH));
        ctx.drawImage(
          entry.canvas,
          bounds.minX,
          bounds.minY,
          bounds.width,
          bounds.height,
          drawX,
          drawY,
          drawW,
          drawH,
        );
      }

      const url = out.toDataURL('image/png');
      const boundsOut = measureAlphaBounds(out);
      const image = await loadImageElement(url);
      normalized[entry.cell.key] = {
        key: entry.cell.key,
        role: entry.cell.role,
        label: entry.cell.defaultLabel,
        grounded: entry.cell.grounded,
        url,
        rawBase64: entry.rawBase64,
        rawMimeType: entry.rawMimeType,
        width: FRAME_SIZE,
        height: FRAME_SIZE,
        bounds: boundsOut,
        image,
      };
    }),
  );

  return normalized;
}

async function renderSpriteSheetCanvas(
  sprites: SpriteSet,
): Promise<HTMLCanvasElement> {
  const sheet = document.createElement('canvas');
  sheet.width = FRAME_SIZE * FRAME_ORDER.length;
  sheet.height = FRAME_SIZE;
  const ctx = sheet.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, sheet.width, sheet.height);
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (let i = 0; i < FRAME_ORDER.length; i += 1) {
    const key = FRAME_ORDER[i];
    const asset: SpriteFrameAsset | undefined = sprites[key];
    if (!asset) {
      // Never silently duplicate idle into a missing slot (audit P1-10).
      console.warn(`[sprite-hop] export: missing legacy frame "${key}", cell left blank.`);
      continue;
    }
    const img = asset.image ?? (await loadImageElement(asset.url));
    const scale = Math.min(
      FRAME_SIZE / Math.max(1, img.naturalWidth || FRAME_SIZE),
      FRAME_SIZE / Math.max(1, img.naturalHeight || FRAME_SIZE),
    );
    const drawW = (img.naturalWidth || FRAME_SIZE) * scale;
    const drawH = (img.naturalHeight || FRAME_SIZE) * scale;
    const x = i * FRAME_SIZE + Math.round((FRAME_SIZE - drawW) * 0.5);
    const y = Math.round((FRAME_SIZE - drawH) * 0.5);
    ctx.drawImage(img, x, y, drawW, drawH);
  }

  return sheet;
}

export async function packSpriteSheetDataUrl(
  sprites: SpriteSet,
): Promise<string> {
  const sheet = await renderSpriteSheetCanvas(sprites);
  return sheet.toDataURL('image/png');
}

export async function packSpriteSheetBlob(sprites: SpriteSet): Promise<Blob> {
  const sheet = await renderSpriteSheetCanvas(sprites);
  return new Promise<Blob>((resolve, reject) => {
    sheet.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not encode transparent PNG sprite sheet.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

function slugifyFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'sprite-hop';
}

function triggerDownload(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export async function downloadSpriteSheetPng(
  sprites: SpriteSet,
  characterName: string,
): Promise<void> {
  const blob = await packSpriteSheetBlob(sprites);
  const slug = slugifyFilename(characterName);
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `${slug}-sheet.png`);
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSpriteAtlasJson(
  characterName: string,
  view: GameView,
  actionLabel?: string,
): SpriteAtlasMetadata {
  const slug = slugifyFilename(characterName);
  const atlas = packAtlasMetadata({
    character: characterName,
    view,
    actionLabel,
    frameSize: FRAME_SIZE,
    imageName: `${slug}-sheet.png`,
  });
  const blob = new Blob([JSON.stringify(atlas, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `${slug}-atlas.json`);
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return atlas;
}
