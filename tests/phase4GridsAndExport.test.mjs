import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  AVAILABLE_GRID_SIZES,
  GRID_SPECS,
  POSE_MANIFEST_3X3,
  POSE_MANIFEST_4X4,
  analyzeGridAdherence,
  computeIntegerGridBoundaries,
  getPoseManifest,
  shouldWarnGridBleed,
  sliceSheetGridBuffers,
} from '../src/lib/sheet2x2.ts';
import {
  buildCellRegenPromptForGrid,
  buildGridFramePrompt,
  buildSheetGridPrompt,
  findForbiddenBackdropTerms,
} from '../src/lib/prompts.ts';
import {
  createFrameItemsFromBuffers,
  fpsToDurationMs,
  toggleFrameEnabled,
} from '../src/lib/frameStore.ts';
import {
  buildAsepriteJson,
  buildGodotSpriteFramesTres,
} from '../src/lib/engineExporters.ts';
import { packAtlasMetadata } from '../src/lib/atlas.ts';
import { createPixelBuffer } from '../src/lib/pixelPipeline.ts';
import { encodeFramesToTransparentGif } from '../src/lib/gifExporter.ts';
import {
  buildSpriteBundleZipEntries,
  buildStoreZip,
  crc32,
  formatZipFrameFilename,
} from '../src/lib/zipExporter.ts';
import { createApiApp } from '../server/app.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// Valid 1x1 transparent PNG base64 for server allowlist tests
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function makeBuffer(w, h) {
  return createPixelBuffer(new Uint8ClampedArray(w * h * 4), w, h);
}

function setPx(buf, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= buf.width || y >= buf.height) return;
  const off = (y * buf.width + x) * 4;
  buf.data[off] = r;
  buf.data[off + 1] = g;
  buf.data[off + 2] = b;
  buf.data[off + 3] = a;
}

function fillRect(buf, x0, y0, w, h, r, g, b, a = 255) {
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      setPx(buf, x, y, r, g, b, a);
    }
  }
}

function getPx(buf, x, y) {
  const off = (y * buf.width + x) * 4;
  return [
    buf.data[off],
    buf.data[off + 1],
    buf.data[off + 2],
    buf.data[off + 3],
  ];
}

/**
 * Pure zero-dependency GIF89a binary parser for verifying header, Netscape 2.0 loop,
 * GCE disposal/transparency/delay, frame count, and Global Color Table size.
 */
function parseGif89aBinary(bytes) {
  const ascii = (start, len) =>
    String.fromCharCode(...bytes.slice(start, start + len));
  const u16 = (off) => bytes[off] | (bytes[off + 1] << 8);

  const header = ascii(0, 6);
  const width = u16(6);
  const height = u16(8);
  const packedLsd = bytes[10];
  const hasGct = (packedLsd & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packedLsd & 0x07) + 1) : 0;

  let pos = 13;
  if (hasGct) {
    pos += gctSize * 3;
  }

  let netscapeLoopCount = null;
  const gces = [];
  const frames = [];
  let pendingGce = null;
  let reachedTrailer = false;

  const skipSubBlocks = () => {
    while (pos < bytes.length) {
      const len = bytes[pos];
      pos += 1;
      if (len === 0) break;
      pos += len;
    }
  };

  while (pos < bytes.length) {
    const intro = bytes[pos];
    pos += 1;

    if (intro === 0x3b) {
      reachedTrailer = true;
      break;
    }

    if (intro === 0x21) {
      const label = bytes[pos];
      pos += 1;
      if (label === 0xf9) {
        // Graphic Control Extension
        const blockSize = bytes[pos];
        assert.equal(blockSize, 4, 'GCE block size must be 4');
        const packed = bytes[pos + 1];
        const delayCs = u16(pos + 2);
        const transparentIndex = bytes[pos + 4];
        const terminator = bytes[pos + 5];
        assert.equal(terminator, 0, 'GCE must end with 0x00 terminator');
        pendingGce = {
          disposal: (packed >> 2) & 0x07,
          transparentFlag: packed & 0x01,
          delayCs,
          transparentIndex,
        };
        gces.push(pendingGce);
        pos += 6;
      } else if (label === 0xff) {
        // Application Extension
        const blockSize = bytes[pos];
        const appId = ascii(pos + 1, blockSize);
        pos += 1 + blockSize;
        const subBlocks = [];
        while (pos < bytes.length) {
          const len = bytes[pos];
          pos += 1;
          if (len === 0) break;
          subBlocks.push(bytes.slice(pos, pos + len));
          pos += len;
        }
        if (appId === 'NETSCAPE2.0' && subBlocks.length > 0 && subBlocks[0].length >= 3) {
          netscapeLoopCount = subBlocks[0][1] | (subBlocks[0][2] << 8);
        }
      } else {
        skipSubBlocks();
      }
    } else if (intro === 0x2c) {
      // Image Descriptor
      const left = u16(pos);
      const top = u16(pos + 2);
      const frameW = u16(pos + 4);
      const frameH = u16(pos + 6);
      const packedImg = bytes[pos + 8];
      pos += 9;
      if ((packedImg & 0x80) !== 0) {
        const lctSize = 1 << ((packedImg & 0x07) + 1);
        pos += lctSize * 3;
      }
      // LZW minimum code size + sub-blocks
      pos += 1;
      skipSubBlocks();
      frames.push({
        left,
        top,
        width: frameW,
        height: frameH,
        gce: pendingGce,
      });
      pendingGce = null;
    } else {
      throw new Error(`Unexpected GIF block byte 0x${intro.toString(16)} at offset ${pos - 1}`);
    }
  }

  return {
    header,
    width,
    height,
    hasGct,
    gctSize,
    netscapeLoopCount,
    gces,
    frames,
    reachedTrailer,
  };
}

