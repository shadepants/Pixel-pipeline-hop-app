import type { GameView, SpriteFrameItem } from '../types.ts';
import { FRAME_SIZE, packAtlasMetadata } from './atlas.ts';
import {
  type ExportScale,
  renderSheetCanvas,
  scaleRgbaBufferNearest,
  slugifyAssetName,
} from './engineExporters.ts';
import {
  getActiveFrameLayer,
  resolveExportPlan,
  type ExportFrameDescriptor,
} from './frameStore.ts';
import { serializeHexPalette } from './oklab.ts';
import { loadImageElement } from './spritePacker.ts';

export interface ZipFileEntry {
  name: string;
  data: Uint8Array;
}

let crc32Table: Uint32Array | null = null;

function getCrc32Table(): Uint32Array {
  if (crc32Table) return crc32Table;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  crc32Table = table;
  return table;
}

/**
 * Standard IEEE 802.3 CRC-32 checksum used by ZIP local & central directory headers.
 */
export function crc32(bytes: Uint8Array): number {
  const table = getCrc32Table();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Zero-dependency store-only (compression method 0) ZIP archive writer.
 * Emits standard Local File Headers (0x04034b50), Central Directory File Headers
 * (0x02014b50), and End of Central Directory Record (0x06054b50) with exact CRC-32.
 */
export function buildStoreZip(
  entries: readonly ZipFileEntry[],
  timestamp: Date = new Date(Date.UTC(2026, 0, 1, 0, 0, 0)),
): Uint8Array {
  const utf8 = new TextEncoder();
  const { dosTime, dosDate } = encodeDosDateTime(timestamp);

  const prepared = entries.map((entry) => {
    const cleanName = entry.name.replace(/^\/+/, '');
    const nameBytes = utf8.encode(cleanName);
    const data = entry.data;
    const crc = crc32(data);
    return { nameBytes, data, crc };
  });

  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.data.length;
    centralTotal += 46 + item.nameBytes.length;
  }
  const eocdSize = 22;
  const totalSize = localTotal + centralTotal + eocdSize;

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  const localOffsets: number[] = [];

  let offset = 0;
  for (const item of prepared) {
    localOffsets.push(offset);
    // Local file header signature
    view.setUint32(offset, 0x04034b50, true);
    // Version needed to extract (2.0)
    view.setUint16(offset + 4, 20, true);
    // General purpose bit flag (bit 11 = UTF-8 filename)
    view.setUint16(offset + 6, 0x0800, true);
    // Compression method (0 = store / no compression)
    view.setUint16(offset + 8, 0, true);
    // Last mod file time & date
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    // CRC-32
    view.setUint32(offset + 14, item.crc, true);
    // Compressed size == Uncompressed size (store-only)
    view.setUint32(offset + 18, item.data.length, true);
    view.setUint32(offset + 22, item.data.length, true);
    // File name length & extra field length
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);

    out.set(item.nameBytes, offset + 30);
    out.set(item.data, offset + 30 + item.nameBytes.length);
    offset += 30 + item.nameBytes.length + item.data.length;
  }

  const centralDirOffset = offset;
  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i];
    // Central directory file header signature
    view.setUint32(offset, 0x02014b50, true);
    // Version made by / version needed to extract
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    // General purpose bit flag (UTF-8)
    view.setUint16(offset + 8, 0x0800, true);
    // Compression method (0 = store)
    view.setUint16(offset + 10, 0, true);
    // Last mod time & date
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    // CRC-32
    view.setUint32(offset + 16, item.crc, true);
    // Compressed & uncompressed size
    view.setUint32(offset + 20, item.data.length, true);
    view.setUint32(offset + 24, item.data.length, true);
    // File name length, extra length, comment length
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    // Disk number start, internal attrs, external attrs
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    // Relative offset of local header
    view.setUint32(offset + 42, localOffsets[i], true);

    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  const centralDirSize = offset - centralDirOffset;

  // End of central directory record
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralDirSize, true);
  view.setUint32(offset + 16, centralDirOffset, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

/**
 * Formats deterministic zero-padded individual frame PNG filenames (`00_idle.png`, `01_walk1.png`, ...).
 */
export function formatZipFrameFilename(
  exportIndex: number,
  exportKey: string,
): string {
  const idx = String(exportIndex).padStart(2, '0');
  const safeKey = exportKey
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${idx}_${safeKey || 'frame'}.png`;
}

/**
 * Pure helper assembling deterministic ZIP bundle entries (enabled individual frames,
 * packed sheet PNG, Atlas JSON, and `palette.hex`).
 */
export function buildSpriteBundleZipEntries(options: {
  character: string;
  scale: ExportScale;
  enabledFramePngs: ReadonlyArray<{
    descriptor: ExportFrameDescriptor;
    pngBytes: Uint8Array;
  }>;
  sheetPngBytes: Uint8Array;
  atlasJson: unknown;
  paletteColors: readonly string[];
}): ZipFileEntry[] {
  const utf8 = new TextEncoder();
  const slug = slugifyAssetName(options.character);
  const scaleTag = options.scale > 1 ? `-${options.scale}x` : '';
  const sheetFilename = `${slug}-sheet${scaleTag}.png`;
  const atlasFilename = `${slug}-atlas.json`;

  const entries: ZipFileEntry[] = [];
  for (const frame of options.enabledFramePngs) {
    entries.push({
      name: formatZipFrameFilename(
        frame.descriptor.exportIndex,
        frame.descriptor.exportKey,
      ),
      data: frame.pngBytes,
    });
  }

  entries.push({
    name: sheetFilename,
    data: options.sheetPngBytes,
  });
  entries.push({
    name: atlasFilename,
    data: utf8.encode(`${JSON.stringify(options.atlasJson, null, 2)}\n`),
  });
  entries.push({
    name: 'palette.hex',
    data: utf8.encode(serializeHexPalette(options.paletteColors)),
  });

  return entries;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (!b) {
        reject(new Error('Could not encode PNG canvas for ZIP bundle.'));
        return;
      }
      resolve(b);
    }, 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Browser helper: packs enabled individual frame PNGs, packed PNG sheet, Atlas JSON,
 * and `palette.hex` into a zero-dependency store-only ZIP bundle and downloads it.
 */
export async function downloadSpriteZipBundle(options: {
  frames: readonly SpriteFrameItem[];
  character: string;
  view: GameView;
  actionLabel?: string;
  baseFrameSize: number;
  scale: ExportScale;
  fps: number;
  crispPixels: boolean;
  pivotNormalize: boolean;
  paletteColors: readonly string[];
}): Promise<void> {
  const plan = resolveExportPlan(options.frames, options.actionLabel);
  if (plan.enabledFrames.length === 0) {
    throw new Error('No enabled frames available to export ZIP bundle.');
  }

  const slug = slugifyAssetName(options.character);
  const scaleTag = options.scale > 1 ? `-${options.scale}x` : '';
  const cellSize = (options.baseFrameSize || FRAME_SIZE) * options.scale;
  const sheetFilename = `${slug}-sheet${scaleTag}.png`;

  // 1. Render individual enabled frame PNGs
  const enabledFramePngs: Array<{
    descriptor: ExportFrameDescriptor;
    pngBytes: Uint8Array;
  }> = [];

  for (const desc of plan.enabledFrames) {
    const layer = getActiveFrameLayer(desc.item, true);
    // Pure buffer path when crisp/exact (audit P1-7).
    if (
      layer?.imageData &&
      (options.crispPixels ||
        (layer.imageData.width === cellSize && layer.imageData.height === cellSize))
    ) {
      const scaled = scaleRgbaBufferNearest(layer.imageData, cellSize);
      const canvas = document.createElement('canvas');
      canvas.width = cellSize;
      canvas.height = cellSize;
      const ctx = canvas.getContext('2d', {
        alpha: true,
        colorSpace: 'srgb',
        willReadFrequently: true,
      });
      if (!ctx) throw new Error('Canvas 2D context unavailable.');
      ctx.putImageData(
        new ImageData(scaled.data, scaled.width, scaled.height),
        0,
        0,
      );
      const pngBytes = await canvasToPngBytes(canvas);
      enabledFramePngs.push({ descriptor: desc, pngBytes });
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
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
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
    const pngBytes = await canvasToPngBytes(canvas);
    enabledFramePngs.push({ descriptor: desc, pngBytes });
  }

  // 2. Render packed sheet PNG across enabled frames
  const sheetCanvas = await renderSheetCanvas(options.frames, {
    baseFrameSize: options.baseFrameSize,
    scale: options.scale,
    kind: 'albedo',
    crispPixels: options.crispPixels,
  });
  const sheetPngBytes = await canvasToPngBytes(sheetCanvas);

  // 3. Build Atlas JSON matching exact enabled frames, scale, FPS, and pivot normalization
  const atlasJson = packAtlasMetadata({
    character: options.character,
    view: options.view,
    actionLabel: options.actionLabel,
    frameSize: cellSize,
    imageName: sheetFilename,
    frames: options.frames,
    fps: options.fps,
    pivotNormalize: options.pivotNormalize,
  });

  // 4. Assemble store-only ZIP archive & trigger download
  const entries = buildSpriteBundleZipEntries({
    character: options.character,
    scale: options.scale,
    enabledFramePngs,
    sheetPngBytes,
    atlasJson,
    paletteColors: options.paletteColors,
  });
  const zipBytes = buildStoreZip(entries);
  const safeCopy = new Uint8Array(zipBytes.byteLength);
  safeCopy.set(zipBytes);
  const blob = new Blob([safeCopy], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}-bundle${scaleTag}.zip`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
