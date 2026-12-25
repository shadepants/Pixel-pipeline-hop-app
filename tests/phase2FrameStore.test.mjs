import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createServer } from 'vite';

function sha256(bytes) {
  return crypto
    .createHash('sha256')
    .update(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    .digest('hex');
}

function makeRichFixtureFrame(
  createPixelBuffer,
  { size = 64, shiftX = 0, topY = 10, bottomY = 56, edgeAlpha = 140 } = {},
) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = topY; y <= bottomY; y += 1) {
    for (let x = 14 + shiftX; x <= 48 + shiftX; x += 1) {
      if (x < 0 || x >= size || y < 0 || y >= size) continue;
      const off = (y * size + x) * 4;
      const isEdge =
        y === topY ||
        y === bottomY ||
        x === 14 + shiftX ||
        x === 48 + shiftX;
      data[off] = (x * 4 + y * 2) % 256;
      data[off + 1] = (y * 3 + 40) % 256;
      data[off + 2] = ((x + y) * 5) % 256;
      data[off + 3] = isEdge ? edgeAlpha : 255;
    }
  }
  return createPixelBuffer(data, size, size);
}

describe('Phase 2: Dynamic Frame Store, Frame Debugger, FPS & Parity', () => {
  let viteServer;
  let frameStoreMod;
  let pipelineMod;
  let exportersMod;
  let atlasMod;
  let typesMod;

  before(async () => {
    viteServer = await createServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'custom',
      logLevel: 'silent',
    });
    frameStoreMod = await viteServer.ssrLoadModule('/src/lib/frameStore.ts');
    pipelineMod = await viteServer.ssrLoadModule('/src/lib/pixelPipeline.ts');
    exportersMod = await viteServer.ssrLoadModule('/src/lib/engineExporters.ts');
    atlasMod = await viteServer.ssrLoadModule('/src/lib/atlas.ts');
    typesMod = await viteServer.ssrLoadModule('/src/types.ts');
  });

  after(async () => {
    await viteServer?.close();
  });

  test('Parity: SpriteFrameItem[] store produces identical RGBA buffer SHA-256 hashes and QA metrics as legacy 4-frame map, and supports N>4 frames', () => {
    const { createPixelBuffer, processFramesBuffers, processFrameItemsBuffers } =
      pipelineMod;
    const { createFrameItemsFromBuffers } = frameStoreMod;
    const { packSheetRgbaBuffer } = exportersMod;
    const { DEFAULT_PIPELINE_CONFIG, FRAME_ORDER } = typesMod;

    const fixtureMap = {
      idle: makeRichFixtureFrame(createPixelBuffer, { shiftX: 0 }),
      walk1: makeRichFixtureFrame(createPixelBuffer, { shiftX: -2 }),
      walk2: makeRichFixtureFrame(createPixelBuffer, { shiftX: 2 }),
      jump: makeRichFixtureFrame(createPixelBuffer, { shiftX: 0, topY: 6, bottomY: 50 }),
    };

    const config = {
      ...DEFAULT_PIPELINE_CONFIG,
      enabled: true,
      resolution: 32,
      binaryAlpha: true,
      alphaThreshold: 128,
      pivotNormalize: true,
    };

    const legacyOut = processFramesBuffers(fixtureMap, config);
    const items = createFrameItemsFromBuffers(fixtureMap, 'Jump');
    const dynamicOut = processFrameItemsBuffers(items, config);

    assert.equal(dynamicOut.qa.status, legacyOut.qa.status);
    assert.equal(dynamicOut.qa.status, 'pass');
    assert.equal(dynamicOut.qa.fringePixels, legacyOut.qa.fringePixels);
    assert.equal(dynamicOut.qa.uniqueColors, legacyOut.qa.uniqueColors);
    assert.equal(dynamicOut.qa.footJitterPx, legacyOut.qa.footJitterPx);
    assert.equal(dynamicOut.qa.frameCount, 4);

    for (const key of FRAME_ORDER) {
      const legacyBuf = legacyOut.frames[key];
      const item = dynamicOut.items.find((f) => f.key === key);
      assert.ok(legacyBuf && item?.processed?.imageData);
      assert.equal(
        sha256(item.processed.imageData.data),
        sha256(legacyBuf.data),
        `Frame ${key} RGBA hash drifted between legacy map and SpriteFrameItem[] store`,
      );
    }

    const legacySheet4x = packSheetRgbaBuffer(legacyOut.frames, {
      baseFrameSize: 32,
      scale: 4,
    });
    const dynamicSheet4x = packSheetRgbaBuffer(dynamicOut.items, {
      baseFrameSize: 32,
      scale: 4,
    });
    assert.equal(dynamicSheet4x.width, 512);
    assert.equal(dynamicSheet4x.height, 128);
    assert.equal(sha256(dynamicSheet4x.data), sha256(legacySheet4x.data));

    // N-frame extensibility check (6 frames in dynamic store without changing generation)
    const sixFrames = [
      ...items,
      {
        id: 'walk3',
        index: 4,
        key: 'walk3',
        role: 'walk',
        label: 'Walk 3',
        enabled: true,
        normalized: {
          imageData: makeRichFixtureFrame(createPixelBuffer, { shiftX: -1 }),
          width: 64,
          height: 64,
          isPixelArt: false,
        },
        manualEdit: null,
      },
      {
        id: 'custom_6',
        index: 5,
        key: 'custom_6',
        role: 'custom',
        label: 'Pose 6',
        enabled: true,
        normalized: {
          imageData: makeRichFixtureFrame(createPixelBuffer, { shiftX: 1 }),
          width: 64,
          height: 64,
          isPixelArt: false,
        },
        manualEdit: null,
      },
    ];
    const sixOut = processFrameItemsBuffers(sixFrames, config);
    assert.equal(sixOut.items.length, 6);
    assert.equal(sixOut.qa.frameCount, 6);
    const sixSheet1x = packSheetRgbaBuffer(sixOut.items, {
      baseFrameSize: 32,
      scale: 1,
    });
    assert.equal(sixSheet1x.width, 32 * 6);
    assert.equal(sixSheet1x.height, 32);
  });

  test('Store: enable/disable logic, last-frame guard, export exclusion, tag remapping, and clean omission of disabled tags', () => {
    const {
      createFrameItemsFromBuffers,
      toggleFrameEnabled,
      setFrameEnabled,
      isFrameLastEnabled,
      canDisableFrame,
      getEnabledFrames,
      resolveStagePlaybackFrames,
    } = frameStoreMod;
    const { createPixelBuffer, processFrameItemsBuffers } = pipelineMod;
    const {
      packSheetRgbaBuffer,
      buildAsepriteJson,
      buildGodotSpriteFramesTres,
    } = exportersMod;
    const { packAtlasMetadata } = atlasMod;
    const { DEFAULT_PIPELINE_CONFIG } = typesMod;

    const fixtureMap = {
      idle: makeRichFixtureFrame(createPixelBuffer, { shiftX: 0 }),
      walk1: makeRichFixtureFrame(createPixelBuffer, { shiftX: -2 }),
      walk2: makeRichFixtureFrame(createPixelBuffer, { shiftX: 2 }),
      jump: makeRichFixtureFrame(createPixelBuffer, { shiftX: 0, topY: 6, bottomY: 50 }),
    };

    const { items: baseItems } = processFrameItemsBuffers(
      createFrameItemsFromBuffers(fixtureMap, 'Jump'),
      { ...DEFAULT_PIPELINE_CONFIG, enabled: true, resolution: 32 },
    );

    // 1. Last-frame guard: disable 3 frames, 4th frame must remain locked/enabled
    let state = toggleFrameEnabled(baseItems, 'walk1');
    state = toggleFrameEnabled(state, 'walk2');
    state = toggleFrameEnabled(state, 'jump');
    assert.equal(getEnabledFrames(state).length, 1);
    assert.equal(isFrameLastEnabled(state, 'idle'), true);
    assert.equal(canDisableFrame(state, 'idle'), false);

    // Attempting to disable last enabled frame is a no-op
    const blockedToggle = toggleFrameEnabled(state, 'idle');
    assert.equal(getEnabledFrames(blockedToggle).length, 1);
    assert.equal(blockedToggle.find((f) => f.id === 'idle').enabled, true);

    const blockedSet = setFrameEnabled(state, 'idle', false);
    assert.equal(getEnabledFrames(blockedSet).length, 1);
    assert.equal(blockedSet.find((f) => f.id === 'idle').enabled, true);

    // Stage playback still resolves safely with only 1 frame enabled
    const singleFallback = resolveStagePlaybackFrames(state);
    assert.equal(singleFallback.enabled.length, 1);
    assert.equal(singleFallback.idleFrame.id, 'idle');
    assert.equal(singleFallback.walkCycle[0].id, 'idle');
    assert.equal(singleFallback.actionFrame.id, 'idle');

    // 2. Disable 1 frame (jump — the only frame of the jump tag):
    //    sheet shrinks to 3x, jump tag cleanly omitted, remaining indices valid
    const withoutJump = setFrameEnabled(baseItems, 'jump', false);
    const sheetNoJump = packSheetRgbaBuffer(withoutJump, {
      baseFrameSize: 32,
      scale: 4,
    });
    assert.equal(sheetNoJump.width, 32 * 4 * 3);
    assert.equal(sheetNoJump.height, 32 * 4);

    const asepriteNoJump = buildAsepriteJson({
      character: 'Teacup Crab',
      view: 'side',
      actionLabel: 'Jump',
      frameSize: 32,
      scale: 4,
      fps: 8,
      frames: withoutJump,
    });
    assert.equal(asepriteNoJump.meta.size.w, 384);
    assert.equal(asepriteNoJump.meta.size.h, 128);
    assert.deepEqual(
      asepriteNoJump.meta.frameTags.map((t) => t.name),
      ['idle', 'walk'],
    );
    for (const tag of asepriteNoJump.meta.frameTags) {
      assert.ok(tag.from >= 0 && tag.from <= tag.to);
      assert.ok(tag.to < Object.keys(asepriteNoJump.frames).length);
    }

    const godotNoJump = buildGodotSpriteFramesTres({
      character: 'Teacup Crab',
      actionLabel: 'Jump',
      frameSize: 32,
      scale: 4,
      fps: 8,
      frames: withoutJump,
    });
    assert.ok(godotNoJump.includes('load_steps=5'));
    assert.ok(!godotNoJump.includes('"name": &"jump"'));
    assert.ok(godotNoJump.includes('"name": &"idle"'));
    assert.ok(godotNoJump.includes('"name": &"walk"'));

    const atlasNoJump = packAtlasMetadata({
      character: 'Teacup Crab',
      view: 'side',
      actionLabel: 'Jump',
      frameSize: 128,
      fps: 8,
      frames: withoutJump,
    });
    assert.deepEqual(Object.keys(atlasNoJump.frames), ['idle', 'walk1', 'walk2']);
    assert.equal(atlasNoJump.animations.jump, undefined);
    assert.deepEqual(atlasNoJump.animations.walk, ['walk1', 'idle', 'walk2', 'idle']);

    // 3. Disable idle (the only frame of the idle tag):
    //    idle tag omitted, walk remapped to [walk1, walk2], jump at remapped x=256 (index 2),
    //    and Test Stage safely falls back without crashing
    const withoutIdle = setFrameEnabled(baseItems, 'idle', false);
    const asepriteNoIdle = buildAsepriteJson({
      character: 'Teacup Crab',
      view: 'side',
      actionLabel: 'Jump',
      frameSize: 32,
      scale: 4,
      fps: 8,
      frames: withoutIdle,
    });
    assert.deepEqual(
      asepriteNoIdle.meta.frameTags.map((t) => t.name),
      ['walk', 'jump'],
    );
    const asepriteNoIdleFrames = Object.values(asepriteNoIdle.frames);
    const walkTagNoIdle = asepriteNoIdle.meta.frameTags.find((t) => t.name === 'walk');
    const jumpTagNoIdle = asepriteNoIdle.meta.frameTags.find((t) => t.name === 'jump');
    assert.equal(walkTagNoIdle.from, 0);
    assert.equal(walkTagNoIdle.to, 1);
    assert.equal(jumpTagNoIdle.from, 2);
    assert.equal(jumpTagNoIdle.to, 2);
    assert.equal(asepriteNoIdleFrames[0].frame.x, 0);
    assert.equal(asepriteNoIdleFrames[1].frame.x, 128);
    assert.equal(asepriteNoIdleFrames[2].frame.x, 256);

    const atlasNoIdle = packAtlasMetadata({
      character: 'Teacup Crab',
      view: 'side',
      actionLabel: 'Jump',
      frameSize: 128,
      fps: 8,
      frames: withoutIdle,
    });
    assert.equal(atlasNoIdle.animations.idle, undefined);
    assert.deepEqual(atlasNoIdle.animations.walk, ['walk1', 'walk2']);
    assert.deepEqual(atlasNoIdle.animations.jump, ['jump']);
    assert.equal(atlasNoIdle.frames.walk1.frame.x, 0);
    assert.equal(atlasNoIdle.frames.walk2.frame.x, 128);
    assert.equal(atlasNoIdle.frames.jump.frame.x, 256);

    const stageNoIdle = resolveStagePlaybackFrames(withoutIdle);
    assert.equal(stageNoIdle.idleFrame.id, 'walk1');
    assert.deepEqual(
      stageNoIdle.walkCycle.map((f) => f.id),
      ['walk1', 'walk2'],
    );
    assert.equal(stageNoIdle.actionFrame.id, 'jump');

    // 4. Disable both walk frames -> walk tag cleanly omitted (no empty or inverted range)
    const withoutWalk = setFrameEnabled(
      setFrameEnabled(baseItems, 'walk1', false),
      'walk2',
      false,
    );
    const asepriteNoWalk = buildAsepriteJson({
      character: 'Teacup Crab',
      view: 'side',
      actionLabel: 'Jump',
      frameSize: 32,
      scale: 1,
      fps: 8,
      frames: withoutWalk,
    });
    assert.deepEqual(
      asepriteNoWalk.meta.frameTags.map((t) => t.name),
      ['idle', 'jump'],
    );
  });

  test('FPS: drives Aseprite duration=round(1000/fps) ms, Godot speed=fps, and PixiJS meta.frameRate=fps (structure only; no PixiJS parser imported)', () => {
    const { buildAsepriteJson, buildGodotSpriteFramesTres } = exportersMod;
    const { packAtlasMetadata } = atlasMod;

    for (const fps of [4, 8, 12, 15, 24]) {
      const expectedMs = Math.round(1000 / fps);

      const aseprite = buildAsepriteJson({
        character: 'Teacup Crab',
        view: 'side',
        actionLabel: 'Jump',
        frameSize: 32,
        scale: 4,
        fps,
      });
      const entries = Object.values(aseprite.frames);
      assert.ok(entries.length > 0);
      for (const entry of entries) {
        assert.equal(
          entry.duration,
          expectedMs,
          `Expected Aseprite duration ${expectedMs}ms at ${fps} FPS, got ${entry.duration}`,
        );
      }

      const tres = buildGodotSpriteFramesTres({
        character: 'Teacup Crab',
        actionLabel: 'Jump',
        frameSize: 32,
        scale: 4,
        fps,
      });
      const speedMatches = Array.from(tres.matchAll(/"speed": ([0-9.]+)/g));
      assert.equal(speedMatches.length, 3);
      for (const m of speedMatches) {
        assert.equal(Number(m[1]), fps);
      }

      const atlas = packAtlasMetadata({
        character: 'Teacup Crab',
        view: 'side',
        actionLabel: 'Jump',
        frameSize: 128,
        fps,
      });
      assert.equal(atlas.meta.frameRate, fps);
      assert.equal(atlas.meta.scale, '1');
      assert.equal(atlas.meta.format, 'RGBA8888');
      assert.ok(atlas.frames.idle && atlas.animations.walk.length === 4);
    }
  });

  test('Alpha halo cleanup toggle shares applyBinaryAlphaPass and alphaThreshold (fringePixels === 0 when ON)', () => {
    const {
      createPixelBuffer,
      processFrameItemsBuffers,
      applyBinaryAlphaPass,
    } = pipelineMod;
    const { createFrameItemsFromBuffers } = frameStoreMod;
    const { DEFAULT_PIPELINE_CONFIG } = typesMod;

    const fringeFixtures = {
      idle: makeRichFixtureFrame(createPixelBuffer, { shiftX: 0, edgeAlpha: 140 }),
      walk1: makeRichFixtureFrame(createPixelBuffer, { shiftX: -2, edgeAlpha: 140 }),
      walk2: makeRichFixtureFrame(createPixelBuffer, { shiftX: 2, edgeAlpha: 140 }),
      jump: makeRichFixtureFrame(createPixelBuffer, { shiftX: 0, edgeAlpha: 140 }),
    };

    const items = createFrameItemsFromBuffers(fringeFixtures, 'Jump');

    // OFF: semi-transparent edge pixels survive -> fringePixels > 0
    const offRes = processFrameItemsBuffers(items, {
      ...DEFAULT_PIPELINE_CONFIG,
      enabled: true,
      resolution: 32,
      binaryAlpha: false,
      alphaThreshold: 128,
      cleanOrphans: false,
      outlineMode: 'none',
    });
    assert.ok(
      offRes.qa.fringePixels > 0,
      `Expected semi-transparent fringe pixels when binaryAlpha is OFF, got ${offRes.qa.fringePixels}`,
    );

    // ON: runs through applyBinaryAlphaPass -> fringePixels === 0
    const onRes = processFrameItemsBuffers(items, {
      ...DEFAULT_PIPELINE_CONFIG,
      enabled: true,
      resolution: 32,
      binaryAlpha: true,
      alphaThreshold: 128,
      cleanOrphans: false,
      outlineMode: 'none',
    });
    assert.equal(onRes.qa.fringePixels, 0);

    // Verify threshold behavior matches calling applyBinaryAlphaPass directly
    const directLow = applyBinaryAlphaPass(fringeFixtures.idle, 128);
    const directHigh = applyBinaryAlphaPass(fringeFixtures.idle, 200);
    let opaqueLow = 0;
    let opaqueHigh = 0;
    for (let i = 3; i < directLow.data.length; i += 4) {
      assert.ok(directLow.data[i] === 0 || directLow.data[i] === 255);
      assert.ok(directHigh.data[i] === 0 || directHigh.data[i] === 255);
      if (directLow.data[i] === 255) opaqueLow += 1;
      if (directHigh.data[i] === 255) opaqueHigh += 1;
    }
    assert.ok(
      opaqueLow > opaqueHigh,
      'Higher alphaThreshold should trim 140-alpha fringe pixels in shared applyBinaryAlphaPass',
    );
  });

  test('Bottom-center pivot normalization toggle: OFF preserves raw unshifted jitter & center pivot, ON restores 0px deterministic alignment', () => {
    const { createPixelBuffer, processFrameItemsBuffers } = pipelineMod;
    const { createFrameItemsFromBuffers } = frameStoreMod;
    const { packAtlasMetadata } = atlasMod;
    const { DEFAULT_PIPELINE_CONFIG } = typesMod;

    // Grounded walk1 shifted upward by 8px at 64x64 -> 4px vertical drift at 32x32
    const driftedFixtures = {
      idle: makeRichFixtureFrame(createPixelBuffer, { topY: 12, bottomY: 56, edgeAlpha: 255 }),
      walk1: makeRichFixtureFrame(createPixelBuffer, { topY: 4, bottomY: 48, edgeAlpha: 255 }),
      walk2: makeRichFixtureFrame(createPixelBuffer, { topY: 12, bottomY: 56, edgeAlpha: 255 }),
      jump: makeRichFixtureFrame(createPixelBuffer, { topY: 6, bottomY: 46, edgeAlpha: 255 }),
    };

    const items = createFrameItemsFromBuffers(driftedFixtures, 'Jump');
    const baseCfg = {
      ...DEFAULT_PIPELINE_CONFIG,
      enabled: true,
      resolution: 32,
      binaryAlpha: true,
      alphaThreshold: 128,
      cleanOrphans: false,
      outlineMode: 'none',
    };

    const pivotOff = processFrameItemsBuffers(items, {
      ...baseCfg,
      pivotNormalize: false,
    });
    assert.ok(
      pivotOff.qa.footJitterPx >= 3,
      `Expected measurable foot jitter when pivotNormalize is OFF, got ${pivotOff.qa.footJitterPx}`,
    );

    const pivotOn = processFrameItemsBuffers(items, {
      ...baseCfg,
      pivotNormalize: true,
    });
    assert.equal(pivotOn.qa.footJitterPx, 0);

    // Toggling back ON produces identical deterministic RGBA buffers
    const pivotOnAgain = processFrameItemsBuffers(items, {
      ...baseCfg,
      pivotNormalize: true,
    });
    for (let i = 0; i < pivotOn.items.length; i += 1) {
      assert.equal(
        sha256(pivotOn.items[i].processed.imageData.data),
        sha256(pivotOnAgain.items[i].processed.imageData.data),
      );
    }

    const atlasOff = packAtlasMetadata({
      character: 'Teacup Crab',
      view: 'side',
      actionLabel: 'Jump',
      frameSize: 32,
      pivotNormalize: false,
      frames: pivotOff.items,
    });
    assert.equal(atlasOff.frames.idle.pivot.y, 0.5);

    const atlasOn = packAtlasMetadata({
      character: 'Teacup Crab',
      view: 'side',
      actionLabel: 'Jump',
      frameSize: 32,
      pivotNormalize: true,
      frames: pivotOn.items,
    });
    assert.ok(atlasOn.frames.idle.pivot.y > 0.8);
  });

  test('Pixel edits cleared by a resolution change come back with Undo', () => {
    const {
      captureFrameEditSnapshot,
      clearAllManualEdits,
      createFrameItemsFromBuffers,
      EMPTY_FRAME_HISTORY,
      pushFrameHistory,
      undoFrameHistory,
      updateFrameManualEdit,
    } = frameStoreMod;
    const { createPixelBuffer, processFrameItemsBuffers } = pipelineMod;

    const base = createFrameItemsFromBuffers([
      { key: 'idle', imageData: makeRichFixtureFrame(createPixelBuffer) },
    ]);
    const edit = createPixelBuffer(
      new Uint8ClampedArray(32 * 32 * 4).fill(255),
      32,
      32,
    );
    const edited = updateFrameManualEdit(base, base[0].id, edit);
    const history = pushFrameHistory(
      EMPTY_FRAME_HISTORY,
      captureFrameEditSnapshot(edited),
    );
    const cleared = clearAllManualEdits(edited);
    assert.equal(cleared[0].manualEdit, null);

    const undone = undoFrameHistory(cleared, history);
    assert.deepEqual([...undone.frames[0].manualEdit.data], [...edit.data]);

    const run = (resolution) =>
      processFrameItemsBuffers(undone.frames, {
        ...typesMod.DEFAULT_PIPELINE_CONFIG,
        enabled: true,
        resolution,
      }).framesById[base[0].id];
    assert.deepEqual([...run(32).data], [...edit.data]);
    // An edit made at another size must never be stamped onto this one.
    assert.equal(run(48).width, 48);
    assert.notDeepEqual([...run(48).data].slice(0, 4), [255, 255, 255, 255]);
  });
});