/**
 * Pure zero-dependency ZIP parser verifying Local File Headers, Central Directory,
 * EOCD, store-only compression method 0, and IEEE 802.3 CRC-32 checksums.
 */
function parseStoreZipBinary(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();

  // Locate EOCD at end (no ZIP comment)
  const eocdOffset = bytes.length - 22;
  assert.equal(
    view.getUint32(eocdOffset, true),
    0x06054b50,
    'EOCD signature 0x06054b50 must be present',
  );
  const totalEntriesDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  assert.equal(totalEntriesDisk, totalEntries);
  assert.equal(centralDirOffset + centralDirSize, eocdOffset);

  const entries = [];
  let cdPos = centralDirOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(
      view.getUint32(cdPos, true),
      0x02014b50,
      `CDFH ${i} signature must be 0x02014b50`,
    );
    const cdMethod = view.getUint16(cdPos + 10, true);
    const cdCrc = view.getUint32(cdPos + 16, true);
    const cdCompSize = view.getUint32(cdPos + 20, true);
    const cdUncompSize = view.getUint32(cdPos + 24, true);
    const cdNameLen = view.getUint16(cdPos + 28, true);
    const cdExtraLen = view.getUint16(cdPos + 30, true);
    const cdCommentLen = view.getUint16(cdPos + 32, true);
    const localHeaderOffset = view.getUint32(cdPos + 42, true);
    const cdName = decoder.decode(
      bytes.slice(cdPos + 46, cdPos + 46 + cdNameLen),
    );
    cdPos += 46 + cdNameLen + cdExtraLen + cdCommentLen;

    // Verify matching Local File Header
    assert.equal(
      view.getUint32(localHeaderOffset, true),
      0x04034b50,
      `LFH ${i} signature must be 0x04034b50`,
    );
    const lfhMethod = view.getUint16(localHeaderOffset + 8, true);
    const lfhCrc = view.getUint32(localHeaderOffset + 14, true);
    const lfhCompSize = view.getUint32(localHeaderOffset + 18, true);
    const lfhUncompSize = view.getUint32(localHeaderOffset + 22, true);
    const lfhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const lfhName = decoder.decode(
      bytes.slice(localHeaderOffset + 30, localHeaderOffset + 30 + lfhNameLen),
    );

    const payloadStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const payload = bytes.slice(payloadStart, payloadStart + lfhCompSize);
    const computedCrc = crc32(payload);

    assert.equal(lfhName, cdName);
    assert.equal(lfhMethod, 0, `${cdName}: LFH compression method must be 0 (store)`);
    assert.equal(cdMethod, 0, `${cdName}: CDFH compression method must be 0 (store)`);
    assert.equal(lfhCompSize, lfhUncompSize);
    assert.equal(cdCompSize, cdUncompSize);
    assert.equal(lfhCompSize, cdCompSize);
    assert.equal(lfhCrc, computedCrc, `${cdName}: LFH CRC-32 mismatch`);
    assert.equal(cdCrc, computedCrc, `${cdName}: CDFH CRC-32 mismatch`);

    entries.push({
      name: cdName,
      data: payload,
      crc: computedCrc,
      method: cdMethod,
    });
  }

  assert.equal(cdPos, eocdOffset, 'Central Directory must end cleanly at EOCD');
  return entries;
}

function buildManifestFrameStore(gridSize, frameSize = 32) {
  const manifest = getPoseManifest(gridSize);
  return createFrameItemsFromBuffers(
    manifest.map((cell) => {
      const buf = makeBuffer(frameSize, frameSize);
      fillRect(buf, 8, 6, 16, 20, 40 + cell.cellIndex * 10, 120, 200, 255);
      return {
        id: cell.key,
        key: cell.key,
        role: cell.role,
        label: cell.defaultLabel,
        gridSize,
        grounded: cell.grounded,
        imageData: buf,
      };
    }),
    'Jump',
  );
}

async function startEphemeralServer(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to resolve ephemeral port'));
        return;
      }
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
    server.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// 1. Transparent GIF89a binary verification (16-color 1x AND >256-color raw)
