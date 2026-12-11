import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createServer } from 'vite';

function sha256(bytes) {
  return crypto.createHash('sha256').update(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)).digest('hex');
}

function makeBlankFrame(createPixelBuffer, size = 32) {
  return createPixelBuffer(new Uint8ClampedArray(size * size * 4), size, size);
}

function makeSpriteFrame(
  createPixelBuffer,
  {
    size = 32,
    bottomY = 28,
    topY = 6,
    leftX = 8,
    rightX = 23,
    palette = [
      [26, 28, 44],
      [201, 59, 30],
      [255, 205, 117],
      [167, 240, 112],
    ],
    alpha = 255,
  } = {},
) {
  const data = new Uint8ClampedArray(size * size * 4);
  let idx = 0;
  for (let y = topY; y <= bottomY; y += 1) {
    for (let x = leftX; x <= rightX; x += 1) {
      const off = (y * size + x) * 4;
      const color = palette[idx % palette.length];
      data[off] = color[0];
      data[off + 1] = color[1];
      data[off + 2] = color[2];
      data[off + 3] = alpha;
      idx += 1;
    }
  }
  return createPixelBuffer(data, size, size);
}

function makeOpaqueWhiteFlattenedFrame(createPixelBuffer, size = 32) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 253;
    data[i + 2] = 249;
    data[i + 3] = 255;
  }
  // Draw a small colored sprite in the middle over opaque white
  for (let y = 10; y <= 22; y += 1) {
    for (let x = 10; x <= 22; x += 1) {
      const off = (y * size + x) * 4;
      data[off] = 201;
      data[off + 1] = 59;
      data[off + 2] = 30;
      data[off + 3] = 255;
    }
  }
  return createPixelBuffer(data, size, size);
}

function makeRichSourceFrame(createPixelBuffer, size = 64, shiftX = 0) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 10; y <= 56; y += 1) {
    for (let x = 14 + shiftX; x <= 48 + shiftX; x += 1) {
      if (x < 0 || x >= size) continue;
      const off = (y * size + x) * 4;
      const isEdge = y === 10 || y === 56 || x === 14 + shiftX || x === 48 + shiftX;
      data[off] = (x * 4 + y * 2) % 256;
      data[off + 1] = (y * 3 + 40) % 256;
      data[off + 2] = ((x + y) * 5) % 256;
      // Put semi-transparent anti-aliased fringe along outer edge
      data[off + 3] = isEdge ? 140 : 255;
    }
  }
  return createPixelBuffer(data, size, size);
}

