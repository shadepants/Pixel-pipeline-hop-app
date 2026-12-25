import {
  FRAME_ORDER,
  type AlphaBounds,
  type DitherMode,
  type GridRecoveryMethod,
  type OutlineMode,
  type PipelineQaReport,
  type PixelPipelineConfig,
  type SpriteFrameAsset,
  type SpriteFrameItem,
  type SpriteFrameKey,
  type SpriteFrameRole,
  type SpriteSet,
} from '../types.ts';
import {
  createFrameItemsFromBuffers,
  frameKeyToRole,
  getActiveFrameLayer,
  isAirborneRole,
} from './frameStore.ts';
import { generatePixelNormalMap } from './normalMap.ts';
import {
  buildPaletteEntries,
  extractSharedOklabPaletteFromBuffers,
  findNearestPaletteEntry,
  getPresetColors,
  hexToRgb,
  rgbToHex,
  rgbToOklab,
  type OklabColor,
  type PaletteEntry,
} from './oklab.ts';
import { loadImageElement } from './spritePacker.ts';

const BAYER_2X2 = [
  [0, 2],
  [3, 1],
];

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

export interface PipelineProcessedResult {
  sprites: SpriteSet;
  qa: PipelineQaReport;
}

export interface RunPixelPipelineOptions {
  /** Encode normal layers (demand-gated, audit P1-12). Default false. */
  includeNormals?: boolean;
  /** Encode alpha-mask layers (demand-gated, audit P1-12). Default false. */
  includeAlphaMask?: boolean;
  /** @deprecated use includeNormals */
  includeRawNormals?: boolean;
  /** @deprecated use includeAlphaMask */
  includeRawAlphaMask?: boolean;
}

export interface PureFramesPipelineResult {
  frames: Partial<Record<SpriteFrameKey, ImageData>>;
  qa: PipelineQaReport;
  paletteCap: number | null;
}

export interface PureFrameItemsPipelineResult {
  items: SpriteFrameItem[];
  framesById: Record<string, ImageData>;
  qa: PipelineQaReport;
  paletteCap: number | null;
}

export interface PipelineFramesResult {
  frames: SpriteFrameItem[];
  qa: PipelineQaReport;
}