// ---------------------------------------------------------------------------
test('Phase 4 GIF89a export: 16-color sprite + disabled-frame exclusion + exact binary headers', () => {
  const frames = [];
  const palette = [
    [255, 64, 64],
    [64, 200, 96],
    [64, 128, 255],
    [245, 208, 66],
    [180, 90, 220],
    [40, 210, 210],
    [250, 130, 50],
    [230, 230, 230],
    [45, 45, 55],
    [140, 80, 50],
    [255, 160, 190],
    [120, 240, 120],
    [90, 90, 170],
    [210, 180, 140],
    [80, 150, 130],
    [25, 25, 35],
  ];

  for (let f = 0; f < 4; f += 1) {
    const buf = makeBuffer(32, 32);
    // Include semi-transparent halo fringe (alpha=60 -> must be zeroed by binary alpha pass)
    fillRect(buf, 4, 4, 24, 24, 255, 255, 255, 60);
    // Draw 16 opaque colors
    for (let c = 0; c < palette.length; c += 1) {
      const [r, g, b] = palette[c];
      fillRect(buf, 8 + (c % 4) * 4, 8 + Math.floor(c / 4) * 4, 4, 4, r, g, b, 255);
    }
    frames.push(buf);
  }

  // Test excluding 1 disabled frame (only 3 enabled frames passed)
  const fps = 12;
  const result = encodeFramesToTransparentGif(frames.slice(0, 3), { fps });

  assert.equal(result.width, 32);
  assert.equal(result.height, 32);
  assert.equal(result.frameCount, 3);
  assert.equal(result.delayMs, Math.max(20, fpsToDurationMs(fps)));
  assert.equal(result.paletteSize, 17, '16 opaque colors + 1 reserved transparentIndex');
  assert.equal(result.transparentIndex, 16);

  const parsed = parseGif89aBinary(result.bytes);
  assert.equal(parsed.header, 'GIF89a');
  assert.equal(parsed.width, 32);
  assert.equal(parsed.height, 32);
  assert.equal(parsed.netscapeLoopCount, 0, 'Netscape 2.0 extension must loop infinitely (0)');
  assert.equal(parsed.frames.length, 3, 'Disabled frame must be excluded from GIF');
  assert.equal(parsed.reachedTrailer, true, 'GIF must terminate cleanly with 0x3B');
  assert.ok(parsed.gctSize <= 256, `GCT size (${parsed.gctSize}) must be <= 256`);

  const expectedDelayCs = Math.round(result.delayMs / 10);
  for (const frame of parsed.frames) {
    assert.ok(frame.gce, 'Every GIF frame must carry a Graphic Control Extension');
    assert.equal(frame.gce.disposal, 2, 'Disposal must be 2 (restore to background, zero ghosting)');
    assert.equal(frame.gce.transparentFlag, 1, 'Transparency flag must be enabled');
    assert.equal(frame.gce.transparentIndex, result.transparentIndex);
    assert.equal(frame.gce.delayCs, expectedDelayCs);
    assert.ok(frame.gce.delayCs >= 2, 'Frame delay must be >= 20ms (2 centiseconds)');
  }
});

test('Phase 4 GIF89a export: high-entropy >256-color raw sprite quantizes cleanly to <=255 opaque + 1 transparent slot', () => {
  const highEntropyFrames = [];
  for (let f = 0; f < 2; f += 1) {
    const buf = makeBuffer(32, 32);
    // Transparent border (4px), opaque interior with >500 unique RGB colors
    for (let y = 4; y < 28; y += 1) {
      for (let x = 4; x < 28; x += 1) {
        const r = (x * 11 + f * 37) % 256;
        const g = (y * 13 + x * 3) % 256;
        const b = ((x + y) * 9 + f * 53) % 256;
        setPx(buf, x, y, r, g, b, 255);
      }
    }
    highEntropyFrames.push(buf);
  }

  const fps = 24;
  const result = encodeFramesToTransparentGif(highEntropyFrames, { fps });
  assert.ok(
    result.paletteSize <= 256,
    `Total palette (${result.paletteSize}) must stay <= 256 entries`,
  );
  assert.ok(
    result.transparentIndex <= 255 && result.transparentIndex === result.paletteSize - 1,
    'Reserved transparentIndex must occupy final slot <= 255',
  );

  const parsed = parseGif89aBinary(result.bytes);
  assert.equal(parsed.header, 'GIF89a');
  assert.equal(parsed.netscapeLoopCount, 0);
  assert.equal(parsed.frames.length, 2);
  assert.equal(parsed.reachedTrailer, true);
  assert.ok(parsed.gctSize <= 256);
  for (const frame of parsed.frames) {
    assert.equal(frame.gce.disposal, 2);
    assert.equal(frame.gce.transparentFlag, 1);
    assert.equal(frame.gce.transparentIndex, result.transparentIndex);
    assert.equal(frame.gce.delayCs, Math.round(Math.max(20, fpsToDurationMs(fps)) / 10));
    assert.ok(frame.gce.delayCs >= 2);
  }
});

