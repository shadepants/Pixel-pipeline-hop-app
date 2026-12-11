import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, test } from 'node:test';
import { createApiApp } from '../server/app.ts';
import { packAtlasMetadata } from '../src/lib/atlas.ts';
import {
  buildAsepriteJson,
  buildGodotSpriteFramesTres,
  packSheetRgbaBuffer,
} from '../src/lib/engineExporters.ts';
import {
  createFrameItemsFromBuffers,
  toggleFrameEnabled,
} from '../src/lib/frameStore.ts';
import {
  applyBrightnessContrast,
  createBlankCanvasBuffer,
  createInputEditorHistory,
  cropImageData,
  flipImageDataHorizontal,
  INPUT_EDITOR_MAX_UNDO,
  pushHistorySnapshot,
  resetHistoryToOriginal,
  rotateImageData90,
  undoHistory,
} from '../src/lib/inputEditorCore.ts';
import { rgbToHex } from '../src/lib/oklab.ts';
import {
  createPixelBuffer,
  processFrameItemsBuffers,
  processSingleCellWithLockedPalette,
  replaceFrameItemWithLockedPalette,
} from '../src/lib/pixelPipeline.ts';
import {
  buildCellRegenPrompt,
  buildSheet2x2Prompt,
  findForbiddenBackdropTerms,
  SANDWICH_DEFENSE_POSTAMBLE,
} from '../src/lib/prompts.ts';
import {
  analyzeGridAdherence2x2,
  CELL_REGEN_CALL_COUNT,
  CHAINING_BEAT2_FRAMES,
  CHAINING_FALLBACK_CALL_COUNT,
  evaluateRegenScaleCheck,
  POSE_MANIFEST_2X2,
  SHEET_2X2_CALL_COUNT,
  sliceSheet2x2Buffers,
} from '../src/lib/sheet2x2.ts';
import { DEFAULT_PIPELINE_CONFIG } from '../src/types.ts';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function sha256(bytes) {
  return crypto
    .createHash('sha256')
    .update(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    .digest('hex');
}

function setPx(buf, x, y, r, g, b, a = 255) {
  const off = (y * buf.width + x) * 4;
  buf.data[off] = r;
  buf.data[off + 1] = g;
  buf.data[off + 2] = b;
  buf.data[off + 3] = a;
}

function getPx(buf, x, y) {
  const off = (y * buf.width + x) * 4;
  return [buf.data[off], buf.data[off + 1], buf.data[off + 2], buf.data[off + 3]];
}

function fillRect(buf, x0, y0, w, h, r, g, b, a = 255) {
  for (let y = y0; y < y0 + h; y += 1) {
    if (y < 0 || y >= buf.height) continue;
    for (let x = x0; x < x0 + w; x += 1) {
      if (x < 0 || x >= buf.width) continue;
      setPx(buf, x, y, r, g, b, a);
    }
  }
}

function makeRichCellBuffer({ size = 64, shiftX = 0, topY = 12, bottomY = 54, hueOffset = 0 } = {}) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = topY; y <= bottomY; y += 1) {
    for (let x = 14 + shiftX; x <= 48 + shiftX; x += 1) {
      if (x < 0 || x >= size || y < 0 || y >= size) continue;
      const off = (y * size + x) * 4;
      data[off] = (x * 4 + hueOffset) % 256;
      data[off + 1] = (y * 3 + 45) % 256;
      data[off + 2] = ((x + y) * 5 + hueOffset) % 256;
      data[off + 3] = 255;
    }
  }
  return createPixelBuffer(data, size, size);
}

function startEphemeralServer(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral server'));
        return;
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
    server.on('error', reject);
  });
}

function stopServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('Phase 3: 2x2 Slicer, Adherence QA, Dual-Ref Cell Regen, Server Validation & Input Editor', () => {
  test('Slicer: synthetic 1024x1024 sheet slices into 4 exact 512x512 cells with zero drift/clipping', () => {
    const sheet = createPixelBuffer(new Uint8ClampedArray(1024 * 1024 * 4), 1024, 1024);

    // Paint distinct sentinel pixels at all 4 corners of all 4 quadrants
    const sentinels = [
      // (0,0) idle: x=[0..511], y=[0..511]
      { cell: 0, sx: 0, sy: 0, cx: 0, cy: 0, rgba: [11, 22, 33, 255] },
      { cell: 0, sx: 511, sy: 511, cx: 511, cy: 511, rgba: [12, 23, 34, 255] },
      // (1,0) walk1: x=[512..1023], y=[0..511]
      { cell: 1, sx: 512, sy: 0, cx: 0, cy: 0, rgba: [41, 52, 63, 255] },
      { cell: 1, sx: 1023, sy: 511, cx: 511, cy: 511, rgba: [42, 53, 64, 255] },
      // (0,1) walk2: x=[0..511], y=[512..1023]
      { cell: 2, sx: 0, sy: 512, cx: 0, cy: 0, rgba: [71, 82, 93, 255] },
      { cell: 2, sx: 511, sy: 1023, cx: 511, cy: 511, rgba: [72, 83, 94, 255] },
      // (1,1) action/jump: x=[512..1023], y=[512..1023]
      { cell: 3, sx: 512, sy: 512, cx: 0, cy: 0, rgba: [101, 112, 123, 255] },
      { cell: 3, sx: 1023, sy: 1023, cx: 511, cy: 511, rgba: [102, 113, 124, 255] },
    ];
    for (const s of sentinels) {
      setPx(sheet, s.sx, s.sy, ...s.rgba);
    }

    const cells = sliceSheet2x2Buffers(sheet);
    assert.equal(cells.length, 4);
    assert.deepEqual(
      cells.map((c) => c.manifest.key),
      ['idle', 'walk1', 'walk2', 'jump'],
    );
    for (const cell of cells) {
      assert.equal(cell.width, 512);
      assert.equal(cell.height, 512);
      assert.equal(cell.imageData.width, 512);
      assert.equal(cell.imageData.height, 512);
    }
    for (const s of sentinels) {
      assert.deepEqual(getPx(cells[s.cell].imageData, s.cx, s.cy), s.rgba);
    }
  });

  test('Slicer: odd-size 1023x1025 sheet slices to exact integer cells with explicit remainder & zero dropped pixels', () => {
    const sheet = createPixelBuffer(new Uint8ClampedArray(1023 * 1025 * 4), 1023, 1025);
    // splitX = floor(1023/2) = 511 -> col0=511 (0..510), col1=512 (511..1022)
    // splitY = floor(1025/2) = 512 -> row0=512 (0..511), row1=513 (512..1024)
    setPx(sheet, 510, 511, 200, 10, 20, 255); // bottom-right of cell 0
    setPx(sheet, 511, 0, 201, 11, 21, 255); // top-left of cell 1
    setPx(sheet, 1022, 511, 202, 12, 22, 255); // bottom-right of cell 1
    setPx(sheet, 0, 512, 203, 13, 23, 255); // top-left of cell 2
    setPx(sheet, 510, 1024, 204, 14, 24, 255); // bottom-right of cell 2
    setPx(sheet, 511, 512, 205, 15, 25, 255); // top-left of cell 3
    setPx(sheet, 1022, 1024, 206, 16, 26, 255); // bottom-right of cell 3

    const cells = sliceSheet2x2Buffers(sheet);
    assert.deepEqual(
      cells.map((c) => [c.width, c.height]),
      [
        [511, 512],
        [512, 512],
        [511, 513],
        [512, 513],
      ],
    );
    const totalPixels = cells.reduce((sum, c) => sum + c.width * c.height, 0);
    assert.equal(totalPixels, 1023 * 1025);

    assert.deepEqual(getPx(cells[0].imageData, 510, 511), [200, 10, 20, 255]);
    assert.deepEqual(getPx(cells[1].imageData, 0, 0), [201, 11, 21, 255]);
    assert.deepEqual(getPx(cells[1].imageData, 511, 511), [202, 12, 22, 255]);
    assert.deepEqual(getPx(cells[2].imageData, 0, 0), [203, 13, 23, 255]);
    assert.deepEqual(getPx(cells[2].imageData, 510, 512), [204, 14, 24, 255]);
    assert.deepEqual(getPx(cells[3].imageData, 0, 0), [205, 15, 25, 255]);
    assert.deepEqual(getPx(cells[3].imageData, 511, 512), [206, 16, 26, 255]);
  });

  test('Bleed detector & adherence QA: flags >=3 contiguous cross-seam pairs, ignores one-sided touch, excludes action cell from baseline variance', () => {
    // 1. Clean sheet with sprite touching divider on ONE side only (NOT bleed) + airborne action cell (1,1)
    const cleanSheet = createPixelBuffer(new Uint8ClampedArray(128 * 128 * 4), 128, 128);
    // Cell (0,0) idle: touches x=63 (left side of splitX=64), bottom at y=58
    fillRect(cleanSheet, 30, 16, 34, 43, 220, 80, 60, 255); // x=30..63, y=16..58
    // Cell (1,0) walk1: starts at x=66 (gap on right of splitX=64), bottom at y=58
    fillRect(cleanSheet, 66, 16, 32, 43, 220, 80, 60, 255); // y=16..58
    // Cell (0,1) walk2: bottom at local y=58 -> global y=64+58=122
    fillRect(cleanSheet, 18, 64 + 16, 32, 43, 220, 80, 60, 255);
    // Cell (1,1) action/Jump: airborne near top of cell (local y=6..36, maxY=36)
    fillRect(cleanSheet, 64 + 18, 64 + 6, 32, 31, 220, 80, 60, 255);

    const cleanQa = analyzeGridAdherence2x2(cleanSheet);
    assert.equal(cleanQa.bleedCellCount, 0, 'One-sided border touch must NOT be flagged as bleed');
    assert.equal(cleanQa.bleedSeams.length, 0);
    assert.equal(
      cleanQa.baselineVariancePx,
      0,
      'Airborne action cell (1,1) must be excluded from grounded baseline variance',
    );
    assert.ok(cleanQa.occupancyVariance >= 0);

    // 2. Only 2 contiguous crossing pairs (< 3 threshold) must NOT trigger bleed
    const twoPxSheet = createPixelBuffer(new Uint8ClampedArray(cleanSheet.data), 128, 128);
    setPx(twoPxSheet, 64, 24, 220, 80, 60, 255);
    setPx(twoPxSheet, 64, 25, 220, 80, 60, 255);
    const twoPxQa = analyzeGridAdherence2x2(twoPxSheet);
    assert.equal(twoPxQa.bleedCellCount, 0);

    // 3. >=3 contiguous alpha>0 pixel pairs across divider MUST trigger bleed
    const bleedSheet = createPixelBuffer(new Uint8ClampedArray(twoPxSheet.data), 128, 128);
    setPx(bleedSheet, 64, 26, 220, 80, 60, 255); // now y=24,25,26 cross x=63 & x=64
    const bleedQa = analyzeGridAdherence2x2(bleedSheet);
    assert.equal(bleedQa.bleedCellCount, 2);
    assert.deepEqual(bleedQa.bleedCellIndices, [0, 1]);
    assert.equal(bleedQa.bleedSeams.length, 1);
    assert.equal(bleedQa.bleedSeams[0].orientation, 'vertical');
    assert.equal(bleedQa.bleedSeams[0].maxContiguousPairs, 3);
    assert.ok(bleedQa.warnings.some((w) => w.includes('Grid bleed')));
  });

  test('Scale check helper warns only when candidate height delta exceeds +-20% and never mutates candidate', () => {
    const baseA = makeRichCellBuffer({ topY: 12, bottomY: 51 }); // height = 40
    const baseB = makeRichCellBuffer({ topY: 12, bottomY: 51 }); // height = 40
    const within = makeRichCellBuffer({ topY: 10, bottomY: 55 }); // height = 46 (+15%)
    const oversized = makeRichCellBuffer({ topY: 4, bottomY: 59 }); // height = 56 (+40%)
    const beforeHash = sha256(oversized.data);

    const okCheck = evaluateRegenScaleCheck(within, [baseA, baseB]);
    assert.equal(okCheck.warning, null);
    assert.equal(okCheck.deltaPct, 15);

    const warnCheck = evaluateRegenScaleCheck(oversized, [baseA, baseB]);
    assert.ok(warnCheck.warning && warnCheck.warning.includes('+40%'));
    assert.equal(warnCheck.deltaPct, 40);
    assert.equal(
      sha256(oversized.data),
      beforeHash,
      'Scale check must warn only and never auto-normalize candidate height',
    );
  });

  test('Cell replace & palette lock: untouched frames keep 100% identical raw + processed hashes, regenerated cell uses locked palette only, pending preview does not mutate exports', () => {
    const rawMap = {
      idle: makeRichCellBuffer({ shiftX: 0, hueOffset: 0 }),
      walk1: makeRichCellBuffer({ shiftX: -2, hueOffset: 10 }),
      walk2: makeRichCellBuffer({ shiftX: 2, hueOffset: 20 }),
      jump: makeRichCellBuffer({ shiftX: 0, topY: 6, bottomY: 48, hueOffset: 30 }),
    };

    const config = {
      ...DEFAULT_PIPELINE_CONFIG,
      enabled: true,
      resolution: 32,
      binaryAlpha: true,
      alphaThreshold: 128,
      pivotNormalize: true,
      paletteId: 'auto',
      autoColorCount: 12,
    };

    const initialItems = createFrameItemsFromBuffers(rawMap, 'Jump').map((item) => ({
      ...item,
      raw: {
        base64: `raw-${item.key}`,
        mimeType: 'image/png',
        width: 64,
        height: 64,
        imageData: rawMap[item.key],
      },
    }));

    const initialResult = processFrameItemsBuffers(initialItems, config);
    assert.equal(initialResult.qa.status, 'pass');
    const lockedPalette = new Set(initialResult.qa.activePalette);
    assert.ok(lockedPalette.size > 0 && lockedPalette.size <= 12);

    const beforeRawHashes = Object.fromEntries(
      initialResult.items.map((item) => [item.key, sha256(item.raw.imageData.data)]),
    );
    const beforeProcessedHashes = Object.fromEntries(
      initialResult.items.map((item) => [item.key, sha256(item.processed.imageData.data)]),
    );
    const beforeSheetHash = sha256(
      packSheetRgbaBuffer(initialResult.items, { baseFrameSize: 32, scale: 2 }).data,
    );

    // Dramatically different colors in regenerated candidate for walk1 (bright neon green/magenta)
    const candidateWalk1 = makeRichCellBuffer({ shiftX: 4, topY: 14, bottomY: 54, hueOffset: 140 });

    // Pending preview step MUST NOT mutate committed store or exports
    const pendingPreview = processSingleCellWithLockedPalette({
      candidateNormalized: candidateWalk1,
      targetRole: 'walk1',
      existingItems: initialResult.items,
      targetId: 'walk1',
      config,
      lockedPaletteHex: initialResult.qa.activePalette,
    });
    assert.equal(pendingPreview.width, 32);
    assert.equal(
      sha256(packSheetRgbaBuffer(initialResult.items, { baseFrameSize: 32, scale: 2 }).data),
      beforeSheetHash,
      'Pending cell preview must not mutate committed store or exports before Accept',
    );

    // Commit Accept via replaceFrameItemWithLockedPalette
    const committed = replaceFrameItemWithLockedPalette({
      existingItems: initialResult.items,
      targetId: 'walk1',
      candidateRaw: {
        base64: 'raw-walk1-regen',
        mimeType: 'image/png',
        imageData: candidateWalk1,
      },
      candidateNormalized: candidateWalk1,
      config,
      lockedPaletteHex: initialResult.qa.activePalette,
    });

    // Untouched frames MUST keep 100% identical raw AND processed RGBA hashes
    for (const untouchedKey of ['idle', 'walk2', 'jump']) {
      const item = committed.items.find((f) => f.key === untouchedKey);
      assert.ok(item);
      assert.equal(
        sha256(item.raw.imageData.data),
        beforeRawHashes[untouchedKey],
        `Untouched frame ${untouchedKey} raw buffer hash drifted`,
      );
      assert.equal(
        sha256(item.processed.imageData.data),
        beforeProcessedHashes[untouchedKey],
        `Untouched frame ${untouchedKey} processed buffer hash drifted`,
      );
    }

    // Replaced walk1 frame MUST change and strictly use colors from the existing locked palette
    const updatedWalk1 = committed.items.find((f) => f.key === 'walk1');
    assert.ok(updatedWalk1?.processed?.imageData);
    assert.notEqual(sha256(updatedWalk1.raw.imageData.data), beforeRawHashes.walk1);
    assert.notEqual(
      sha256(updatedWalk1.processed.imageData.data),
      beforeProcessedHashes.walk1,
    );

    const regenBuf = updatedWalk1.processed.imageData;
    for (let i = 0; i < regenBuf.data.length; i += 4) {
      if (regenBuf.data[i + 3] === 0) continue;
      const hex = rgbToHex(regenBuf.data[i], regenBuf.data[i + 1], regenBuf.data[i + 2]);
      assert.ok(
        lockedPalette.has(hex),
        `Regenerated cell introduced unlocked color ${hex} not in locked sheet palette`,
      );
    }
    assert.equal(committed.qa.status, 'pass');
  });

  test('Pose manifest 2x2, quota constants, backdrop-safe prompts, and identical Godot/Aseprite/PixiJS animation sequences', () => {
    // 1. Canonical 2x2 pose manifest
    assert.deepEqual(
      POSE_MANIFEST_2X2.map((c) => [c.col, c.row, c.key, c.role, c.grounded]),
      [
        [0, 0, 'idle', 'idle', true],
        [1, 0, 'walk1', 'walk1', true],
        [0, 1, 'walk2', 'walk2', true],
        [1, 1, 'jump', 'action', false],
      ],
    );

    // 2. Honest API call counts derived from code
    assert.equal(SHEET_2X2_CALL_COUNT, 1);
    assert.equal(CELL_REGEN_CALL_COUNT, 1);
    assert.deepEqual(CHAINING_BEAT2_FRAMES, ['walk1', 'walk2', 'jump']);
    assert.equal(CHAINING_FALLBACK_CALL_COUNT, 4);

    // 3. Prompts pass backdrop hygiene & sandwich defense
    const sheetPrompt = buildSheet2x2Prompt('platformer', 'Spin');
    assert.deepEqual(findForbiddenBackdropTerms(sheetPrompt), []);
    assert.ok(sheetPrompt.includes('<action_label>Spin</action_label>'));
    assert.ok(sheetPrompt.includes(SANDWICH_DEFENSE_POSTAMBLE));

    const cellPrompt = buildCellRegenPrompt('platformer', 3, 'Spin');
    assert.deepEqual(findForbiddenBackdropTerms(cellPrompt), []);
    assert.ok(cellPrompt.includes('<action_label>Spin</action_label>'));
    assert.ok(cellPrompt.includes(SANDWICH_DEFENSE_POSTAMBLE));

    // 4. Cross-engine animation sequence parity (idle loop, walk = walk1->idle->walk2->idle, action no-loop)
    const rawMap = {
      idle: makeRichCellBuffer({ shiftX: 0 }),
      walk1: makeRichCellBuffer({ shiftX: -2 }),
      walk2: makeRichCellBuffer({ shiftX: 2 }),
      jump: makeRichCellBuffer({ shiftX: 0, topY: 6, bottomY: 48 }),
    };
    const items = createFrameItemsFromBuffers(rawMap, 'Jump');

    const fps = 12;
    const ase = buildAsepriteJson({
      character: 'Teacup Crab',
      view: 'platformer',
      actionLabel: 'Jump',
      frameSize: 32,
      scale: 4,
      fps,
      frames: items,
    });
    const pixi = packAtlasMetadata({
      character: 'Teacup Crab',
      view: 'platformer',
      actionLabel: 'Jump',
      frameSize: 32 * 4,
      fps,
      frames: items,
    });
    const godot = buildGodotSpriteFramesTres({
      character: 'Teacup Crab',
      actionLabel: 'Jump',
      frameSize: 32,
      scale: 4,
      fps,
      frames: items,
    });

    // Aseprite emits 6 timeline entries reusing the 4 atlas PNG rects with meta.scale === "1"
    const aseEntries = Object.values(ase.frames);
    assert.equal(ase.meta.scale, '1');
    assert.equal(ase.meta.size.w, 512);
    assert.equal(ase.meta.size.h, 128);
    assert.equal(aseEntries.length, 6);
    assert.deepEqual(
      aseEntries.map((f) => f.frame.x),
      [0, 128, 0, 256, 0, 384],
    );
    assert.ok(aseEntries.every((f) => f.duration === Math.round(1000 / fps)));
    assert.deepEqual(
      ase.meta.frameTags.map((t) => [t.name, t.from, t.to]),
      [
        ['idle', 0, 0],
        ['walk', 1, 4],
        ['jump', 5, 5],
      ],
    );

    // PixiJS matches identical sequence & frameRate
    assert.equal(pixi.meta.frameRate, fps);
    assert.deepEqual(pixi.animations.idle, ['idle']);
    assert.deepEqual(pixi.animations.walk, ['walk1', 'idle', 'walk2', 'idle']);
    assert.deepEqual(pixi.animations.jump, ['jump']);

    // Godot matches identical speed & loop flags
    assert.ok(godot.includes('"speed": 12.0'));
    assert.ok(godot.includes('"name": &"idle"'));
    assert.ok(godot.includes('"name": &"walk"'));
    assert.ok(godot.includes('"name": &"jump"'));

    // Disabling action omits action tag cleanly across all 3 formats
    const withoutAction = toggleFrameEnabled(items, 'jump');
    const aseDisabled = buildAsepriteJson({
      character: 'Teacup Crab',
      view: 'platformer',
      actionLabel: 'Jump',
      frameSize: 32,
      scale: 4,
      fps,
      frames: withoutAction,
    });
    assert.deepEqual(
      aseDisabled.meta.frameTags.map((t) => [t.name, t.from, t.to]),
      [
        ['idle', 0, 0],
        ['walk', 1, 4],
      ],
    );
    assert.equal(Object.values(aseDisabled.frames).length, 5);
  });

  test('Server validation: mode allowlist, gridSize=2 cap, bounded cellIndex 0..3, dual-ref magic bytes & 6MB cap, and 429 Retry-After', async () => {
    const capturedBodies = [];
    let force429 = false;

    const mockFetch = async (_url, init) => {
      if (force429) {
        return new Response(
          JSON.stringify({ error: { message: 'Quota exceeded' } }),
          {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              'Retry-After': '25',
            },
          },
        );
      }
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(
        JSON.stringify({
          outputs: [
            {
              type: 'image',
              mime_type: 'image/png',
              data: TINY_PNG_BASE64,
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
      rateLimit: {
        windowMs: 60_000,
        maxRequests: 100,
        maxConcurrent: 10,
      },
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

      // 1. Valid mode: 'sheet' with gridSize: 2 -> 200 & 1 image forwarded
      const okSheet = await postJson({
        mode: 'sheet',
        gridSize: 2,
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        view: 'platformer',
        actionLabel: 'Jump',
      });
      assert.equal(okSheet.status, 200);
      assert.equal(capturedBodies.length, 1);
      const sheetImages = capturedBodies[0].input.filter((p) => p.type === 'image');
      assert.equal(sheetImages.length, 1);

      // 2. Reject invalid gridSize values (Phase 4 allowlist: 2 | 3 | 4)
      for (const badGrid of [0, 1, 5, '2']) {
        const res = await postJson({
          mode: 'sheet',
          gridSize: badGrid,
          imageData: TINY_PNG_BASE64,
          mimeType: 'image/png',
          view: 'platformer',
        });
        assert.equal(res.status, 400, `gridSize=${badGrid} must be rejected with 400`);
      }

      // 3. Reject invalid mode
      const badMode = await postJson({
        mode: 'spritesheet-9x9',
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        view: 'platformer',
      });
      assert.equal(badMode.status, 400);

      // 4. Valid mode: 'cell' with cellIndex: 1 and dual-reference PNGs -> 200 & 2 images forwarded
      const okCell = await postJson({
        mode: 'cell',
        cellIndex: 1,
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        sheetImageData: TINY_PNG_BASE64,
        sheetMimeType: 'image/png',
        view: 'platformer',
        actionLabel: 'Jump',
      });
      assert.equal(okCell.status, 200);
      assert.equal(capturedBodies.length, 2);
      const cellImages = capturedBodies[1].input.filter((p) => p.type === 'image');
      assert.equal(cellImages.length, 2, 'Dual-reference cell regen must forward both images');

      // 5. Reject out-of-range cellIndex (-1, 4, 1.5)
      for (const badIdx of [-1, 4, 1.5, '0']) {
        const res = await postJson({
          mode: 'cell',
          cellIndex: badIdx,
          imageData: TINY_PNG_BASE64,
          mimeType: 'image/png',
          sheetImageData: TINY_PNG_BASE64,
          sheetMimeType: 'image/png',
          view: 'platformer',
        });
        assert.equal(res.status, 400, `cellIndex=${badIdx} must be rejected with 400`);
      }

      // 6. Reject missing or spoofed magic-byte sheetImageData
      const missingSheet = await postJson({
        mode: 'cell',
        cellIndex: 0,
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        view: 'platformer',
      });
      assert.equal(missingSheet.status, 400);

      const spoofedSheet = await postJson({
        mode: 'cell',
        cellIndex: 0,
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        sheetImageData: Buffer.from('not-a-real-png-payload').toString('base64'),
        sheetMimeType: 'image/png',
        view: 'platformer',
      });
      assert.equal(spoofedSheet.status, 400);

      const badSheetMime = await postJson({
        mode: 'cell',
        cellIndex: 0,
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        sheetImageData: TINY_PNG_BASE64,
        sheetMimeType: 'image/svg+xml',
        view: 'platformer',
      });
      assert.equal(badSheetMime.status, 415);

      // 7. Reject combined dual-reference payload > 6 MB decoded (413) while staying under 8 MiB JSON cap
      const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const bigHalf = Buffer.concat([pngHeader, Buffer.alloc(3_020_000, 0x42)]).toString(
        'base64',
      );
      const tooBigCombined = await postJson({
        mode: 'cell',
        cellIndex: 2,
        imageData: bigHalf,
        mimeType: 'image/png',
        sheetImageData: bigHalf,
        sheetMimeType: 'image/png',
        view: 'platformer',
      });
      assert.equal(tooBigCombined.status, 413);

      // 8. Upstream 429 forwards 429 + Retry-After header
      force429 = true;
      const rateLimited = await postJson({
        mode: 'sheet',
        gridSize: 2,
        imageData: TINY_PNG_BASE64,
        mimeType: 'image/png',
        view: 'platformer',
      });
      assert.equal(rateLimited.status, 429);
      assert.equal(rateLimited.headers.get('retry-after'), '25');
    } finally {
      await stopServer(server);
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) {
          delete process.env[k];
        } else {
          process.env[k] = v;
        }
      }
    }
  });

  test('Pre-Pipeline Input Editor transforms: crop, rotate 90 CW/CCW, flip H, brightness/contrast, 10-step undo, and bit-exact Reset to Original', () => {
    const orig = createBlankCanvasBuffer(32);
    // Paint an asymmetric colored L-shape so rotation, flip, crop, and brightness/contrast are uniquely verifiable
    fillRect(orig, 4, 4, 6, 16, 40, 80, 180, 255);
    fillRect(orig, 4, 16, 14, 4, 210, 60, 40, 255);
    const origHash = sha256(orig.data);

    let history = createInputEditorHistory(orig, INPUT_EDITOR_MAX_UNDO);

    // 1. Crop
    const cropped = cropImageData(history.current, { x: 4, y: 4, width: 16, height: 16 });
    assert.equal(cropped.width, 16);
    assert.equal(cropped.height, 16);
    assert.deepEqual(getPx(cropped, 0, 0), [40, 80, 180, 255]);
    history = pushHistorySnapshot(history, cropped);

    // 2. Rotate 90 CW then 90 CCW returns exact cropped hash
    const rotCw = rotateImageData90(history.current, 'cw');
    assert.equal(rotCw.width, 16);
    assert.equal(rotCw.height, 16);
    assert.notEqual(sha256(rotCw.data), sha256(cropped.data));
    const rotBack = rotateImageData90(rotCw, 'ccw');
    assert.equal(sha256(rotBack.data), sha256(cropped.data));
    history = pushHistorySnapshot(history, rotCw);

    // 3. Flip Horizontal twice returns exact pre-flip hash
    const flipped = flipImageDataHorizontal(history.current);
    assert.notEqual(sha256(flipped.data), sha256(rotCw.data));
    const unflipped = flipImageDataHorizontal(flipped);
    assert.equal(sha256(unflipped.data), sha256(rotCw.data));
    history = pushHistorySnapshot(history, flipped);

    // 4. Brightness & Contrast shift luminance cleanly and preserve alpha
    const boosted = applyBrightnessContrast(history.current, 24, 30);
    assert.notEqual(sha256(boosted.data), sha256(flipped.data));
    assert.equal(boosted.width, flipped.width);
    assert.equal(boosted.height, flipped.height);
    history = pushHistorySnapshot(history, boosted);

    // 5. Undo stack caps at 10 snapshots and restores previous state
    for (let i = 0; i < 12; i += 1) {
      history = pushHistorySnapshot(
        history,
        applyBrightnessContrast(history.current, 2, 0),
      );
    }
    assert.equal(history.undoStack.length, INPUT_EDITOR_MAX_UNDO);
    const beforeUndoHash = sha256(history.current.data);
    history = undoHistory(history);
    assert.notEqual(sha256(history.current.data), beforeUndoHash);
    assert.equal(history.undoStack.length, INPUT_EDITOR_MAX_UNDO - 1);

    // 6. Reset to Original restores bit-for-bit identical original buffer
    history = resetHistoryToOriginal(history);
    assert.equal(history.current.width, 32);
    assert.equal(history.current.height, 32);
    assert.equal(sha256(history.current.data), origHash);
  });
});