export function createPixelBuffer(
  data: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number,
): ImageData {
  if (typeof ImageData !== 'undefined') {
    return new ImageData(data, width, height);
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

export function createImageDataFromImage(img: HTMLImageElement): ImageData {
  const w = img.naturalWidth || img.width || 256;
  const h = img.naturalHeight || img.height || 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true, alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

export function imageDataToDataUrl(imageData: ImageData): string {
  const canvas = document.createElement('canvas');
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

const MAX_NORMAL_CACHE_ENTRIES = 32;
const normalCache = new Map<
  string,
  { url: string; image: HTMLImageElement; imageData: ImageData }
>();

function fingerprintString(value: string): string {
  // Dual 32-bit FNV-1a hash + length keeps cache keys compact (~24 chars)
  // instead of retaining 50-150KB base64 data URLs inside Map keys.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ ((c + i) & 0xffff), 0x85ebca6b);
  }
  return `${value.length.toString(36)}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function rgbIntToHex(rgb: number): string {
  return rgbToHex((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
}

function makeNormalCacheKey(
  frameKey: string,
  sourceUrl: string,
  config: PixelPipelineConfig,
): string {
  return `${frameKey}|${fingerprintString(sourceUrl)}|${config.normalBevel.toFixed(3)}|${config.normalDetail.toFixed(3)}|${config.normalInvertY ? '1' : '0'}`;
}

async function getOrComputeNormalAsset(
  frameKey: string,
  sourceUrl: string,
  imgData: ImageData,
  config: PixelPipelineConfig,
): Promise<{ url: string; image: HTMLImageElement; imageData: ImageData }> {
  const cacheKey = makeNormalCacheKey(frameKey, sourceUrl, config);
  const cached = normalCache.get(cacheKey);
  if (cached) {
    // Refresh LRU recency on cache hit
    normalCache.delete(cacheKey);
    normalCache.set(cacheKey, cached);
    return cached;
  }
  const normData = generatePixelNormalMap(imgData, {
    bevelDepth: config.normalBevel,
    surfaceDetail: config.normalDetail,
    invertY: config.normalInvertY,
  });
  const url = imageDataToDataUrl(normData);
  const image = await loadImageElement(url);
  if (normalCache.size >= MAX_NORMAL_CACHE_ENTRIES) {
    const oldestKey = normalCache.keys().next().value;
    if (oldestKey) normalCache.delete(oldestKey);
  }
  const entry = { url, image, imageData: normData };
  normalCache.set(cacheKey, entry);
  return entry;
}

export function resolveConfiguredPaletteCap(
  config: PixelPipelineConfig,
): number | null {
  if (config.paletteId === 'auto') {
    return Math.max(2, Math.round(config.autoColorCount));
  }
  if (config.paletteId === 'none') {
    return null;
  }
  const preset = getPresetColors(config.paletteId, config.customPaletteHex);
  return preset.length > 0 ? preset.length : null;
}

export function createErrorQaReport(message: string): PipelineQaReport {
  const clean = message.trim() || 'Pixel pipeline failed.';
  return {
    status: 'error',
    resolution: 0,
    frameCount: 0,
    uniqueColors: 0,
    fringePixels: 0,
    totalOpaqueOrFringePixels: 0,
    fringePercent: 0,
    footJitterPx: 0,
    paletteCap: null,
    emptyFrames: [],
    borderTransparentRatio: 0,
    failedConditions: [clean],
    warnings: [clean],
    activePalette: [],
    errorMessage: clean,
  };
}

/**
 * Flood-fill chroma key from outer edges so flat backgrounds (e.g. #FF00FF or solid studio bg)
 * are cleanly matted without punching holes inside the sprite body.
 */
export function applyBorderChromaKey(
  src: ImageData,
  keyHex: string,
  tolerance: number,
): ImageData {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data);
  const parsed = hexToRgb(keyHex);
  // If key is valid use it; otherwise sample top-left corner pixel
  const keyR = parsed ? parsed.r : out[0];
  const keyG = parsed ? parsed.g : out[1];
  const keyB = parsed ? parsed.b : out[2];
  const tolSq = tolerance * tolerance * 3;

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const matches = (idx: number): boolean => {
    const off = idx * 4;
    if (out[off + 3] === 0) return true;
    const dr = out[off] - keyR;
    const dg = out[off + 1] - keyG;
    const db = out[off + 2] - keyB;
    return dr * dr + dg * dg + db * db <= tolSq;
  };

  const trySeed = (x: number, y: number) => {
    const idx = y * width + x;
    if (!visited[idx] && matches(idx)) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x += 1) {
    trySeed(x, 0);
    trySeed(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    trySeed(0, y);
    trySeed(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    out[idx * 4 + 3] = 0;
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) trySeed(x - 1, y);
    if (x < width - 1) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y < height - 1) trySeed(x, y + 1);
  }

  return createPixelBuffer(out, width, height);
}

/**
 * PixelOE-style morphological dark-edge expansion before downsampling so thin outlines
 * and eyes stay bold and legible at 16x16–32x32 resolution.
 */
function applyOutlineExpansionPrepass(src: ImageData, radius: number): ImageData {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data);
  const r = Math.max(1, Math.min(3, radius));

  // Precompute luminance once in O(W*H) instead of recomputing up to (2r+1)^2 times per pixel.
  const pixelCount = width * height;
  const lum = new Float64Array(pixelCount);
  for (let p = 0; p < pixelCount; p += 1) {
    const idx = p * 4;
    if (data[idx + 3] >= 24) {
      lum[p] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }
  }

  for (let y = 0; y < height; y += 1) {
    const yStart = y - r < 0 ? 0 : y - r;
    const yEnd = y + r >= height ? height - 1 : y + r;
    const rowBase = y * width;

    for (let x = 0; x < width; x += 1) {
      const p = rowBase + x;
      const idx = p * 4;
      if (data[idx + 3] < 24) continue;

      let minLum = lum[p];
      let bestOff = idx;
      let maxLum = minLum;

      const xStart = x - r < 0 ? 0 : x - r;
      const xEnd = x + r >= width ? width - 1 : x + r;

      for (let ny = yStart; ny <= yEnd; ny += 1) {
        const nRowBase = ny * width;
        for (let nx = xStart; nx <= xEnd; nx += 1) {
          const np = nRowBase + nx;
          const nIdx = np * 4;
          if (data[nIdx + 3] < 96) continue;
          const l = lum[np];
          if (l < minLum) {
            minLum = l;
            bestOff = nIdx;
          }
          if (l > maxLum) maxLum = l;
        }
      }

      // Only expand dark ink pixels where strong local contrast exists (avoids muddying flat areas)
      if (maxLum - minLum > 58) {
        out[idx] = data[bestOff];
        out[idx + 1] = data[bestOff + 1];
        out[idx + 2] = data[bestOff + 2];
      }
    }
  }

  return createPixelBuffer(out, width, height);
}

/**
 * Downsamples a high-res frame onto a deterministic 1x pixel lattice using the selected
 * sampling strategy.
 */
export function recoverPixelGridFrame(
  src: ImageData,
  targetSize: number,
  method: GridRecoveryMethod,
  alphaThreshold: number,
): ImageData {
  if (src.width === targetSize && src.height === targetSize) {
    return createPixelBuffer(new Uint8ClampedArray(src.data), src.width, src.height);
  }

  const working =
    method === 'outline-expand'
      ? applyOutlineExpansionPrepass(
          src,
          Math.max(1, Math.round(src.width / targetSize / 3)),
        )
      : src;

  const { width: srcW, height: srcH, data } = working;
  const out = new Uint8ClampedArray(targetSize * targetSize * 4);
  const cellW = srcW / targetSize;
  const cellH = srcH / targetSize;

  if (method === 'nearest-snap') {
    for (let ty = 0; ty < targetSize; ty += 1) {
      const cy = Math.min(srcH - 1, Math.floor((ty + 0.5) * cellH));
      const srcRowOff = cy * srcW * 4;
      const dstRowOff = ty * targetSize * 4;
      for (let tx = 0; tx < targetSize; tx += 1) {
        const cx = Math.min(srcW - 1, Math.floor((tx + 0.5) * cellW));
        const off = srcRowOff + cx * 4;
        const outOff = dstRowOff + tx * 4;
        out[outOff] = data[off];
        out[outOff + 1] = data[off + 1];
        out[outOff + 2] = data[off + 2];
        out[outOff + 3] = data[off + 3];
      }
    }
    return createPixelBuffer(out, targetSize, targetSize);
  }

  const minOpaqueAlpha = Math.min(alphaThreshold, 64);
  const maxCellPixels = (Math.ceil(cellW) + 2) * (Math.ceil(cellH) + 2);
  const cellR = new Uint8Array(maxCellPixels);
  const cellG = new Uint8Array(maxCellPixels);
  const cellB = new Uint8Array(maxCellPixels);
  const cellLum = new Float64Array(maxCellPixels);

  // Reusable scratch buffers eliminate per-cell Array/Map allocations across all frames.
  const isVote = method === 'structure-vote';
  const bucketStamp = isVote ? new Int32Array(4096) : null;
  const bucketCount = isVote ? new Int32Array(4096) : null;
  const bucketR = isVote ? new Int32Array(4096) : null;
  const bucketG = isVote ? new Int32Array(4096) : null;
  const bucketB = isVote ? new Int32Array(4096) : null;
  const bucketLum = isVote ? new Float64Array(4096) : null;
  const touchedBuckets = isVote ? new Int32Array(maxCellPixels) : null;
  const cellOrder = isVote ? null : new Int32Array(maxCellPixels);
  const sortIdxBuf: number[] = [];
  let stamp = 0;

  for (let ty = 0; ty < targetSize; ty += 1) {
    const y0 = Math.floor(ty * cellH);
    const y1 = Math.max(y0 + 1, Math.min(srcH, Math.ceil((ty + 1) * cellH)));

    for (let tx = 0; tx < targetSize; tx += 1) {
      const x0 = Math.floor(tx * cellW);
      const x1 = Math.max(x0 + 1, Math.min(srcW, Math.ceil((tx + 1) * cellW)));
      const outOff = (ty * targetSize + tx) * 4;

      // Collect cell pixel stats
      let totalCount = 0;
      let alphaSum = 0;
      let opaqueCount = 0;

      for (let sy = y0; sy < y1; sy += 1) {
        const rowOff = sy * srcW * 4;
        for (let sx = x0; sx < x1; sx += 1) {
          const off = rowOff + sx * 4;
          const a = data[off + 3];
          totalCount += 1;
          alphaSum += a;
          if (a >= minOpaqueAlpha) {
            const r = data[off];
            const g = data[off + 1];
            const b = data[off + 2];
            cellR[opaqueCount] = r;
            cellG[opaqueCount] = g;
            cellB[opaqueCount] = b;
            cellLum[opaqueCount] = 0.299 * r + 0.587 * g + 0.114 * b;
            opaqueCount += 1;
          }
        }
      }

      const avgAlpha = totalCount > 0 ? Math.round(alphaSum / totalCount) : 0;
      if (opaqueCount === 0 || avgAlpha < 8) {
        out[outOff + 3] = 0;
        continue;
      }

      if (isVote) {
        // Quantized bucket voting (Retro-Diffusion / @xprite inspired):
        // preserves crisp dominant color AND rare 1px high-contrast highlights/eyes.
        stamp += 1;
        let touchedCount = 0;

        for (let i = 0; i < opaqueCount; i += 1) {
          const r = cellR[i];
          const g = cellG[i];
          const b = cellB[i];
          const lum = cellLum[i];
          const bKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
          if (bucketStamp![bKey] === stamp) {
            bucketCount![bKey] += 1;
            bucketR![bKey] += r;
            bucketG![bKey] += g;
            bucketB![bKey] += b;
            bucketLum![bKey] += lum;
          } else {
            bucketStamp![bKey] = stamp;
            bucketCount![bKey] = 1;
            bucketR![bKey] = r;
            bucketG![bKey] = g;
            bucketB![bKey] = b;
            bucketLum![bKey] = lum;
            touchedBuckets![touchedCount] = bKey;
            touchedCount += 1;
          }
        }

        let bestKey = touchedBuckets![0];
        let bestCount = bucketCount![bestKey];
        let brightestKey = -1;
        let brightestAvgLum = -1;
        const minHighlightCount = Math.max(1, opaqueCount * 0.14);

        for (let i = 0; i < touchedCount; i += 1) {
          const bKey = touchedBuckets![i];
          const count = bucketCount![bKey];
          if (count > bestCount) {
            bestCount = count;
            bestKey = bKey;
          }
          const avgLum = bucketLum![bKey] / count;
          if (
            avgLum > 228 &&
            count >= minHighlightCount &&
            (brightestKey === -1 || avgLum > brightestAvgLum)
          ) {
            brightestKey = bKey;
            brightestAvgLum = avgLum;
          }
        }

        // Preserve tiny specular eye glints / highlights when surrounded by dark colors
        const chosenKey =
          brightestKey !== -1 &&
          bucketLum![bestKey] / bestCount < 110 &&
          bucketCount![brightestKey] >= Math.max(1, opaqueCount * 0.16)
            ? brightestKey
            : bestKey;

        const chosenCount = bucketCount![chosenKey];
        out[outOff] = Math.round(bucketR![chosenKey] / chosenCount);
        out[outOff + 1] = Math.round(bucketG![chosenKey] / chosenCount);
        out[outOff + 2] = Math.round(bucketB![chosenKey] / chosenCount);
        out[outOff + 3] = avgAlpha;
      } else {
        // shared-mesh (PPA) & outline-expand (PixelOE):
        // Medoid-by-luminance sampling avoids muddy gray blending at color boundaries.
        let medIdx: number;
        const targetRank = Math.floor(opaqueCount * 0.5);
        if (opaqueCount <= 24) {
          for (let i = 0; i < opaqueCount; i += 1) {
            cellOrder![i] = i;
          }
          for (let i = 1; i < opaqueCount; i += 1) {
            const keyIdx = cellOrder![i];
            const keyLum = cellLum[keyIdx];
            let j = i - 1;
            while (j >= 0 && cellLum[cellOrder![j]] > keyLum) {
              cellOrder![j + 1] = cellOrder![j];
              j -= 1;
            }
            cellOrder![j + 1] = keyIdx;
          }
          medIdx = cellOrder![targetRank];
        } else {
          sortIdxBuf.length = opaqueCount;
          for (let i = 0; i < opaqueCount; i += 1) {
            sortIdxBuf[i] = i;
          }
          sortIdxBuf.sort((a, b) => cellLum[a] - cellLum[b]);
          medIdx = sortIdxBuf[targetRank];
        }
        out[outOff] = cellR[medIdx];
        out[outOff + 1] = cellG[medIdx];
        out[outOff + 2] = cellB[medIdx];
        out[outOff + 3] = avgAlpha;
      }
    }
  }

  return createPixelBuffer(out, targetSize, targetSize);
}

/**
 * Mandatory binary 1-bit alpha threshold pass (Audit §1 & §10: eliminates semi-transparent fringe).
 */
export function applyBinaryAlphaPass(src: ImageData, threshold: number): ImageData {
  const out = new Uint8ClampedArray(src.data);
  const t = Math.max(1, Math.min(254, Math.round(threshold)));
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] >= t) {
      out[i + 3] = 255;
    } else {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
    }
  }
  return createPixelBuffer(out, src.width, src.height);
}

/**
 * Removes isolated 1px detached opaque specks (zero 4-connected opaque neighbors).
 */
export function removeOrphanPixels(src: ImageData): ImageData {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      if (data[off + 3] === 0) continue;
      let neighbors = 0;
      if (x > 0 && data[off - 4 + 3] > 0) neighbors += 1;
      if (x < width - 1 && data[off + 4 + 3] > 0) neighbors += 1;
      if (y > 0 && data[off - width * 4 + 3] > 0) neighbors += 1;
      if (y < height - 1 && data[off + width * 4 + 3] > 0) neighbors += 1;
      if (neighbors === 0) {
        out[off] = 0;
        out[off + 1] = 0;
        out[off + 2] = 0;
        out[off + 3] = 0;
      }
    }
  }
  return createPixelBuffer(out, width, height);
}

/**
 * Quantizes an ImageData onto a locked OKLab palette with optional ordered Bayer dithering.
 */
export function applyOklabPaletteLock(
  src: ImageData,
  palette: readonly PaletteEntry[],
  ditherMode: DitherMode,
  ditherStrength: number,
): ImageData {
  if (palette.length === 0) return src;
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data);
  const strength = Math.max(0, Math.min(1, ditherStrength)) * 0.085;

  if (ditherMode === 'none' || strength === 0) {
    const cache = new Map<number, PaletteEntry>();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const rgbKey = (r << 16) | (g << 8) | b;
      let nearest = cache.get(rgbKey);
      if (!nearest) {
        nearest = findNearestPaletteEntry(rgbToOklab(r, g, b), palette);
        cache.set(rgbKey, nearest);
      }
      out[i] = nearest.r;
      out[i + 1] = nearest.g;
      out[i + 2] = nearest.b;
    }
    return createPixelBuffer(out, width, height);
  }

  const isBayer2 = ditherMode === 'bayer2';
  const labCache = new Map<number, OklabColor>();
  const slotCache = new Map<number, PaletteEntry>();
  const scratchLab: OklabColor = { L: 0, a: 0, b: 0 };

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width * 4;
    const bayerRow2 = isBayer2 ? BAYER_2X2[y & 1] : null;
    const bayerRow4 = isBayer2 ? null : BAYER_4X4[y & 3];
    for (let x = 0; x < width; x += 1) {
      const off = rowOff + x * 4;
      if (data[off + 3] === 0) continue;

      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];
      const rgbKey = (r << 16) | (g << 8) | b;
      const bayerVal = isBayer2 ? bayerRow2![x & 1] : bayerRow4![x & 3];
      const cacheKey = rgbKey * 16 + bayerVal;

      let nearest = slotCache.get(cacheKey);
      if (!nearest) {
        let baseLab = labCache.get(rgbKey);
        if (!baseLab) {
          baseLab = rgbToOklab(r, g, b);
          labCache.set(rgbKey, baseLab);
        }
        const delta = isBayer2
          ? (bayerVal / 4 - 0.375) * strength
          : (bayerVal / 16 - 0.46875) * strength;
        scratchLab.L = Math.max(0, Math.min(1, baseLab.L + delta));
        scratchLab.a = baseLab.a;
        scratchLab.b = baseLab.b;
        nearest = findNearestPaletteEntry(scratchLab, palette);
        slotCache.set(cacheKey, nearest);
      }

      out[off] = nearest.r;
      out[off + 1] = nearest.g;
      out[off + 2] = nearest.b;
    }
  }

  return createPixelBuffer(out, width, height);
}

/**
 * Adds a crisp 1px outer silhouette outline in 4-connected transparent border cells.
 */
export function applyPixelOutline(
  src: ImageData,
  mode: OutlineMode,
  palette: readonly PaletteEntry[],
): ImageData {
  if (mode === 'none') return src;
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data);

  // Hoist constant dark ink lookup once instead of recomputing OKLab distance per border pixel.
  const inkRgb =
    mode === 'ink'
      ? palette.length > 0
        ? findNearestPaletteEntry(rgbToOklab(24, 24, 30), palette)
        : { r: 28, g: 29, b: 34 }
      : null;
  const tintCache =
    mode !== 'ink' && palette.length > 0
      ? new Map<number, PaletteEntry>()
      : null;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      if (data[off + 3] > 0) continue;

      // Look for 4-connected opaque neighbor
      let nOff = -1;
      if (y > 0 && data[off - width * 4 + 3] > 0) nOff = off - width * 4;
      else if (y < height - 1 && data[off + width * 4 + 3] > 0)
        nOff = off + width * 4;
      else if (x > 0 && data[off - 4 + 3] > 0) nOff = off - 4;
      else if (x < width - 1 && data[off + 4 + 3] > 0) nOff = off + 4;

      if (nOff === -1) continue;

      if (inkRgb) {
        out[off] = inkRgb.r;
        out[off + 1] = inkRgb.g;
        out[off + 2] = inkRgb.b;
        out[off + 3] = 255;
      } else {
        // Tinted dark neighbor color (classic 16-bit sel-out outline)
        const tr = Math.round(data[nOff] * 0.34);
        const tg = Math.round(data[nOff + 1] * 0.34);
        const tb = Math.round(data[nOff + 2] * 0.4);
        if (tintCache) {
          const tintKey = (tr << 16) | (tg << 8) | tb;
          let snapped = tintCache.get(tintKey);
          if (!snapped) {
            snapped = findNearestPaletteEntry(rgbToOklab(tr, tg, tb), palette);
            tintCache.set(tintKey, snapped);
          }
          out[off] = snapped.r;
          out[off + 1] = snapped.g;
          out[off + 2] = snapped.b;
        } else {
          out[off] = tr;
          out[off + 1] = tg;
          out[off + 2] = tb;
        }
        out[off + 3] = 255;
      }
    }
  }

  return createPixelBuffer(out, width, height);
}

/**
 * Generates an alpha & fringe diagnostic map:
 * - Fully transparent (a == 0): transparent
 * - Binary opaque (a == 255): crisp white #FFFFFF
 * - Semi-transparent fringe (0 < a < 255): vivid warning magenta #FF2E93
 */
export function generateAlphaDiagnosticMask(src: ImageData): ImageData {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) {
      out[i + 3] = 0;
    } else if (a === 255) {
      out[i] = 248;
      out[i + 1] = 246;
      out[i + 2] = 241;
      out[i + 3] = 255;
    } else {
      // Semi-transparent fringe pixel highlighted in bright magenta!
      out[i] = 255;
      out[i + 1] = 46;
      out[i + 2] = 147;
      out[i + 3] = 255;
    }
  }
  return createPixelBuffer(out, width, height);
}

export function measureImageDataBounds(img: ImageData): AlphaBounds {
  const { width, height, data } = img;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let opaquePixels = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = data[(y * width + x) * 4 + 3];
      if (a > 0) {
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

export function shiftImageDataInteger(
  src: ImageData,
  dx: number,
  dy: number,
): ImageData {
  const ix = Math.round(dx);
  const iy = Math.round(dy);
  if (ix === 0 && iy === 0) {
    return src;
  }
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const ny = y + iy;
    if (ny < 0 || ny >= height) continue;
    for (let x = 0; x < width; x += 1) {
      const nx = x + ix;
      if (nx < 0 || nx >= width) continue;
      const srcOff = (y * width + x) * 4;
      const dstOff = (ny * width + nx) * 4;
      out[dstOff] = data[srcOff];
      out[dstOff + 1] = data[srcOff + 1];
      out[dstOff + 2] = data[srcOff + 2];
      out[dstOff + 3] = data[srcOff + 3];
    }
  }
  return createPixelBuffer(out, width, height);
}

/**
 * Deterministic bottom-center foot-baseline alignment across grounded frames.
 * - Preserves bit-for-bit identity (0px shift) when grounded frames already share the
 *   anchor frame's bottom edge (`footJitterPx === 0`), protecting Phase 1 parity.
 * - When a grounded frame drifts vertically from the anchor (`idle` or first grounded
 *   non-empty frame), shifts it by integer pixels so feet lock cleanly without clipping.
 */
export function alignGroundedFramesBottomCenter(
  entries: ReadonlyArray<{
    id: string;
    role: SpriteFrameRole;
    imageData: ImageData;
  }>,
): Map<string, ImageData> {
  const out = new Map<string, ImageData>();
  for (const e of entries) {
    out.set(e.id, e.imageData);
  }

  const grounded = entries
    .filter((e) => !isAirborneRole(e.role))
    .map((e) => ({ ...e, bounds: measureImageDataBounds(e.imageData) }))
    .filter((e) => e.bounds.opaquePixels > 0);

  if (grounded.length < 2) {
    return out;
  }

  const anchor = grounded.find((e) => e.role === 'idle') ?? grounded[0];
  const targetMaxY = anchor.bounds.maxY;
  const allAligned = grounded.every((e) => e.bounds.maxY === targetMaxY);
  if (allAligned) {
    return out;
  }

  for (const entry of grounded) {
    const rawDy = targetMaxY - entry.bounds.maxY;
    if (rawDy === 0) continue;
    const minAllowedDy = -entry.bounds.minY;
    const maxAllowedDy = entry.imageData.height - 1 - entry.bounds.maxY;
    const clampedDy = Math.max(minAllowedDy, Math.min(maxAllowedDy, rawDy));
    if (clampedDy !== 0) {
      out.set(entry.id, shiftImageDataInteger(entry.imageData, 0, clampedDy));
    }
  }

  return out;
}

/**
 * Evaluates true pixel-level QA telemetry across any ordered list of N frames
 * using the exact Phase 1 honest, mode-aware QA gate rules.
 */
/**
 * 1x opaque-background gates (audit P1-3). A frame fails when less than
 * half its border is transparent (clipped/opaque background), or when its
 * visible pixels form a near-solid rectangle covering >=85% of the frame
 * (opaque block inset by a thin transparent border — border ratio alone
 * cannot catch that). Thresholds chosen so a large legitimate sprite
 * (bbox ~80% of frame) still passes.
 */
export const QA_MIN_BORDER_TRANSPARENT_RATIO = 0.5;
export const QA_OPAQUE_RECT_MIN_FRAME_COVERAGE = 0.85;
export const QA_OPAQUE_RECT_MIN_BBOX_FILL = 0.98;
/** Palette 'none' above this many colours is PASS-WITH-WARNING, not PASS. */
export const QA_UNLOCKED_PALETTE_WARN_COLORS = 48;

export function evaluateFrameEntriesQa(
  entries: ReadonlyArray<{
    key: string;
    role: SpriteFrameRole;
    /** null = enabled slot with no buffer (missing frame, audit P1-1). */
    imageData: ImageData | null;
  }>,
  pipelineEnabled: boolean,
  options?: {
    paletteCap?: number | null;
    /** Locked palette hexes; when set, membership is gated, not just count. */
    paletteColors?: readonly string[] | null;
  },
): PipelineQaReport {
  const paletteCap = options?.paletteCap ?? null;

  if (entries.length === 0) {
    const failedConditions = pipelineEnabled
      ? ['No sprite frames present (empty sheet).']
      : [];
    return {
      status: pipelineEnabled ? 'fail' : 'raw',
      resolution: 0,
      frameCount: 0,
      uniqueColors: 0,
      fringePixels: 0,
      totalOpaqueOrFringePixels: 0,
      fringePercent: 0,
      footJitterPx: 0,
      paletteCap,
      emptyFrames: [],
      borderTransparentRatio: 0,
      failedConditions,
      warnings: [...failedConditions],
      activePalette: [],
    };
  }

  const colorCounts = new Map<number, number>();
  let fringePixels = 0;
  let totalVisible = 0;
  let totalBorderPixels = 0;
  let transparentBorderPixels = 0;
  let resolution = entries.find((e) => e.imageData)?.imageData?.width ?? 0;
  const groundedMaxYs: number[] = [];
  const emptyFrames: string[] = [];
  const missingFrames: string[] = [];
  const opaqueBorderFrames: string[] = [];
  const opaqueRectFrames: string[] = [];
  const frameSizes = new Set<string>();

  for (const entry of entries) {
    const img = entry.imageData;
    if (!img) {
      // Enabled-but-empty slot: exports draw it blank, so QA must fail it
      // by name instead of silently excluding it (audit P1-1).
      missingFrames.push(entry.key);
      emptyFrames.push(entry.key);
      continue;
    }
    frameSizes.add(`${img.width}x${img.height}`);
    const { data, width, height } = img;
    let maxY = -1;
    let frameOpaqueCount = 0;
    let frameVisibleCount = 0;
    let frameBorderTotal = 0;
    let frameBorderTransparent = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;

    for (let y = 0; y < height; y += 1) {
      const isBorderRow = y === 0 || y === height - 1;
      for (let x = 0; x < width; x += 1) {
        const isBorder = isBorderRow || x === 0 || x === width - 1;
        const off = (y * width + x) * 4;
        const a = data[off + 3];

        if (isBorder) {
          frameBorderTotal += 1;
          totalBorderPixels += 1;
          if (a === 0) {
            frameBorderTransparent += 1;
            transparentBorderPixels += 1;
          }
        }

        if (a === 0) continue;
        frameVisibleCount += 1;
        totalVisible += 1;
        if (a === 255) {
          frameOpaqueCount += 1;
        } else {
          fringePixels += 1;
        }
        if (y > maxY) maxY = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        const rgbKey = (data[off] << 16) | (data[off + 1] << 8) | data[off + 2];
        colorCounts.set(rgbKey, (colorCounts.get(rgbKey) ?? 0) + 1);
      }
    }

    if (pipelineEnabled) {
      if (frameOpaqueCount === 0) {
        emptyFrames.push(entry.key);
      } else {
        const borderRatio =
          frameBorderTotal > 0 ? frameBorderTransparent / frameBorderTotal : 1;
        if (borderRatio < QA_MIN_BORDER_TRANSPARENT_RATIO) {
          opaqueBorderFrames.push(entry.key);
        }
        const bboxW = maxX - minX + 1;
        const bboxH = maxY - minY + 1;
        const bboxArea = bboxW * bboxH;
        if (
          bboxArea >= QA_OPAQUE_RECT_MIN_FRAME_COVERAGE * width * height &&
          frameVisibleCount >= QA_OPAQUE_RECT_MIN_BBOX_FILL * bboxArea
        ) {
          opaqueRectFrames.push(entry.key);
        }
      }
    } else {
      if (frameVisibleCount === 0) {
        emptyFrames.push(entry.key);
      } else if (frameBorderTotal > 0 && frameBorderTransparent === 0) {
        opaqueBorderFrames.push(entry.key);
      }
    }

    if (!isAirborneRole(entry.role) && maxY >= 0) {
      groundedMaxYs.push(maxY);
    }
  }

  const fringePercent =
    totalVisible > 0
      ? Number(((fringePixels / totalVisible) * 100).toFixed(1))
      : 0;

  const borderTransparentRatio =
    totalBorderPixels > 0
      ? Number((transparentBorderPixels / totalBorderPixels).toFixed(4))
      : 0;

  const footJitterPx =
    groundedMaxYs.length >= 2
      ? Math.max(...groundedMaxYs) - Math.min(...groundedMaxYs)
      : 0;

  const activePalette = Array.from(colorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 64)
    .map(([rgbInt]) => rgbIntToHex(rgbInt));

  const failedConditions: string[] = [];
  const warnings: string[] = [];

  if (pipelineEnabled) {
    if (missingFrames.length > 0) {
      failedConditions.push(
        `Missing frame(s) — enabled slot(s) with no image, exported blank: ${missingFrames.join(', ')}.`,
      );
    }
    const missingSet = new Set(missingFrames);
    const blankFrames = emptyFrames.filter((k) => !missingSet.has(k));
    if (blankFrames.length === entries.length) {
      failedConditions.push('All frames are empty (0 opaque pixels).');
    } else if (blankFrames.length > 0) {
      failedConditions.push(
        `Empty frame(s) with 0 opaque pixels: ${blankFrames.join(', ')}.`,
      );
    }

    if (fringePixels > 0) {
      failedConditions.push(
        `${fringePixels} semi-transparent fringe pixel${fringePixels === 1 ? '' : 's'} (0 < alpha < 255, ${fringePercent.toFixed(1)}%) — enable Binary 1-Bit Alpha.`,
      );
    }

    if (footJitterPx > 1) {
      failedConditions.push(
        `${footJitterPx}px vertical foot drift across grounded frames (max 1px allowed).`,
      );
    }

    if (paletteCap !== null && colorCounts.size > paletteCap) {
      failedConditions.push(
        `${colorCounts.size} unique colors exceed configured ${paletteCap}-color palette cap.`,
      );
    }

    const paletteColors = options?.paletteColors;
    if (paletteColors && paletteColors.length > 0) {
      const allowed = new Set(
        paletteColors.map((hex) => hex.trim().toUpperCase()),
      );
      const offPalette: string[] = [];
      for (const rgbInt of colorCounts.keys()) {
        const hex = rgbIntToHex(rgbInt);
        if (!allowed.has(hex)) {
          offPalette.push(hex);
        }
      }
      if (offPalette.length > 0) {
        failedConditions.push(
          `${offPalette.length} color(s) not in the locked palette (e.g. ${offPalette.slice(0, 4).join(', ')}) — manual edits bypassing the palette lock.`,
        );
      }
    }

    if (opaqueBorderFrames.length > 0) {
      failedConditions.push(
        `Less than ${Math.round(QA_MIN_BORDER_TRANSPARENT_RATIO * 100)}% transparent border (clipped or opaque background) on: ${opaqueBorderFrames.join(', ')}.`,
      );
    }
    if (opaqueRectFrames.length > 0) {
      failedConditions.push(
        `Near-solid opaque rectangle covering the frame (opaque background, not a sprite silhouette) on: ${opaqueRectFrames.join(', ')}.`,
      );
    }
    if (frameSizes.size > 1) {
      failedConditions.push(
        `Mixed frame sizes (${Array.from(frameSizes).join(', ')}) — all frames must share one resolution.`,
      );
    } else if (frameSizes.size === 1) {
      const [only] = Array.from(frameSizes);
      const [w, h] = only.split('x').map(Number);
      if (w !== h) {
        failedConditions.push(`Non-square frame size ${only}.`);
      }
    }

    warnings.push(...failedConditions);
    if (
      paletteCap === null &&
      colorCounts.size > QA_UNLOCKED_PALETTE_WARN_COLORS
    ) {
      warnings.push(
        `${colorCounts.size} colors detected with no palette locked — lock a shared OKLab palette for consistent 1× pixel sets.`,
      );
    }
  } else {
    if (missingFrames.length > 0) {
      failedConditions.push(
        `Missing frame(s) — enabled slot(s) with no image, exported blank: ${missingFrames.join(', ')}.`,
      );
    }
    if (emptyFrames.length === entries.length) {
      failedConditions.push('All frames are empty (0 visible pixels).');
    } else if (emptyFrames.length > 0) {
      failedConditions.push(
        `Empty frame(s) with 0 visible pixels: ${emptyFrames.join(', ')}.`,
      );
    }

    if (opaqueBorderFrames.length > 0) {
      failedConditions.push(
        `0% transparent border pixels (white-flattened or opaque background) on: ${opaqueBorderFrames.join(', ')}.`,
      );
    }

    warnings.push(...failedConditions);
  }

  const hasUnlockedPaletteWarning =
    pipelineEnabled &&
    paletteCap === null &&
    colorCounts.size > QA_UNLOCKED_PALETTE_WARN_COLORS;
  const status: PipelineQaReport['status'] = pipelineEnabled
    ? failedConditions.length > 0
      ? 'fail'
      : hasUnlockedPaletteWarning
        ? 'warn'
        : 'pass'
    : failedConditions.length > 0
      ? 'fail'
      : 'raw';

  return {
    status,
    resolution,
    frameCount: entries.length,
    uniqueColors: colorCounts.size,
    fringePixels,
    totalOpaqueOrFringePixels: totalVisible,
    fringePercent,
    footJitterPx,
    paletteCap,
    emptyFrames,
    borderTransparentRatio,
    failedConditions,
    warnings,
    activePalette,
  };
}

/**
 * Evaluates true pixel-level QA telemetry across a legacy 4-frame map.
 */
export function evaluatePipelineQa(
  framesData: Partial<Record<SpriteFrameKey, ImageData>>,
  pipelineEnabled: boolean,
  options?: { paletteCap?: number | null },
): PipelineQaReport {
  const entries = FRAME_ORDER.filter((k) => Boolean(framesData[k])).map(
    (key) => ({
      key,
      role: frameKeyToRole(key),
      imageData: framesData[key]!,
    }),
  );
  return evaluateFrameEntriesQa(entries, pipelineEnabled, options);
}

/**
 * Pure, synchronous, deterministic buffer-to-buffer execution of Stages 1–4
 * over a dynamic N-frame SpriteFrameItem[] store.
 * Runs identically in browser and Node (`node --test`) without DOM canvases.
 */
export function processFrameItemsBuffers(
  frameItems: readonly SpriteFrameItem[],
  config: PixelPipelineConfig,
): PureFrameItemsPipelineResult {
  const paletteCap = config.enabled ? resolveConfiguredPaletteCap(config) : null;
  const presentItems = frameItems.filter((item) =>
    Boolean(item.normalized?.imageData ?? item.raw?.imageData),
  );

  if (presentItems.length === 0) {
    return {
      items: frameItems.map((item) => ({ ...item })),
      framesById: {},
      // Enabled-but-missing slots are named QA failures, not an empty sheet.
      qa: evaluateFrameEntriesQa(
        frameItems
          .filter((item) => item.enabled)
          .map((item) => ({ key: String(item.key), role: item.role, imageData: null })),
        config.enabled,
        { paletteCap },
      ),
      paletteCap,
    };
  }

  const sourceBufferFor = (item: SpriteFrameItem): ImageData =>
    (item.normalized?.imageData ?? item.raw?.imageData)!;

  if (!config.enabled) {
    const framesById: Record<string, ImageData> = {};
    const nextItems = frameItems.map((item) => {
      const src = item.normalized?.imageData ?? item.raw?.imageData;
      if (!src) return { ...item };
      const dx = Math.round(item.offsetX ?? 0);
      const dy = Math.round(item.offsetY ?? 0);
      const copy =
        dx !== 0 || dy !== 0
          ? shiftImageDataInteger(src, dx, dy)
          : createPixelBuffer(
              new Uint8ClampedArray(src.data),
              src.width,
              src.height,
            );
      framesById[item.id] = copy;
      return {
        ...item,
        processed: null,
        bounds: measureImageDataBounds(copy),
      };
    });

    const qaTarget = nextItems
      .filter((item) => item.enabled)
      .map((item) => ({
        key: String(item.key),
        role: item.role,
        imageData: framesById[item.id] ?? null,
      }));

    return {
      items: nextItems,
      framesById,
      qa: evaluateFrameEntriesQa(qaTarget, false, { paletteCap: null }),
      paletteCap: null,
    };
  }

  // Stage 1 + 2: Optional Chroma Key + Deterministic Grid Recovery + Shared Binary Alpha + Orphans
  const snappedById = new Map<string, ImageData>();
  for (const item of presentItems) {
    let cur = sourceBufferFor(item);
    if (config.chromaKeyEnabled) {
      cur = applyBorderChromaKey(
        cur,
        config.chromaKeyHex,
        config.chromaKeyTolerance,
      );
    }
    cur = recoverPixelGridFrame(
      cur,
      config.resolution,
      config.recoveryMethod,
      config.alphaThreshold,
    );
    if (config.binaryAlpha) {
      cur = applyBinaryAlphaPass(cur, config.alphaThreshold);
    }
    if (config.cleanOrphans) {
      cur = removeOrphanPixels(cur);
    }
    snappedById.set(item.id, cur);
  }

  // Optional Bottom-Center Pivot Normalization (default ON; bypass when OFF so raw foot jitter shows in QA)
  if (config.pivotNormalize !== false) {
    const alignedMap = alignGroundedFramesBottomCenter(
      presentItems.map((item) => ({
        id: item.id,
        role: item.role,
        imageData: snappedById.get(item.id)!,
      })),
    );
    for (const [id, img] of alignedMap.entries()) {
      snappedById.set(id, img);
    }
  }

  // Stage 3: Shared Multi-Frame OKLab Palette Lock (unchanged OKLab k-means core)
  const paletteSourceItems = presentItems.some((i) => i.enabled)
    ? presentItems.filter((i) => i.enabled)
    : presentItems;

  let lockedPalette: PaletteEntry[] = [];
  if (config.paletteId === 'auto') {
    lockedPalette = extractSharedOklabPaletteFromBuffers(
      paletteSourceItems.map((item) => snappedById.get(item.id)!),
      config.autoColorCount,
    );
  } else if (config.paletteId !== 'none') {
    const presetHex = getPresetColors(
      config.paletteId,
      config.customPaletteHex,
    );
    lockedPalette = buildPaletteEntries(presetHex);
  }

  // Stage 4: Quantize + Optional Outline + Apply Manual 1x Touch-Up Overrides
  const framesById: Record<string, ImageData> = {};
  const nextItems = frameItems.map((item) => {
    const snapped = snappedById.get(item.id);
    if (!snapped) return { ...item };

    let finalImg: ImageData;
    const manual = item.manualEdit;
    if (
      manual &&
      manual.width === config.resolution &&
      manual.height === config.resolution
    ) {
      finalImg = createPixelBuffer(
        new Uint8ClampedArray(manual.data),
        manual.width,
        manual.height,
      );
    } else {
      let cur = snapped;
      if (lockedPalette.length > 0) {
        cur = applyOklabPaletteLock(
          cur,
          lockedPalette,
          config.ditherMode,
          config.ditherStrength,
        );
      }
      if (config.outlineMode !== 'none') {
        cur = applyPixelOutline(cur, config.outlineMode, lockedPalette);
      }
      finalImg = cur;
    }

    const dx = Math.round(item.offsetX ?? 0);
    const dy = Math.round(item.offsetY ?? 0);
    if (dx !== 0 || dy !== 0) {
      finalImg = shiftImageDataInteger(finalImg, dx, dy);
    }

    framesById[item.id] = finalImg;
    return {
      ...item,
      processed: {
        url: item.processed?.url ?? '',
        width: finalImg.width,
        height: finalImg.height,
        image: item.processed?.image ?? null,
        imageData: finalImg,
        isPixelArt: true,
      },
      bounds: measureImageDataBounds(finalImg),
    };
  });

  const qaEntries = nextItems
    .filter((item) => item.enabled)
    .map((item) => ({
      key: String(item.key),
      role: item.role,
      imageData: framesById[item.id] ?? null,
    }));

  return {
    items: nextItems,
    framesById,
    qa: {
      ...evaluateFrameEntriesQa(qaEntries, true, {
        paletteCap,
        paletteColors:
          lockedPalette.length > 0 ? lockedPalette.map((e) => e.hex) : null,
      }),
      lockedPalette: lockedPalette.map((e) => e.hex),
    },
    paletteCap,
  };
}

/**
 * Pure, synchronous, deterministic buffer-to-buffer execution of Stages 1–4.
 * Runs identically in browser and Node (`node --test`) without DOM canvases.
 * Delegates directly to processFrameItemsBuffers so 4-frame and N-frame paths share one core.
 */
export function processFramesBuffers(
  decodedMap: Partial<Record<SpriteFrameKey, ImageData>>,
  config: PixelPipelineConfig,
  manualOverrides?: Partial<Record<SpriteFrameKey, ImageData>>,
): PureFramesPipelineResult {
  const items = createFrameItemsFromBuffers(decodedMap).map((item) => {
    const legacyKey = item.key as SpriteFrameKey;
    return {
      ...item,
      manualEdit: manualOverrides?.[legacyKey] ?? null,
    };
  });

  const result = processFrameItemsBuffers(items, config);
  const frames: Partial<Record<SpriteFrameKey, ImageData>> = {};
  for (const item of result.items) {
    const buf = result.framesById[item.id];
    if (buf) {
      frames[item.key as SpriteFrameKey] = buf;
    }
  }

  return {
    frames,
    qa: result.qa,
    paletteCap: result.paletteCap,
  };
}

/**
 * Processes a single regenerated candidate cell against an existing locked sheet palette
 * without re-fitting OKLab k-means or mutating any untouched frames.
 */
export function processSingleCellWithLockedPalette(options: {
  candidateNormalized: ImageData;
  targetRole: SpriteFrameRole;
  existingItems: readonly SpriteFrameItem[];
  targetId: string;
  config: PixelPipelineConfig;
  lockedPaletteHex?: readonly string[];
}): ImageData {
  const {
    candidateNormalized,
    targetRole,
    existingItems,
    targetId,
    config,
    lockedPaletteHex,
  } = options;

  if (!config.enabled) {
    return createPixelBuffer(
      new Uint8ClampedArray(candidateNormalized.data),
      candidateNormalized.width,
      candidateNormalized.height,
    );
  }

  // Stage 1 + 2 on the candidate cell only
  let cur = candidateNormalized;
  if (config.chromaKeyEnabled) {
    cur = applyBorderChromaKey(
      cur,
      config.chromaKeyHex,
      config.chromaKeyTolerance,
    );
  }
  cur = recoverPixelGridFrame(
    cur,
    config.resolution,
    config.recoveryMethod,
    config.alphaThreshold,
  );
  if (config.binaryAlpha) {
    cur = applyBinaryAlphaPass(cur, config.alphaThreshold);
  }
  if (config.cleanOrphans) {
    cur = removeOrphanPixels(cur);
  }

  // Optional bottom-center alignment against untouched grounded anchor (never shifts untouched frames)
  if (config.pivotNormalize !== false && !isAirborneRole(targetRole)) {
    const untouchedGrounded = existingItems
      .filter((item) => item.id !== targetId && !isAirborneRole(item.role))
      .map((item) => ({
        item,
        buf: item.processed?.imageData ?? item.normalized?.imageData ?? null,
      }))
      .filter((entry): entry is { item: SpriteFrameItem; buf: ImageData } =>
        Boolean(entry.buf && entry.buf.height === cur.height),
      );

    const anchor =
      untouchedGrounded.find((e) => e.item.role === 'idle') ??
      untouchedGrounded[0];
    if (anchor) {
      const anchorBounds = measureImageDataBounds(anchor.buf);
      const curBounds = measureImageDataBounds(cur);
      if (anchorBounds.opaquePixels > 0 && curBounds.opaquePixels > 0) {
        const rawDy = anchorBounds.maxY - curBounds.maxY;
        if (rawDy !== 0) {
          const minAllowedDy = -curBounds.minY;
          const maxAllowedDy = cur.height - 1 - curBounds.maxY;
          const clampedDy = Math.max(minAllowedDy, Math.min(maxAllowedDy, rawDy));
          if (clampedDy !== 0) {
            cur = shiftImageDataInteger(cur, 0, clampedDy);
          }
        }
      }
    }
  }

  // Stage 3/4: Quantize strictly against the existing locked sheet palette (no k-means re-fit)
  let paletteEntries: PaletteEntry[] = [];
  if (lockedPaletteHex && lockedPaletteHex.length > 0) {
    paletteEntries = buildPaletteEntries(lockedPaletteHex);
  } else if (config.paletteId !== 'none' && config.paletteId !== 'auto') {
    paletteEntries = buildPaletteEntries(
      getPresetColors(config.paletteId, config.customPaletteHex),
    );
  } else if (config.paletteId === 'auto') {
    // Derive locked palette from untouched processed frames if caller didn't pass activePalette
    const rgbSet = new Set<number>();
    for (const item of existingItems) {
      if (item.id === targetId) continue;
      const buf = item.processed?.imageData;
      if (!buf) continue;
      for (let i = 0; i < buf.data.length; i += 4) {
        if (buf.data[i + 3] > 0) {
          rgbSet.add(
            (buf.data[i] << 16) | (buf.data[i + 1] << 8) | buf.data[i + 2],
          );
        }
      }
    }
    if (rgbSet.size > 0) {
      paletteEntries = buildPaletteEntries(
        Array.from(rgbSet, (rgbInt) => rgbIntToHex(rgbInt)),
      );
    }
  }

  if (paletteEntries.length > 0) {
    cur = applyOklabPaletteLock(
      cur,
      paletteEntries,
      config.ditherMode,
      config.ditherStrength,
    );
  }
  if (config.outlineMode !== 'none') {
    cur = applyPixelOutline(cur, config.outlineMode, paletteEntries);
  }

  return cur;
}

/**
 * Pure store replacement for an accepted regenerated cell.
 * Guarantees both raw and processed RGBA buffers of every untouched frame remain 100% identical.
 */
export function replaceFrameItemWithLockedPalette(options: {
  existingItems: readonly SpriteFrameItem[];
  targetId: string;
  candidateRaw: { base64: string; mimeType: string; imageData?: ImageData | null };
  candidateNormalized: ImageData;
  config: PixelPipelineConfig;
  lockedPaletteHex?: readonly string[];
}): {
  items: SpriteFrameItem[];
  qa: PipelineQaReport;
  processedCandidate: ImageData;
} {
  const {
    existingItems,
    targetId,
    candidateRaw,
    candidateNormalized,
    config,
    lockedPaletteHex,
  } = options;

  const targetItem = existingItems.find(
    (item) => item.id === targetId || item.key === targetId,
  );
  if (!targetItem) {
    throw new Error(`Target frame "${targetId}" not found in frame store.`);
  }

  const processedCandidate = processSingleCellWithLockedPalette({
    candidateNormalized,
    targetRole: targetItem.role,
    existingItems,
    targetId: targetItem.id,
    config,
    lockedPaletteHex,
  });

  const nextItems = existingItems.map((item) => {
    if (item.id !== targetItem.id) {
      // Untouched frames returned completely intact
      return item;
    }
    return {
      ...item,
      raw: {
        base64: candidateRaw.base64,
        mimeType: candidateRaw.mimeType,
        width: candidateRaw.imageData?.width ?? candidateNormalized.width,
        height: candidateRaw.imageData?.height ?? candidateNormalized.height,
        imageData: candidateRaw.imageData ?? candidateNormalized,
      },
      normalized: {
        url: item.normalized?.url ?? '',
        width: candidateNormalized.width,
        height: candidateNormalized.height,
        image: item.normalized?.image ?? null,
        imageData: candidateNormalized,
        isPixelArt: false,
      },
      processed: config.enabled
        ? {
            url: item.processed?.url ?? '',
            width: processedCandidate.width,
            height: processedCandidate.height,
            image: item.processed?.image ?? null,
            imageData: processedCandidate,
            isPixelArt: true,
          }
        : null,
      bounds: measureImageDataBounds(
        config.enabled ? processedCandidate : candidateNormalized,
      ),
      manualEdit: null,
    };
  });

  const qaEntries = nextItems
    .filter((item) => item.enabled)
    .map((item) => ({
      key: String(item.key),
      role: item.role,
      imageData:
        (config.enabled
          ? item.processed?.imageData ?? item.normalized?.imageData
          : item.normalized?.imageData ?? item.raw?.imageData) ?? null,
    }));

  const paletteCap = config.enabled ? resolveConfiguredPaletteCap(config) : null;
  const qa = evaluateFrameEntriesQa(qaEntries, config.enabled, {
    paletteCap,
    paletteColors:
      config.enabled && lockedPaletteHex && lockedPaletteHex.length > 0
        ? lockedPaletteHex
        : null,
  });

  return {
    items: nextItems,
    qa,
    processedCandidate,
  };
}

/**
 * Ensures every enabled loaded frame in a dynamic SpriteFrameItem[] store has
 * an up-to-date tangent-space normal map matching current frame URLs and normal settings.
 */
export async function ensureNormalsForFrameItems(
  frames: readonly SpriteFrameItem[],
  config: PixelPipelineConfig,
): Promise<SpriteFrameItem[]> {
  return Promise.all(
    frames.map(async (item) => {
      if (!item.enabled) return item;
      const layer = getActiveFrameLayer(item, true);
      if (!layer?.url) return item;

      const cacheKey = makeNormalCacheKey(item.id, layer.url, config);
      const cached = normalCache.get(cacheKey);
      if (cached && item.normal?.url === cached.url && item.normal.image) {
        return item;
      }

      const img = layer.image ?? (await loadImageElement(layer.url));
      const imgData = layer.imageData ?? createImageDataFromImage(img);
      const normalAsset = await getOrComputeNormalAsset(
        item.id,
        layer.url,
        imgData,
        config,
      );

      return {
        ...item,
        normal: {
          url: normalAsset.url,
          width: imgData.width,
          height: imgData.height,
          image: normalAsset.image,
          imageData: normalAsset.imageData,
          isPixelArt: Boolean(layer.isPixelArt),
        },
      };
    }),
  );
}

/**
 * Ensures alpha diagnostic masks on demand (audit P1-12), deriving from the
 * active layer buffer without re-running the pipeline. Returns identical
 * item references when masks are already present.
 */
export async function ensureAlphaMasksForFrameItems(
  frames: readonly SpriteFrameItem[],
): Promise<SpriteFrameItem[]> {
  return Promise.all(
    frames.map(async (item) => {
      if (!item.enabled || item.alpha?.url) return item;
      const layer = getActiveFrameLayer(item, true);
      if (!layer) return item;
      const imgData =
        layer.imageData ??
        (layer.image
          ? createImageDataFromImage(layer.image)
          : layer.url
            ? createImageDataFromImage(await loadImageElement(layer.url))
            : null);
      if (!imgData) return item;
      const mask = generateAlphaDiagnosticMask(imgData);
      const url = imageDataToDataUrl(mask);
      return {
        ...item,
        alpha: {
          url,
          width: mask.width,
          height: mask.height,
          image: await loadImageElement(url),
          imageData: mask,
          isPixelArt: Boolean(layer.isPixelArt),
        },
      };
    }),
  );
}

/**
 * Ensures every present frame in a legacy SpriteSet has an up-to-date tangent-space normal map.
 */
export async function ensureNormalsForSpriteSet(
  sprites: SpriteSet,
  config: PixelPipelineConfig,
): Promise<SpriteSet> {
  const presentKeys = FRAME_ORDER.filter((k) => Boolean(sprites[k]?.url));
  if (presentKeys.length === 0) return sprites;

  const updated: SpriteSet = { ...sprites };
  await Promise.all(
    presentKeys.map(async (key) => {
      const asset = sprites[key]!;
      const cacheKey = makeNormalCacheKey(key, asset.url, config);
      const cached = normalCache.get(cacheKey);
      if (cached && asset.normalUrl === cached.url && asset.normalImage) {
        return;
      }
      const img = asset.image ?? (await loadImageElement(asset.url));
      const imgData = createImageDataFromImage(img);
      const normalAsset = await getOrComputeNormalAsset(
        key,
        asset.url,
        imgData,
        config,
      );
      updated[key] = {
        ...asset,
        normalUrl: normalAsset.url,
        normalImage: normalAsset.image,
      };
    }),
  );

  return updated;
}

/**
 * Runs the complete deterministic CPU/browser Pixel Pipeline across a dynamic SpriteFrameItem[] store.
 * Preserves enabled flags, raw payloads, and manualEdit overrides while populating
 * processed/normal/alpha layers and QA metrics.
 */
export async function runPixelPipelineForFrames(
  baseFrames: readonly SpriteFrameItem[],
  config: PixelPipelineConfig,
  options?: RunPixelPipelineOptions,
): Promise<PipelineFramesResult> {
  const loadedItems = baseFrames.filter((item) =>
    Boolean(item.normalized?.url || item.normalized?.imageData),
  );

  if (loadedItems.length === 0) {
    return {
      frames: baseFrames.map((item) => ({ ...item })),
      // Enabled-but-empty slots fail QA by name (audit P1-1), even when
      // nothing at all is loaded.
      qa: evaluateFrameEntriesQa(
        baseFrames
          .filter((item) => item.enabled)
          .map((item) => ({
            key: String(item.key),
            role: item.role,
            imageData: null,
          })),
        config.enabled,
        {
          paletteCap: config.enabled
            ? resolveConfiguredPaletteCap(config)
            : null,
        },
      ),
    };
  }

  // Decode base normalized images into ImageData buffers
  const decodedFrames: SpriteFrameItem[] = await Promise.all(
    baseFrames.map(async (item) => {
      if (!item.normalized?.url && !item.normalized?.imageData) {
        return { ...item };
      }
      if (item.normalized?.imageData) {
        return { ...item };
      }
      const img =
        item.normalized!.image ?? (await loadImageElement(item.normalized!.url));
      const imgData = createImageDataFromImage(img);
      return {
        ...item,
        normalized: {
          ...item.normalized!,
          image: img,
          imageData: imgData,
        },
      };
    }),
  );

  if (!config.enabled) {
    const wantAlphaMask = Boolean(
      options?.includeAlphaMask ?? options?.includeRawAlphaMask,
    );
    const wantNormals = Boolean(
      config.normalsEnabled &&
        (options?.includeNormals ?? options?.includeRawNormals),
    );
    const pureRaw = processFrameItemsBuffers(decodedFrames, config);

    const outFrames = await Promise.all(
      pureRaw.items.map(async (item) => {
        const imgData = pureRaw.framesById[item.id];
        if (!imgData || !item.normalized) return item;

        let alphaLayer = item.alpha ?? null;
        if (wantAlphaMask) {
          const alphaMaskUrl = imageDataToDataUrl(
            generateAlphaDiagnosticMask(imgData),
          );
          const alphaMaskImage = await loadImageElement(alphaMaskUrl);
          alphaLayer = {
            url: alphaMaskUrl,
            width: imgData.width,
            height: imgData.height,
            image: alphaMaskImage,
            isPixelArt: false,
          };
        } else {
          alphaLayer = null;
        }

        const dx = Math.round(item.offsetX ?? 0);
        const dy = Math.round(item.offsetY ?? 0);
        let processedLayer: SpriteFrameItem['processed'] = null;
        let normalSourceUrl = item.normalized.url;

        if (dx !== 0 || dy !== 0) {
          const shiftedUrl = imageDataToDataUrl(imgData);
          const shiftedImg = await loadImageElement(shiftedUrl);
          processedLayer = {
            url: shiftedUrl,
            width: imgData.width,
            height: imgData.height,
            image: shiftedImg,
            imageData: imgData,
            isPixelArt: false,
          };
          normalSourceUrl = shiftedUrl;
        }

        let normalLayer = item.normal ?? null;
        if (wantNormals) {
          const normalAsset = await getOrComputeNormalAsset(
            item.id,
            normalSourceUrl,
            imgData,
            config,
          );
          normalLayer = {
            url: normalAsset.url,
            width: imgData.width,
            height: imgData.height,
            image: normalAsset.image,
            imageData: normalAsset.imageData,
            isPixelArt: false,
          };
        } else {
          normalLayer = null;
        }

        return {
          ...item,
          processed: processedLayer,
          normal: normalLayer,
          alpha: alphaLayer,
        };
      }),
    );

    return {
      frames: outFrames,
      qa: pureRaw.qa,
    };
  }

  const pureResult = processFrameItemsBuffers(decodedFrames, config);

  const outFrames = await Promise.all(
    pureResult.items.map(async (item) => {
      const finalImg = pureResult.framesById[item.id];
      if (!finalImg) return item;

      const url = imageDataToDataUrl(finalImg);
      const image = await loadImageElement(url);

      // Demand-gated (audit P1-12): no alpha/normal encodes unless the
      // current view/export asked for them. Ensure-on-view helpers fill
      // these later without re-running the pipeline.
      let alphaLayer: SpriteFrameItem['alpha'] = null;
      if (options?.includeAlphaMask ?? options?.includeRawAlphaMask) {
        const alphaMaskUrl = imageDataToDataUrl(
          generateAlphaDiagnosticMask(finalImg),
        );
        alphaLayer = {
          url: alphaMaskUrl,
          width: finalImg.width,
          height: finalImg.height,
          image: await loadImageElement(alphaMaskUrl),
          isPixelArt: true,
        };
      }

      let normalLayer: SpriteFrameItem['normal'] = null;
      if (
        config.normalsEnabled &&
        (options?.includeNormals ?? options?.includeRawNormals)
      ) {
        const normalAsset = await getOrComputeNormalAsset(
          item.id,
          url,
          finalImg,
          config,
        );
        normalLayer = {
          url: normalAsset.url,
          width: finalImg.width,
          height: finalImg.height,
          image: normalAsset.image,
          imageData: normalAsset.imageData,
          isPixelArt: true,
        };
      }

      return {
        ...item,
        processed: {
          url,
          width: finalImg.width,
          height: finalImg.height,
          image,
          imageData: finalImg,
          isPixelArt: true,
        },
        normal: normalLayer,
        alpha: alphaLayer,
        bounds: measureImageDataBounds(finalImg),
      };
    }),
  );

  return {
    frames: outFrames,
    qa: pureResult.qa,
  };
}

/**
 * Legacy SpriteSet wrapper around runPixelPipelineForFrames for compatibility.
 */
export async function runPixelPipeline(
  baseSprites: SpriteSet,
  config: PixelPipelineConfig,
  manualOverrides?: Partial<Record<SpriteFrameKey, ImageData>>,
  options?: RunPixelPipelineOptions,
): Promise<PipelineProcessedResult> {
  const presentKeys = FRAME_ORDER.filter((k) => Boolean(baseSprites[k]?.url));
  if (presentKeys.length === 0) {
    return {
      sprites: {},
      qa: evaluatePipelineQa({}, config.enabled, {
        paletteCap: config.enabled ? resolveConfiguredPaletteCap(config) : null,
      }),
    };
  }

  const baseItems: SpriteFrameItem[] = presentKeys.map((key, index) => {
    const asset = baseSprites[key]!;
    return {
      id: key,
      index,
      key,
      role: frameKeyToRole(key),
      label: key,
      enabled: true,
      raw: asset.rawBase64
        ? {
            base64: asset.rawBase64,
            mimeType: asset.rawMimeType ?? 'image/png',
          }
        : null,
      normalized: {
        url: asset.url,
        width: asset.width,
        height: asset.height,
        image: asset.image ?? null,
        isPixelArt: Boolean(asset.isPixelArt),
      },
      processed: null,
      normal: asset.normalUrl
        ? {
            url: asset.normalUrl,
            width: asset.width,
            height: asset.height,
            image: asset.normalImage ?? null,
            isPixelArt: Boolean(asset.isPixelArt),
          }
        : null,
      alpha: asset.alphaMaskUrl
        ? {
            url: asset.alphaMaskUrl,
            width: asset.width,
            height: asset.height,
            image: asset.alphaMaskImage ?? null,
            isPixelArt: Boolean(asset.isPixelArt),
          }
        : null,
      bounds: asset.bounds,
      manualEdit: manualOverrides?.[key] ?? null,
    };
  });

  const result = await runPixelPipelineForFrames(baseItems, config, options);
  const processedSprites: SpriteSet = {};

  for (const item of result.frames) {
    const key = item.key as SpriteFrameKey;
    const layer = getActiveFrameLayer(item, true);
    if (!layer?.url) continue;
    const nextAsset: SpriteFrameAsset = {
      key,
      url: layer.url,
      rawBase64: item.raw?.base64,
      rawMimeType: item.raw?.mimeType,
      width: layer.width,
      height: layer.height,
      bounds: item.bounds,
      image: layer.image ?? null,
      normalUrl: item.normal?.url,
      normalImage: item.normal?.image ?? null,
      alphaMaskUrl: item.alpha?.url,
      alphaMaskImage: item.alpha?.image ?? null,
      isPixelArt: Boolean(layer.isPixelArt),
    };
    processedSprites[key] = nextAsset;
  }

  return {
    sprites: processedSprites,
    qa: result.qa,
  };
}