// ---------------------------------------------------------------------------
// 2. Zero-dependency store-only ZIP binary + CRC-32 verification
// ---------------------------------------------------------------------------
test('Phase 4 ZIP export: store-only headers, exact IEEE 802.3 CRC-32, deterministic names, disabled frames excluded', () => {
  // Known IEEE 802.3 CRC-32 test vector: "123456789" === 0xCBF43926
  const checkVector = new TextEncoder().encode('123456789');
  assert.equal(crc32(checkVector), 0xcbf43926);

  const store = buildManifestFrameStore(3, 32);
  // Disable frame index 3 (`walk3`) and verify exclusion
  const disabledStore = toggleFrameEnabled(store, 'walk3');
  const enabled = disabledStore.filter((f) => f.enabled);
  assert.equal(enabled.length, 8);

  const fakePng = Buffer.from(TINY_PNG_BASE64, 'base64');
  const enabledFramePngs = enabled.map((item, idx) => ({
    descriptor: {
      item,
      exportIndex: idx,
      exportKey: String(item.key),
      exportLabel: item.label,
    },
    pngBytes: new Uint8Array(fakePng),
  }));

  const atlas = packAtlasMetadata({
    character: 'Teacup Crab',
    view: 'platformer',
    actionLabel: 'Jump',
    frameSize: 128,
    imageName: 'teacup-crab-sheet-4x.png',
    frames: disabledStore,
    fps: 10,
  });

  const entries = buildSpriteBundleZipEntries({
    character: 'Teacup Crab',
    scale: 4,
    enabledFramePngs,
    sheetPngBytes: new Uint8Array(fakePng),
    atlasJson: atlas,
    paletteColors: ['#ff4040', '#203040', '#f5d042'],
  });

  const zipBytes = buildStoreZip(entries);
  const parsedEntries = parseStoreZipBinary(zipBytes);
  const names = parsedEntries.map((e) => e.name);

  assert.equal(parsedEntries.length, 8 + 3, '8 enabled frame PNGs + sheet PNG + atlas JSON + palette.hex');
  assert.equal(names[0], '00_idle.png');
  assert.equal(names[1], '01_walk1.png');
  assert.equal(names[2], '02_walk2.png');
  assert.equal(names[3], '03_walk4.png', 'Disabled walk3 must be excluded and indices compacted');
  assert.equal(names[7], '07_action.png');
  assert.ok(!names.some((n) => n.includes('walk3')), 'Disabled frame must not appear in ZIP');
  assert.ok(names.includes('teacup-crab-sheet-4x.png'));
  assert.ok(names.includes('teacup-crab-atlas.json'));
  assert.ok(names.includes('palette.hex'));

  // Verify atlas JSON payload inside ZIP parses cleanly and omits disabled walk3
  const atlasEntry = parsedEntries.find((e) => e.name === 'teacup-crab-atlas.json');
  const parsedAtlas = JSON.parse(new TextDecoder().decode(atlasEntry.data));
  assert.equal(Object.keys(parsedAtlas.frames).length, 8);
  assert.equal(parsedAtlas.meta.frameRate, 10);

  // Verify palette.hex content
  const paletteEntry = parsedEntries.find((e) => e.name === 'palette.hex');
  const paletteText = new TextDecoder().decode(paletteEntry.data).trim();
  assert.equal(paletteText, 'ff4040\n203040\nf5d042');

  assert.equal(formatZipFrameFilename(0, 'idle'), '00_idle.png');
  assert.equal(formatZipFrameFilename(15, 'victory'), '15_victory.png');
});