describe('Pixel Pipeline deterministic modules', () => {
  let viteServer;
  let oklabMod;
  let exportersMod;
  let atlasMod;
  let pipelineMod;
  let normalMapMod;
  let typesMod;
  let catalogMod;

  before(async () => {
    viteServer = await createServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'custom',
      logLevel: 'silent',
    });
    oklabMod = await viteServer.ssrLoadModule('/src/lib/oklab.ts');
    exportersMod = await viteServer.ssrLoadModule('/src/lib/engineExporters.ts');
    atlasMod = await viteServer.ssrLoadModule('/src/lib/atlas.ts');
    pipelineMod = await viteServer.ssrLoadModule('/src/lib/pixelPipeline.ts');
    normalMapMod = await viteServer.ssrLoadModule('/src/lib/normalMap.ts');
    typesMod = await viteServer.ssrLoadModule('/src/types.ts');
    catalogMod = await viteServer.ssrLoadModule('/src/data/pixelToolsCatalog.ts');
  });

  after(async () => {
    await viteServer?.close();
  });

  test('OKLab round-trip preserves sRGB colors within 1 channel unit', () => {
    const { rgbToOklab, oklabToRgb } = oklabMod;
    const samples = [
      { r: 0, g: 0, b: 0 },
      { r: 255, g: 255, b: 255 },
      { r: 201, g: 59, b: 30 },
      { r: 43, g: 107, b: 127 },
      { r: 167, g: 240, b: 112 },
    ];
    for (const s of samples) {
      const lab = rgbToOklab(s.r, s.g, s.b);
      const back = oklabToRgb(lab.L, lab.a, lab.b);
      assert.ok(Math.abs(back.r - s.r) <= 1);
      assert.ok(Math.abs(back.g - s.g) <= 1);
      assert.ok(Math.abs(back.b - s.b) <= 1);
    }
  });

  test('palette parser expands 3-digit #RGB to #RRGGBB, parses .hex/.gpl, and counts unparseable lines', () => {
    const {
      parsePaletteText,
      parsePaletteTextDetailed,
      serializeHexPalette,
      serializeGplPalette,
    } = oklabMod;

    const mixedInput = [
      '#f0a',
      'abc',
      '#1a1c2c',
      '5d275d',
      '#B13E53',
      '#b13e53',
      'not-a-color',
      '#12345',
      '999 10 20 InvalidRGB',
      '; valid semicolon comment',
      '// valid slash comment',
    ].join('\n');

    const detailed = parsePaletteTextDetailed(mixedInput);
    assert.deepEqual(detailed.colors, [
      '#FF00AA',
      '#AABBCC',
      '#1A1C2C',
      '#5D275D',
      '#B13E53',
    ]);
    assert.equal(detailed.ignoredLines, 3);
    assert.deepEqual(parsePaletteText(mixedInput), detailed.colors);

    const gplInput = serializeGplPalette('Cascade Test', ['#181A1F', '#74A662', '#C94A38', '#FF8000']);
    assert.ok(gplInput.startsWith('GIMP Palette'));
    const gplDetailed = parsePaletteTextDetailed(gplInput);
    assert.deepEqual(gplDetailed.colors, ['#181A1F', '#74A662', '#C94A38', '#FF8000']);
    assert.equal(gplDetailed.ignoredLines, 0);

    const hexOut = serializeHexPalette(['#181A1F', '#74A662']);
    assert.equal(hexOut, '181a1f\n74a662\n');
  });

  test('extractSharedOklabPalette produces deterministic bounded color sets', () => {
    const { extractSharedOklabPalette } = oklabMod;
    const samples = [];
    for (let i = 0; i < 40; i += 1) {
      samples.push({ r: 25, g: 30, b: 40 });
      samples.push({ r: 220, g: 70, b: 50 });
      samples.push({ r: 110, g: 190, b: 95 });
      samples.push({ r: 240, g: 235, b: 220 });
    }
    const pal = extractSharedOklabPalette(samples, 4);
    assert.equal(pal.length, 4);
    const palAgain = extractSharedOklabPalette(samples, 4);
    assert.deepEqual(
      pal.map((p) => p.hex),
      palAgain.map((p) => p.hex),
    );
  });

  test('QA gate 1x mode (palette cap 16): all-empty FAIL, 1 empty + 3 valid FAIL, fringe FAIL, 3px jitter FAIL, 200 colors FAIL, clean 16-color PASS', () => {
    const { createPixelBuffer, evaluatePipelineQa, createErrorQaReport } = pipelineMod;

    // 1. All-empty sheet -> FAIL
    const allEmpty = evaluatePipelineQa(
      {
        idle: makeBlankFrame(createPixelBuffer, 32),
        walk1: makeBlankFrame(createPixelBuffer, 32),
        walk2: makeBlankFrame(createPixelBuffer, 32),
        jump: makeBlankFrame(createPixelBuffer, 32),
      },
      true,
      { paletteCap: 16 },
    );
    assert.equal(allEmpty.status, 'fail');
    assert.deepEqual(allEmpty.emptyFrames, ['idle', 'walk1', 'walk2', 'jump']);
    assert.ok(allEmpty.failedConditions.some((c) => c.includes('empty')));

    // 2. 1 empty frame + 3 valid frames -> FAIL
    const oneEmpty = evaluatePipelineQa(
      {
        idle: makeSpriteFrame(createPixelBuffer, { bottomY: 28 }),
        walk1: makeSpriteFrame(createPixelBuffer, { bottomY: 28 }),
        walk2: makeBlankFrame(createPixelBuffer, 32),
        jump: makeSpriteFrame(createPixelBuffer, { bottomY: 22 }),
      },
      true,
      { paletteCap: 16 },
    );
    assert.equal(oneEmpty.status, 'fail');
    assert.deepEqual(oneEmpty.emptyFrames, ['walk2']);
    assert.ok(oneEmpty.failedConditions.some((c) => c.includes('walk2')));

    // 3. Single semi-transparent fringe pixel (even when fringePercent rounds to 0.0%) -> FAIL
    const bigCleanFrame = makeSpriteFrame(createPixelBuffer, {
      size: 64,
      topY: 4,
      bottomY: 60,
      leftX: 4,
      rightX: 60,
    });
    // Inject exactly 1 pixel with alpha=128 out of 57*57 = 3249 visible pixels (0.03% -> rounds to 0.0%)
    const fringeOff = (4 * 64 + 4) * 4;
    bigCleanFrame.data[fringeOff + 3] = 128;
    const singleFringeQa = evaluatePipelineQa(
      {
        idle: bigCleanFrame,
        walk1: makeSpriteFrame(createPixelBuffer, { size: 64, topY: 4, bottomY: 60, leftX: 4, rightX: 60 }),
        walk2: makeSpriteFrame(createPixelBuffer, { size: 64, topY: 4, bottomY: 60, leftX: 4, rightX: 60 }),
        jump: makeSpriteFrame(createPixelBuffer, { size: 64, topY: 2, bottomY: 54, leftX: 4, rightX: 60 }),
      },
      true,
      { paletteCap: 16 },
    );
    assert.equal(singleFringeQa.fringePixels, 1);
    assert.equal(singleFringeQa.fringePercent, 0);
    assert.equal(singleFringeQa.status, 'fail');
    assert.ok(singleFringeQa.failedConditions.some((c) => c.includes('fringe')));

    // 4. Foot jitter 3px across grounded frames -> FAIL
    const jitterFail = evaluatePipelineQa(
      {
        idle: makeSpriteFrame(createPixelBuffer, { bottomY: 28 }),
        walk1: makeSpriteFrame(createPixelBuffer, { bottomY: 25 }),
        walk2: makeSpriteFrame(createPixelBuffer, { bottomY: 28 }),
        jump: makeSpriteFrame(createPixelBuffer, { bottomY: 18 }),
      },
      true,
      { paletteCap: 16 },
    );
    assert.equal(jitterFail.footJitterPx, 3);
    assert.equal(jitterFail.status, 'fail');
    assert.ok(jitterFail.failedConditions.some((c) => c.includes('3px')));

    // 5. 200 unique colors exceeding palette cap 16 -> FAIL
    const palette200 = Array.from({ length: 200 }, (_, i) => [
      (i * 37) % 256,
      (i * 73 + 19) % 256,
      (i * 113 + 53) % 256,
    ]);
    const colorOverflow = evaluatePipelineQa(
      {
        idle: makeSpriteFrame(createPixelBuffer, { bottomY: 28, palette: palette200 }),
        walk1: makeSpriteFrame(createPixelBuffer, { bottomY: 28, palette: palette200 }),
        walk2: makeSpriteFrame(createPixelBuffer, { bottomY: 28, palette: palette200 }),
        jump: makeSpriteFrame(createPixelBuffer, { bottomY: 22, palette: palette200 }),
      },
      true,
      { paletteCap: 16 },
    );
    assert.equal(colorOverflow.uniqueColors, 200);
    assert.equal(colorOverflow.status, 'fail');
    assert.ok(colorOverflow.failedConditions.some((c) => c.includes('200')));

    // 6. Clean 16-color binary-alpha sheet with <=1px jitter -> PASS
    const palette16 = Array.from({ length: 16 }, (_, i) => [
      (i * 17) % 256,
      (i * 31 + 20) % 256,
      (i * 47 + 40) % 256,
    ]);
    const cleanPass = evaluatePipelineQa(
      {
        idle: makeSpriteFrame(createPixelBuffer, { bottomY: 28, palette: palette16 }),
        walk1: makeSpriteFrame(createPixelBuffer, { bottomY: 29, palette: palette16 }),
        walk2: makeSpriteFrame(createPixelBuffer, { bottomY: 28, palette: palette16 }),
        jump: makeSpriteFrame(createPixelBuffer, { bottomY: 20, palette: palette16 }),
      },
      true,
      { paletteCap: 16 },
    );
    assert.equal(cleanPass.status, 'pass');
    assert.equal(cleanPass.fringePixels, 0);
    assert.equal(cleanPass.uniqueColors, 16);
    assert.equal(cleanPass.footJitterPx, 1);
    assert.deepEqual(cleanPass.failedConditions, []);

    // 7. Error report clears metrics and sets status='error'
    const errQa = createErrorQaReport('Decode failed');
    assert.equal(errQa.status, 'error');
    assert.equal(errQa.frameCount, 0);
    assert.equal(errQa.errorMessage, 'Decode failed');
  });

  test('QA gate Raw mode: valid soft-alpha sheet is RAW, empty frame FAILs, white-flattened 0%-transparent-border FAILs', () => {
    const { createPixelBuffer, evaluatePipelineQa } = pipelineMod;

    // Soft-alpha raw frame with transparent borders -> RAW (not FAIL)
    const rawSoft = makeRichSourceFrame(createPixelBuffer, 64, 0);
    const rawOk = evaluatePipelineQa(
      {
        idle: rawSoft,
        walk1: rawSoft,
        walk2: rawSoft,
        jump: rawSoft,
      },
      false,
    );
    assert.equal(rawOk.status, 'raw');
    assert.ok(rawOk.fringePixels > 0);
    assert.ok(rawOk.borderTransparentRatio > 0.9);
    assert.deepEqual(rawOk.failedConditions, []);

    // Raw mode with 1 empty frame -> FAIL
    const rawOneEmpty = evaluatePipelineQa(
      {
        idle: rawSoft,
        walk1: makeBlankFrame(createPixelBuffer, 64),
        walk2: rawSoft,
        jump: rawSoft,
      },
      false,
    );
    assert.equal(rawOneEmpty.status, 'fail');
    assert.deepEqual(rawOneEmpty.emptyFrames, ['walk1']);

    // Raw mode with white-flattened opaque border (0% transparent border pixels) -> FAIL
    const whiteFlat = makeOpaqueWhiteFlattenedFrame(createPixelBuffer, 32);
    const rawWhiteFail = evaluatePipelineQa(
      {
        idle: whiteFlat,
        walk1: whiteFlat,
        walk2: whiteFlat,
        jump: whiteFlat,
      },
      false,
    );
    assert.equal(rawWhiteFail.status, 'fail');
    assert.equal(rawWhiteFail.borderTransparentRatio, 0);
    assert.ok(
      rawWhiteFail.failedConditions.some((c) => c.includes('0% transparent border')),
    );
  });

  test('Determinism, strict binary alpha, and non-white-flattened packed RGBA export', () => {
    const { createPixelBuffer, processFramesBuffers } = pipelineMod;
    const { packSheetRgbaBuffer } = exportersMod;
    const { generatePixelNormalMap } = normalMapMod;
    const { DEFAULT_PIPELINE_CONFIG, FRAME_ORDER } = typesMod;

    const inputFrames = {
      idle: makeRichSourceFrame(createPixelBuffer, 64, 0),
      walk1: makeRichSourceFrame(createPixelBuffer, 64, -2),
      walk2: makeRichSourceFrame(createPixelBuffer, 64, 2),
      jump: makeRichSourceFrame(createPixelBuffer, 64, 0),
    };

    const config = {
      ...DEFAULT_PIPELINE_CONFIG,
      enabled: true,
      resolution: 32,
      recoveryMethod: 'shared-mesh',
      binaryAlpha: true,
      alphaThreshold: 128,
      cleanOrphans: true,
      paletteId: 'auto',
      autoColorCount: 16,
      ditherMode: 'bayer2',
      ditherStrength: 0.35,
      outlineMode: 'tinted',
    };

    const run1 = processFramesBuffers(inputFrames, config);
    const run2 = processFramesBuffers(inputFrames, config);

    assert.equal(run1.qa.status, 'pass');
    assert.equal(run2.qa.status, 'pass');

    for (const key of FRAME_ORDER) {
      const f1 = run1.frames[key];
      const f2 = run2.frames[key];
      assert.ok(f1 && f2);
      // Determinism: SHA-256 of raw RGBA Uint8ClampedArray buffers must be identical
      assert.equal(sha256(f1.data), sha256(f2.data));

      // Binary alpha invariant: every single pixel alpha must be strictly 0 or 255
      for (let i = 3; i < f1.data.length; i += 4) {
        const a = f1.data[i];
        assert.ok(
          a === 0 || a === 255,
          `Expected binary alpha (0 or 255) on frame ${key}, got ${a}`,
        );
      }

      // Normal map preserves binary alpha too
      const norm = generatePixelNormalMap(f1, {
        bevelDepth: config.normalBevel,
        surfaceDetail: config.normalDetail,
        invertY: config.normalInvertY,
      });
      assert.equal(norm.width, 32);
      assert.equal(norm.height, 32);
      assert.equal(norm.data[3], 0);
    }

    // Exported packed sheet buffer retains transparent pixels (not white-flattened)
    const packed1x = packSheetRgbaBuffer(run1.frames, { baseFrameSize: 32, scale: 1 });
    assert.equal(packed1x.width, 128);
    assert.equal(packed1x.height, 32);
    // Top-left corner pixel (0,0) must remain fully transparent (alpha === 0)
    assert.equal(packed1x.data[3], 0);

    const packed4x = packSheetRgbaBuffer(run1.frames, { baseFrameSize: 32, scale: 4 });
    assert.equal(packed4x.width, 512);
    assert.equal(packed4x.height, 128);
    let transparentCount = 0;
    let opaqueCount = 0;
    for (let i = 3; i < packed4x.data.length; i += 4) {
      if (packed4x.data[i] === 0) transparentCount += 1;
      else if (packed4x.data[i] === 255) opaqueCount += 1;
      else assert.fail(`Unexpected semi-transparent pixel in packed export: alpha=${packed4x.data[i]}`);
    }
    assert.ok(transparentCount > 0, 'Packed sheet must retain transparent pixels');
    assert.ok(opaqueCount > 0, 'Packed sheet must contain opaque sprite pixels');
  });

  test('buildGodotSpriteFramesTres, buildAsepriteJson, and packAtlasMetadata agree on scale, rects, and walk sequence', () => {
    const { buildGodotSpriteFramesTres, buildAsepriteJson } = exportersMod;
    const { packAtlasMetadata } = atlasMod;

    for (const scale of [1, 4]) {
      const frameSize = 32;
      const cellSize = frameSize * scale;
      const expectedSheetW = cellSize * 4;
      const expectedSheetH = cellSize;

      const tres = buildGodotSpriteFramesTres({
        character: 'Lantern Frog',
        actionLabel: 'Jump',
        frameSize,
        scale,
      });
      assert.ok(tres.includes('[gd_resource type="SpriteFrames" load_steps=6 format=3]'));
      assert.ok(tres.includes(`region = Rect2(0, 0, ${cellSize}, ${cellSize})`));
      assert.ok(tres.includes(`region = Rect2(${cellSize * 3}, 0, ${cellSize}, ${cellSize})`));

      const aseprite = buildAsepriteJson({
        character: 'Lantern Frog',
        view: 'isometric',
        actionLabel: 'Jump',
        frameSize,
        scale,
      });

      // Strict meta.scale === "1" and rects match actual exported PNG dimensions
      assert.equal(aseprite.meta.scale, '1');
      assert.equal(aseprite.meta.size.w, expectedSheetW);
      assert.equal(aseprite.meta.size.h, expectedSheetH);

      const frameEntries = Object.values(aseprite.frames);
      for (const entry of frameEntries) {
        assert.equal(entry.frame.w, cellSize);
        assert.equal(entry.frame.h, cellSize);
        assert.equal(entry.sourceSize.w, cellSize);
        assert.equal(entry.sourceSize.h, cellSize);
        assert.ok(entry.frame.x >= 0 && entry.frame.x + entry.frame.w <= expectedSheetW);
      }

      // Decode walk sequence from all 3 exporters and prove exact identity
      const slotByX = (x) => ['idle', 'walk1', 'walk2', 'jump'][x / cellSize];

      const walkTag = aseprite.meta.frameTags.find((t) => t.name === 'walk');
      assert.ok(walkTag);
      assert.equal(walkTag.direction, 'forward');
      const asepriteWalkSeq = [];
      for (let i = walkTag.from; i <= walkTag.to; i += 1) {
        asepriteWalkSeq.push(slotByX(frameEntries[i].frame.x));
      }

      const godotWalkMatch = tres.match(/"frames": \[([^\]]*)\],\s*"loop": true,\s*"name": &"walk"/);
      assert.ok(godotWalkMatch);
      const godotWalkSeq = Array.from(
        godotWalkMatch[1].matchAll(/SubResource\("AtlasTexture_(\w+)"\)/g),
      ).map((m) => (m[1] === 'action' ? 'jump' : m[1]));

      const atlas = packAtlasMetadata({
        character: 'Lantern Frog',
        view: 'isometric',
        actionLabel: 'Jump',
        frameSize: cellSize,
      });
      const pixiWalkSeq = atlas.animations.walk;

      assert.deepEqual(asepriteWalkSeq, ['walk1', 'idle', 'walk2', 'idle']);
      assert.deepEqual(godotWalkSeq, ['walk1', 'idle', 'walk2', 'idle']);
      assert.deepEqual(pixiWalkSeq, ['walk1', 'idle', 'walk2', 'idle']);
    }
  });

  test('Master v2 catalog flags BRIA RMBG-2.0 and FLUX 9B as non-commercial traps and keeps CPU spine tools runnable', () => {
    const { PIXEL_TOOLS_CATALOG, GRID_RECOVERY_BENCHMARKS } = catalogMod;
    const bria = PIXEL_TOOLS_CATALOG.find((t) => t.id === 'bria-rmbg-nc');
    assert.equal(bria.commercialStatus, 'non-commercial');
    const ppa = PIXEL_TOOLS_CATALOG.find((t) => t.id === 'proper-pixel-art');
    assert.equal(ppa.cpuRunnable, true);
    assert.equal(ppa.commercialStatus, 'safe');
    const snapperBench = GRID_RECOVERY_BENCHMARKS.find((b) =>
      b.tool.includes('Sprite Fusion'),
    );
    assert.ok(snapperBench.warning.includes('91.0%'));
  });
});
