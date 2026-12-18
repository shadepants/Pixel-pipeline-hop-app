import * as gifencModule from 'gifenc';
import type { GifPalette, GifRgb } from 'gifenc';
import type { SpriteFrameItem } from '../types.ts';

type GifencExports = {
  GIFEncoder: typeof gifencModule.GIFEncoder;
  nearestColorIndex: typeof gifencModule.nearestColorIndex;
  quantize: typeof gifencModule.quantize;
};

const gifencInterop = gifencModule as unknown as GifencExports & {
  default?: Partial<GifencExports>;
};
const GIFEncoder =
  gifencInterop.GIFEncoder ?? gifencInterop.default!.GIFEncoder!;
const nearestColorIndex =
  gifencInterop.nearestColorIndex ?? gifencInterop.default!.nearestColorIndex!;
const quantize = gifencInterop.quantize ?? gifencInterop.default!.quantize!;
import {
  type ExportScale,
  scaleRgbaBufferNearest,
  slugifyAssetName,
} from './engineExporters.ts';
import {
  clampFps,
  DEFAULT_FPS,
  fpsToDurationMs,
  getActiveFrameLayer,
  resolveGifFrameOrder,
} from './frameStore.ts';
import { applyBinaryAlphaPass, createPixelBuffer } from './pixelPipeline.ts';
import { loadImageElement } from './spritePacker.ts';

export const MAX_GIF_OPAQUE_COLORS = 255;
export const MIN_GIF_DELAY_MS = 20;

export interface GifEncodeResult {
  bytes: Uint8Array;
  width: number;
  height: number;
  frameCount: number;
  delayMs: number;
  transparentIndex: number;
  paletteSize: number;
}

function scaleImageDataNearest(src: ImageData, scale: ExportScale): ImageData {
  if (scale === 1) return src;
  const outW = src.width * scale;
  const outH = src.height * scale;
  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    const sy = Math.floor(y / scale);
    for (let x = 0; x < outW; x += 1) {
      const sx = Math.floor(x / scale);
      const srcOff = (sy * src.width + sx) * 4;
      const dstOff = (y * outW + x) * 4;
      out[dstOff] = src.data[srcOff];
      out[dstOff + 1] = src.data[srcOff + 1];
      out[dstOff + 2] = src.data[srcOff + 2];
      out[dstOff + 3] = src.data[srcOff + 3];
    }
  }
  return createPixelBuffer(out, outW, outH);
}

/**
 * Encodes an ordered list of RGBA frames into a transparent animated GIF89a using `gifenc`.
 * - Applies the shared pipeline binary-alpha pass (`applyBinaryAlphaPass`) before encoding
 *   so every pixel is strictly opaque or transparent (zero halo fringe).
 * - Reserves 1 of 256 palette entries for `transparentIndex` (max 255 opaque colors).
 * - Preserves exact palette without quantization loss when <= 255 opaque colors exist.
 * - Writes Netscape 2.0 infinite-loop extension (`repeat: 0`), `dispose: 2` (restore to
 *   background, zero frame ghosting), and per-frame delay derived from shared FPS.
 */