// ---------------------------------------------------------------------------
// 3. Integer-safe slicing across non-divisible dimensions (2x2, 3x3, 4x4)
// ---------------------------------------------------------------------------
test('Phase 4 integer-safe slicer: zero drift and zero clipped edge pixels on 1024x1024, 1023x1025, 1000x1000', () => {
  const testDims = [
    [1024, 1024],
    [1023, 1025],
    [1000, 1000],
  ];

  for (const gridSize of AVAILABLE_GRID_SIZES) {
    for (const [w, h] of testDims) {
      const colBounds = computeIntegerGridBoundaries(w, gridSize);
      const rowBounds = computeIntegerGridBoundaries(h, gridSize);

      assert.equal(colBounds.length, gridSize);
      assert.equal(rowBounds.length, gridSize);
      assert.equal(colBounds[0].start, 0);
      assert.equal(
        colBounds[gridSize - 1].start + colBounds[gridSize - 1].size,
        w,
      );
      assert.equal(rowBounds[0].start, 0);
      assert.equal(
        rowBounds[gridSize - 1].start + rowBounds[gridSize - 1].size,
        h,
      );

      // Zero cumulative drift & max 1px delta across cells
      const colSizes = colBounds.map((b) => b.size);
      const rowSizes = rowBounds.map((b) => b.size);
      assert.equal(colSizes.reduce((a, b) => a + b, 0), w);
      assert.equal(rowSizes.reduce((a, b) => a + b, 0), h);
      assert.ok(Math.max(...colSizes) - Math.min(...colSizes) <= 1);
      assert.ok(Math.max(...rowSizes) - Math.min(...rowSizes) <= 1);

      // Build sheet with unique RGBA sentinels at every cell's four exact corners
      const sheet = makeBuffer(w, h);
      const manifest = getPoseManifest(gridSize);
      for (const cell of manifest) {
        const cb = colBounds[cell.col];
        const rb = rowBounds[cell.row];
        const id = cell.cellIndex + 1;
        setPx(sheet, cb.start, rb.start, id, 10, 20, 255); // TL
        setPx(sheet, cb.start + cb.size - 1, rb.start, id, 30, 40, 255); // TR
        setPx(sheet, cb.start, rb.start + rb.size - 1, id, 50, 60, 255); // BL
        setPx(
          sheet,
          cb.start + cb.size - 1,
          rb.start + rb.size - 1,
          id,
          70,
          80,
          255,
        ); // BR
      }

      const sliced = sliceSheetGridBuffers(sheet, gridSize);
      assert.equal(sliced.length, gridSize * gridSize);

      for (const cell of sliced) {
        const id = cell.manifest.cellIndex + 1;
        assert.deepEqual(getPx(cell.imageData, 0, 0), [id, 10, 20, 255]);
        assert.deepEqual(
          getPx(cell.imageData, cell.width - 1, 0),
          [id, 30, 40, 255],
        );
        assert.deepEqual(
          getPx(cell.imageData, 0, cell.height - 1),
          [id, 50, 60, 255],
        );
        assert.deepEqual(
          getPx(cell.imageData, cell.width - 1, cell.height - 1),
          [id, 70, 80, 255],
        );
      }
    }
  }
});

// ---------------------------------------------------------------------------
// 4. Adherence QA on 3x3 & 4x4 (bleed threshold >1, airborne excluded from baseline)
// ---------------------------------------------------------------------------
test('Phase 4 grid-adherence QA: bleed detection, grounded-only baseline variance, and warn thresholds', () => {
  // Verify spec constants match exact 1024px math and API call counts
  assert.equal(GRID_SPECS[2].rawCellPxOn1024, 512);
  assert.equal(GRID_SPECS[3].rawCellPxOn1024, 341);
  assert.equal(GRID_SPECS[4].rawCellPxOn1024, 256);
  assert.equal(GRID_SPECS[2].chainingCallCount, 4);
  assert.equal(GRID_SPECS[3].chainingCallCount, 9);
  assert.equal(GRID_SPECS[4].chainingCallCount, 16);

  // Build clean 3x3 sheet (300x300, 100x100 cells) where grounded cells share baseline y=85,
  // while airborne cells (`jump` cell 5, `fall` cell 6, `action` cell 8) float high at y=35!
  const sheet3 = makeBuffer(300, 300);
  const bounds3 = computeIntegerGridBoundaries(300, 3);
  for (const cell of POSE_MANIFEST_3X3) {
    const cx = bounds3[cell.col].start;
    const cy = bounds3[cell.row].start;
    const isAirborne = !cell.grounded;
    const topY = isAirborne ? 15 : 45;
    const h = 40;
    fillRect(sheet3, cx + 30, cy + topY, 40, h, 80, 180, 220, 255);
  }

  const uniformReport = analyzeGridAdherence(sheet3, 3);
  assert.equal(uniformReport.bleedCellCount, 0);
  assert.equal(
    uniformReport.baselineVariancePx,
    0,
    'Airborne jump/fall/action cells must be excluded from grounded baseline variance',
  );
  assert.equal(uniformReport.occupancyVariance, 0);
  assert.equal(uniformReport.occupancySpreadPct, 0);
  assert.equal(shouldWarnGridBleed(uniformReport), false);

  // Add a 1-sided border touch on cell 0 (NOT bleed!) and a 2-pixel pair cross (below >=3 threshold)
  setPx(sheet3, 99, 50, 255, 0, 0, 255);
  setPx(sheet3, 99, 51, 255, 0, 0, 255);
  setPx(sheet3, 99, 52, 255, 0, 0, 255);
  setPx(sheet3, 99, 60, 255, 0, 0, 255);
  setPx(sheet3, 100, 60, 255, 0, 0, 255);
  setPx(sheet3, 99, 61, 255, 0, 0, 255);
  setPx(sheet3, 100, 61, 255, 0, 0, 255);

  const cleanReport = analyzeGridAdherence(sheet3, 3);
  assert.equal(cleanReport.bleedCellCount, 0, 'One-sided touch and <3 pair crosses must not count as bleed');
  assert.equal(
    cleanReport.baselineVariancePx,
    0,
    'Airborne jump/fall/action cells must be excluded from grounded baseline variance',
  );
  assert.ok(cleanReport.occupancyVariance > 0, 'Expanded cell 0/1 bounds must report positive occupancy variance');
  assert.equal(shouldWarnGridBleed(cleanReport), false);

  // Now inject >=3 contiguous cross-seam pixels across seam between cell 0 and cell 1 -> bleedCellCount === 2 (>1 -> warn!)
  for (let dy = 0; dy < 4; dy += 1) {
    setPx(sheet3, 99, 70 + dy, 255, 0, 0, 255);
    setPx(sheet3, 100, 70 + dy, 255, 0, 0, 255);
  }
  const bleedReport = analyzeGridAdherence(sheet3, 3);
  assert.equal(bleedReport.bleedCellCount, 2);
  assert.equal(shouldWarnGridBleed(bleedReport), true, 'bleed > 1 on 3x3 must trigger warning');

  // Verify threshold helper explicitly
  assert.equal(shouldWarnGridBleed({ gridSize: 2, bleedCellCount: 1 }), true);
  assert.equal(shouldWarnGridBleed({ gridSize: 3, bleedCellCount: 1 }), false);
  assert.equal(shouldWarnGridBleed({ gridSize: 3, bleedCellCount: 2 }), true);
  assert.equal(shouldWarnGridBleed({ gridSize: 4, bleedCellCount: 1 }), false);
  assert.equal(shouldWarnGridBleed({ gridSize: 4, bleedCellCount: 2 }), true);

  // Verify prompt hygiene across all grid sizes & views
  for (const view of ['platformer', 'isometric', 'top-down']) {
    for (const gridSize of AVAILABLE_GRID_SIZES) {
      const sheetPrompt = buildSheetGridPrompt(view, gridSize, 'Cast Spell');
      assert.deepEqual(findForbiddenBackdropTerms(sheetPrompt), []);

      const cellPrompt = buildCellRegenPromptForGrid(
        view,
        gridSize,
        gridSize * gridSize - 1,
        'Cast Spell',
      );
      assert.deepEqual(findForbiddenBackdropTerms(cellPrompt), []);

      const framePrompt = buildGridFramePrompt(view, gridSize, 0, 'Cast Spell');
      assert.deepEqual(findForbiddenBackdropTerms(framePrompt), []);
    }
  }
});

// ---------------------------------------------------------------------------
// 5. Exact 3x3 & 4x4 Pose Manifests & Animation Tag Parity (Godot, Aseprite, PixiJS)
// ---------------------------------------------------------------------------
test('Phase 4 pose manifests: 3x3 exact tags & identical sequences across Godot, Aseprite, and PixiJS', () => {
  const frames3 = buildManifestFrameStore(3, 32);
  const fps = 12;

  const aseprite = buildAsepriteJson({
    character: 'Moss Knight',
    imageName: 'moss-knight-sheet.png',
    frameSize: 32,
    frames: frames3,
    fps,
  });
  const pixi = packAtlasMetadata({
    character: 'Moss Knight',
    view: 'platformer',
    frameSize: 32,
    imageName: 'moss-knight-sheet.png',
    frames: frames3,
    fps,
  });
  const godot = buildGodotSpriteFramesTres({
    character: 'Moss Knight',
    sheetFilename: 'moss-knight-sheet.png',
    frameSize: 32,
    frames: frames3,
    fps,
  });

  assert.equal(Object.keys(pixi.frames).length, 9);
  assert.equal(pixi.meta.frameRate, fps);
  assert.deepEqual(pixi.animations, {
    idle: ['idle'],
    walk: ['walk1', 'walk2', 'walk3', 'walk4'],
    jump: ['jump', 'fall', 'land'],
    action: ['action'],
  });

  // Aseprite tags exact ranges & durations
  assert.deepEqual(aseprite.meta.frameTags, [
    { name: 'idle', from: 0, to: 0, direction: 'forward' },
    { name: 'walk', from: 1, to: 4, direction: 'forward' },
    { name: 'jump', from: 5, to: 7, direction: 'forward' },
    { name: 'action', from: 8, to: 8, direction: 'forward' },
  ]);
  assert.equal(aseprite.meta.scale, '1');
  for (const entry of Object.values(aseprite.frames)) {
    assert.equal(entry.duration, fpsToDurationMs(fps));
  }

  // Godot .tres exact animations, loops, speed
  assert.match(godot, /"loop": true,\s*"name": &"idle",\s*"speed": 12\.0/);
  assert.match(godot, /"loop": true,\s*"name": &"walk",\s*"speed": 12\.0/);
  assert.match(godot, /"loop": false,\s*"name": &"jump",\s*"speed": 12\.0/);
  assert.match(godot, /"loop": false,\s*"name": &"action",\s*"speed": 12\.0/);

  // Disable `jump` only (cell 5) -> `jump` tag must remap to [fall, land] (indices 5..6), `action` -> 7..7
  const withoutJump = toggleFrameEnabled(frames3, 'jump');
  const asepriteDisabled = buildAsepriteJson({
    character: 'Moss Knight',
    imageName: 'moss-knight-sheet.png',
    frameSize: 32,
    frames: withoutJump,
    fps,
  });
  const pixiDisabled = packAtlasMetadata({
    character: 'Moss Knight',
    view: 'platformer',
    frameSize: 32,
    imageName: 'moss-knight-sheet.png',
    frames: withoutJump,
    fps,
  });
  assert.deepEqual(pixiDisabled.animations.jump, ['fall', 'land']);
  assert.deepEqual(asepriteDisabled.meta.frameTags, [
    { name: 'idle', from: 0, to: 0, direction: 'forward' },
    { name: 'walk', from: 1, to: 4, direction: 'forward' },
    { name: 'jump', from: 5, to: 6, direction: 'forward' },
    { name: 'action', from: 7, to: 7, direction: 'forward' },
  ]);
});