export function encodeFramesToTransparentGif(
  frames: readonly ImageData[],
  options?: {
    fps?: number;
    alphaThreshold?: number;
    scale?: ExportScale;
  },
): GifEncodeResult {
  if (frames.length === 0) {
    throw new Error('Cannot encode GIF: at least one enabled frame is required.');
  }

  const fps = clampFps(options?.fps ?? DEFAULT_FPS);
  const delayMs = Math.max(MIN_GIF_DELAY_MS, fpsToDurationMs(fps));
  const alphaThreshold = options?.alphaThreshold ?? 128;
  const scale = options?.scale ?? 1;

  // Step 1: Integer nearest-neighbor scale (if requested) + shared binary alpha pass
  const binaryFrames = frames.map((frame) => {
    const scaled = scaleImageDataNearest(frame, scale);
    return applyBinaryAlphaPass(scaled, alphaThreshold);
  });

  const width = binaryFrames[0].width;
  const height = binaryFrames[0].height;
  for (const bf of binaryFrames) {
    if (bf.width !== width || bf.height !== height) {
      throw new Error(
        `All GIF frames must share identical dimensions (expected ${width}×${height}, got ${bf.width}×${bf.height}).`,
      );
    }
  }

  // Step 2: Gather unique opaque colors across all frames (reserve 1 slot for transparentIndex)
  const exactColorMap = new Map<number, number>();
  const exactOpaquePalette: GifRgb[] = [];
  let opaquePixelCount = 0;

  for (const bf of binaryFrames) {
    const data = bf.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      opaquePixelCount += 1;
      if (exactOpaquePalette.length <= MAX_GIF_OPAQUE_COLORS) {
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        if (!exactColorMap.has(key)) {
          exactColorMap.set(key, exactOpaquePalette.length);
          exactOpaquePalette.push([data[i], data[i + 1], data[i + 2]]);
        }
      }
    }
  }

  let opaquePalette: GifPalette;
  let useExactLookup = false;

  if (opaquePixelCount === 0) {
    opaquePalette = [[0, 0, 0]];
    useExactLookup = true;
  } else if (exactOpaquePalette.length <= MAX_GIF_OPAQUE_COLORS) {
    opaquePalette = exactOpaquePalette;
    useExactLookup = true;
  } else {
    // High-entropy raw sprite (>255 opaque colors): quantize strictly to max 255 opaque colors
    const opaqueRgba = new Uint8Array(opaquePixelCount * 4);
    let cursor = 0;
    for (const bf of binaryFrames) {
      const data = bf.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        opaqueRgba[cursor] = data[i];
        opaqueRgba[cursor + 1] = data[i + 1];
        opaqueRgba[cursor + 2] = data[i + 2];
        opaqueRgba[cursor + 3] = 255;
        cursor += 4;
      }
    }
    const quantized = quantize(opaqueRgba, MAX_GIF_OPAQUE_COLORS, {
      format: 'rgb565',
    });
    opaquePalette =
      quantized.length > MAX_GIF_OPAQUE_COLORS
        ? quantized.slice(0, MAX_GIF_OPAQUE_COLORS)
        : quantized.length > 0
          ? quantized
          : [[0, 0, 0]];
  }

  // Reserve the final slot strictly for 1-bit transparency (never collides with opaque indices)
  const transparentIndex = opaquePalette.length;
  const globalPalette: GifPalette = [...opaquePalette, [0, 0, 0]];

  // Step 3: Index every frame and write GIF89a with infinite loop + disposal: 2
  const encoder = GIFEncoder();
  const rgbCache = new Map<number, number>();

  for (let frameIdx = 0; frameIdx < binaryFrames.length; frameIdx += 1) {
    const data = binaryFrames[frameIdx].data;
    const pixelCount = width * height;
    const indexed = new Uint8Array(pixelCount);

    for (let p = 0; p < pixelCount; p += 1) {
      const off = p * 4;
      if (data[off + 3] === 0) {
        indexed[p] = transparentIndex;
      } else {
        const r = data[off];
        const g = data[off + 1];
        const b = data[off + 2];
        const key = (r << 16) | (g << 8) | b;
        if (useExactLookup) {
          indexed[p] = exactColorMap.get(key) ?? 0;
        } else {
          let cached = rgbCache.get(key);
          if (cached === undefined) {
            cached = nearestColorIndex(opaquePalette, [r, g, b]);
            rgbCache.set(key, cached);
          }
          indexed[p] = cached;
        }
      }
    }

    encoder.writeFrame(indexed, width, height, {
      ...(frameIdx === 0 ? { palette: globalPalette, repeat: 0 } : {}),
      delay: delayMs,
      dispose: 2,
      transparent: true,
      transparentIndex,
    });
  }

  encoder.finish();
  const bytes = encoder.bytes();

  return {
    bytes,
    width,
    height,
    frameCount: binaryFrames.length,
    delayMs,
    transparentIndex,
    paletteSize: globalPalette.length,
  };
}

/**
 * Browser helper: renders enabled frames at the configured scale, encodes a transparent
 * GIF89a animation honoring shared FPS and binary alpha threshold, and downloads it.
 */
export async function downloadAnimatedGif(
  frames: readonly SpriteFrameItem[],
  characterName: string,
  options: {
    baseFrameSize: number;
    scale: ExportScale;
    fps: number;
    alphaThreshold?: number;
    crispPixels: boolean;
  },
): Promise<GifEncodeResult> {
  // Walk-cycle order with duplicated idle (audit P1-10), not store order.
  const enabled = resolveGifFrameOrder(frames);
  if (enabled.length === 0) {
    throw new Error('No enabled frames available to export GIF.');
  }

  const cellSize = options.baseFrameSize * options.scale;
  const buffers: ImageData[] = [];

  for (const frame of enabled) {
    const layer = getActiveFrameLayer(frame, true);
    // Pure buffer path when crisp/exact (audit P1-7).
    if (
      layer?.imageData &&
      (options.crispPixels ||
        (layer.imageData.width === cellSize && layer.imageData.height === cellSize))
    ) {
      const scaled = scaleRgbaBufferNearest(layer.imageData, cellSize);
      buffers.push(
        createPixelBuffer(scaled.data, scaled.width, scaled.height),
      );
      continue;
    }
    let img: HTMLImageElement | null = null;
    if (layer?.image) {
      img = layer.image;
    } else if (layer?.url) {
      img = await loadImageElement(layer.url);
    }

    const canvas = document.createElement('canvas');
    canvas.width = cellSize;
    canvas.height = cellSize;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true, alpha: true });
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.clearRect(0, 0, cellSize, cellSize);
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = !options.crispPixels;
    if (!options.crispPixels) {
      ctx.imageSmoothingQuality = 'high';
    }
    if (img) {
      ctx.drawImage(img, 0, 0, cellSize, cellSize);
    }
    buffers.push(ctx.getImageData(0, 0, cellSize, cellSize));
  }

  const encoded = encodeFramesToTransparentGif(buffers, {
    fps: options.fps,
    alphaThreshold: options.alphaThreshold,
    scale: 1,
  });

  const slug = slugifyAssetName(characterName);
  const scaleTag = options.scale > 1 ? `-${options.scale}x` : '';
  const safeCopy = new Uint8Array(encoded.bytes.byteLength);
  safeCopy.set(encoded.bytes);
  const blob = new Blob([safeCopy], { type: 'image/gif' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}${scaleTag}.gif`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return encoded;
}