test('Phase 4 pose manifests: 4x4 exact 16-frame tags, parity across Godot/Aseprite/PixiJS, and clean tag omission', () => {
  assert.equal(POSE_MANIFEST_4X4.length, 16);
  const frames4 = buildManifestFrameStore(4, 32);
  const fps = 10;

  const aseprite = buildAsepriteJson({
    character: 'Star Fox',
    imageName: 'star-fox-sheet.png',
    frameSize: 32,
    frames: frames4,
    fps,
  });
  const pixi = packAtlasMetadata({
    character: 'Star Fox',
    view: 'platformer',
    frameSize: 32,
    imageName: 'star-fox-sheet.png',
    frames: frames4,
    fps,
  });
  const godot = buildGodotSpriteFramesTres({
    character: 'Star Fox',
    sheetFilename: 'star-fox-sheet.png',
    frameSize: 32,
    frames: frames4,
    fps,
  });

  assert.equal(Object.keys(pixi.frames).length, 16);
  assert.deepEqual(pixi.animations, {
    idle: ['idle1', 'idle2'],
    walk: ['walk1', 'walk2', 'walk3', 'walk4'],
    run: ['run1', 'run2', 'run3', 'run4'],
    jump: ['jump', 'fall', 'land'],
    hurt: ['hurt'],
    action: ['action'],
    victory: ['victory'],
  });

  assert.deepEqual(aseprite.meta.frameTags, [
    { name: 'idle', from: 0, to: 1, direction: 'forward' },
    { name: 'walk', from: 2, to: 5, direction: 'forward' },
    { name: 'run', from: 6, to: 9, direction: 'forward' },
    { name: 'jump', from: 10, to: 12, direction: 'forward' },
    { name: 'hurt', from: 13, to: 13, direction: 'forward' },
    { name: 'action', from: 14, to: 14, direction: 'forward' },
    { name: 'victory', from: 15, to: 15, direction: 'forward' },
  ]);

  assert.match(godot, /"loop": true,\s*"name": &"idle",\s*"speed": 10\.0/);
  assert.match(godot, /"loop": true,\s*"name": &"walk",\s*"speed": 10\.0/);
  assert.match(godot, /"loop": true,\s*"name": &"run",\s*"speed": 10\.0/);
  assert.match(godot, /"loop": false,\s*"name": &"jump",\s*"speed": 10\.0/);
  assert.match(godot, /"loop": false,\s*"name": &"hurt",\s*"speed": 10\.0/);
  assert.match(godot, /"loop": false,\s*"name": &"action",\s*"speed": 10\.0/);
  assert.match(godot, /"loop": false,\s*"name": &"victory",\s*"speed": 10\.0/);

  // Disable ALL 4 run frames + hurt -> both tags must be omitted cleanly with no empty/inverted ranges
  let pruned = frames4;
  for (const key of ['run1', 'run2', 'run3', 'run4', 'hurt']) {
    pruned = toggleFrameEnabled(pruned, key);
  }
  const asepritePruned = buildAsepriteJson({
    character: 'Star Fox',
    imageName: 'star-fox-sheet.png',
    frameSize: 32,
    frames: pruned,
    fps,
  });
  const pixiPruned = packAtlasMetadata({
    character: 'Star Fox',
    view: 'platformer',
    frameSize: 32,
    imageName: 'star-fox-sheet.png',
    frames: pruned,
    fps,
  });
  const godotPruned = buildGodotSpriteFramesTres({
    character: 'Star Fox',
    sheetFilename: 'star-fox-sheet.png',
    frameSize: 32,
    frames: pruned,
    fps,
  });

  assert.equal('run' in pixiPruned.animations, false);
  assert.equal('hurt' in pixiPruned.animations, false);
  assert.ok(!godotPruned.includes('&"run"'));
  assert.ok(!godotPruned.includes('&"hurt"'));
  assert.deepEqual(asepritePruned.meta.frameTags, [
    { name: 'idle', from: 0, to: 1, direction: 'forward' },
    { name: 'walk', from: 2, to: 5, direction: 'forward' },
    { name: 'jump', from: 6, to: 8, direction: 'forward' },
    { name: 'action', from: 9, to: 9, direction: 'forward' },
    { name: 'victory', from: 10, to: 10, direction: 'forward' },
  ]);
  for (const tag of asepritePruned.meta.frameTags) {
    assert.ok(tag.from <= tag.to, `Tag ${tag.name} must not have inverted range`);
  }
});

// ---------------------------------------------------------------------------
// 6. Server allowlist validation for gridSize 2 | 3 | 4 & bounded cellIndex
// ---------------------------------------------------------------------------
test('Phase 4 server allowlist: accepts gridSize 2|3|4 and enforces 0..(gridSize^2 - 1) cellIndex bounds', async () => {
  const capturedBodies = [];
  const mockFetch = async (_url, init) => {
    capturedBodies.push(JSON.parse(String(init?.body ?? '{}')));
    return new Response(
      JSON.stringify({
        outputs: [
          {
            type: 'image',
            data: TINY_PNG_BASE64,
            mime_type: 'image/png',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    NODE_ENV: process.env.NODE_ENV,
    VITE_DEV: process.env.VITE_DEV,
  };
  process.env.GEMINI_API_KEY = 'test-secret-key-not-real';
  process.env.NODE_ENV = 'development';
  process.env.VITE_DEV = 'true';

  const app = createApiApp({
    fetchImpl: mockFetch,
    rateLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
  });
  const { server, baseUrl } = await startEphemeralServer(app);

  try {
    const postJson = (body) =>
      fetch(`${baseUrl}/api/generate-frame`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://aistudio.google.com',
        },
        body: JSON.stringify(body),
      });

    // 1. Accept sheet generation for gridSize 2, 3, and 4
    for (const gridSize of [2, 3, 4]) {
      const res = await postJson({
        mode: 'sheet',
        gridSize,
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        view: 'platformer',
        actionLabel: 'Dash',
      });
      assert.equal(res.status, 200, `mode=sheet gridSize=${gridSize} must return 200`);
    }

    // 2. Reject invalid gridSize 5
    const badSheet = await postJson({
      mode: 'sheet',
      gridSize: 5,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      view: 'platformer',
    });
    assert.equal(badSheet.status, 400);

    // 3. Cell regen bounds: 3x3 accepts 0..8, rejects 9; 4x4 accepts 0..15, rejects 16
    const okCell3 = await postJson({
      mode: 'cell',
      gridSize: 3,
      cellIndex: 8,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      sheetImageData: TINY_PNG_BASE64,
      sheetMimeType: 'image/png',
      view: 'platformer',
    });
    assert.equal(okCell3.status, 200);

    const badCell3 = await postJson({
      mode: 'cell',
      gridSize: 3,
      cellIndex: 9,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      sheetImageData: TINY_PNG_BASE64,
      sheetMimeType: 'image/png',
      view: 'platformer',
    });
    assert.equal(badCell3.status, 400);

    const okCell4 = await postJson({
      mode: 'cell',
      gridSize: 4,
      cellIndex: 15,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      sheetImageData: TINY_PNG_BASE64,
      sheetMimeType: 'image/png',
      view: 'isometric',
    });
    assert.equal(okCell4.status, 200);

    const badCell4 = await postJson({
      mode: 'cell',
      gridSize: 4,
      cellIndex: 16,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      sheetImageData: TINY_PNG_BASE64,
      sheetMimeType: 'image/png',
      view: 'isometric',
    });
    assert.equal(badCell4.status, 400);

    // 4. Chaining fallback (`mode: 'frame'`) with gridSize 3/4 + cellIndex bounds
    const okChain3 = await postJson({
      mode: 'frame',
      gridSize: 3,
      cellIndex: 8,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      view: 'platformer',
    });
    assert.equal(okChain3.status, 200);

    const badChain3 = await postJson({
      mode: 'frame',
      gridSize: 3,
      cellIndex: 9,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      view: 'platformer',
    });
    assert.equal(badChain3.status, 400);

    const okChain4 = await postJson({
      mode: 'frame',
      gridSize: 4,
      cellIndex: 15,
      imageData: TINY_PNG_BASE64,
      mimeType: 'image/png',
      view: 'top-down',
    });
    assert.equal(okChain4.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevEnv.GEMINI_API_KEY === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevEnv.GEMINI_API_KEY;
    if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv.NODE_ENV;
    if (prevEnv.VITE_DEV === undefined) delete process.env.VITE_DEV;
    else process.env.VITE_DEV = prevEnv.VITE_DEV;
  }
});

// ---------------------------------------------------------------------------
// 7. Mobile 390px CSS guardrails verification
// ---------------------------------------------------------------------------
test('Phase 4 mobile hardening: CSS enforces overflow-x clip, responsive breakpoints, and >=44px touch targets', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
  assert.match(css, /overflow-x:\s*clip;/, 'Root/page must guard against horizontal overflow');
  assert.match(css, /@media\s*\(max-width:\s*920px\)/, 'Single-column workspace breakpoint <=920px required');
  assert.match(css, /@media\s*\(max-width:\s*640px\)/, 'Mobile layout breakpoint <=640px required');
  assert.match(css, /@media\s*\(max-width:\s*480px\)/, 'Compact 390px breakpoint <=480px required');
  assert.match(css, /min-height:\s*44px;/, 'Mobile controls must enforce >=44px touch targets');
});
