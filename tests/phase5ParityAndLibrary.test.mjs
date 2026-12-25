import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

import {
  EMPTY_FRAME_HISTORY,
  MAX_FRAME_OFFSET_PX,
  captureFrameEditSnapshot,
  clampFrameOffset,
  nudgeFrameOffset,
  pushFrameHistory,
  redoFrameHistory,
  resetFrameOffset,
  resolveExportPlan,
  resolveStagePlaybackFrames,
  toggleFrameEnabled,
  undoFrameHistory,
  updateFrameManualEdit,
} from '../src/lib/frameStore.ts';
import {
  createPixelBuffer,
  processFrameItemsBuffers,
} from '../src/lib/pixelPipeline.ts';
import {
  MAX_SAVED_PROJECTS,
  createMemoryProjectStorage,
  createProjectLibrary,
  hydrateProjectToWorkspace,
  serializeWorkspaceToProject,
} from '../src/lib/projectLibrary.ts';
import { getPoseManifest } from '../src/lib/sheet2x2.ts';
import { DEFAULT_PIPELINE_CONFIG } from '../src/types.ts';

function sha256(bytes) {
  return crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

function makeSolidPixelSprite(size, rect, rgba) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      if (x < 0 || x >= size || y < 0 || y >= size) continue;
      const off = (y * size + x) * 4;
      data[off] = rgba[0];
      data[off + 1] = rgba[1];
      data[off + 2] = rgba[2];
      data[off + 3] = rgba[3];
    }
  }
  return createPixelBuffer(data, size, size);
}

function makeManifestFrameItems(gridSize, size = 32) {
  const manifest = getPoseManifest(gridSize);
  return manifest.map((cell, idx) => {
    const img = makeSolidPixelSprite(
      size,
      { x: 10, y: 10, w: 6, h: 12 },
      [200, (40 + idx * 12) % 255, 60, 255],
    );
    return {
      id: `frame-${cell.key}`,
      index: idx,
      key: cell.key,
      role: cell.role,
      label: cell.defaultLabel,
      enabled: true,
      gridSize,
      grounded: cell.grounded,
      offsetX: 0,
      offsetY: 0,
      raw: {
        base64: Buffer.from([idx, gridSize]).toString('base64'),
        mimeType: 'image/png',
        width: size,
        height: size,
      },
      normalized: {
        url: `data:image/png;base64,${Buffer.from([idx, gridSize]).toString('base64')}`,
        width: size,
        height: size,
        image: null,
        imageData: img,
        isPixelArt: false,
      },
      processed: null,
      normal: null,
      alpha: null,
      manualEdit: null,
    };
  });
}

test('Phase 5: per-frame offset clamping, nudge, reset, and live pipeline shift (1x & Raw) with (0,0) parity', () => {
  assert.equal(clampFrameOffset(999), MAX_FRAME_OFFSET_PX);
  assert.equal(clampFrameOffset(-999), -MAX_FRAME_OFFSET_PX);
  assert.equal(clampFrameOffset(Number.NaN), 0);

  const baseFrames = makeManifestFrameItems(2, 32);
  const pixelConfig = {
    ...DEFAULT_PIPELINE_CONFIG,
    enabled: true,
    resolution: 32,
    pivotNormalize: false,
    binaryAlpha: true,
    cleanOrphans: false,
    outlineMode: 'none',
    ditherMode: 'none',
    paletteId: 'auto',
    autoColorCount: 8,
  };

  // Baseline (0, 0) hash
  const baselineRes = processFrameItemsBuffers(baseFrames, pixelConfig);
  const idleBaselineHash = sha256(baselineRes.framesById['frame-idle'].data);

  // Nudge idle by (+3, -2)
  const nudgedFrames = nudgeFrameOffset(baseFrames, 'frame-idle', 3, -2);
  assert.equal(nudgedFrames[0].offsetX, 3);
  assert.equal(nudgedFrames[0].offsetY, -2);
  assert.equal(nudgedFrames[1].offsetX, 0);

  // 1x Pixel Mode shifts pixels deterministically by (+3, -2)
  const nudgedPixelRes = processFrameItemsBuffers(nudgedFrames, pixelConfig);
  const idleShifted = nudgedPixelRes.framesById['frame-idle'];
  assert.notEqual(sha256(idleShifted.data), idleBaselineHash);
  // Original top-left pixel was at (10, 10); after (+3, -2) it is at (13, 8)
  const oldSpotAlpha = idleShifted.data[(10 * 32 + 10) * 4 + 3];
  const newSpotAlpha = idleShifted.data[(8 * 32 + 13) * 4 + 3];
  assert.equal(oldSpotAlpha, 0, 'original top-left pixel vacated after shift');
  assert.equal(newSpotAlpha, 255, 'pixel moved to exact (+3, -2) target');

  // Raw Mode also honors per-frame nudge offsets
  const rawConfig = { ...pixelConfig, enabled: false };
  const nudgedRawRes = processFrameItemsBuffers(nudgedFrames, rawConfig);
  const idleRawShifted = nudgedRawRes.framesById['frame-idle'];
  assert.equal(idleRawShifted.data[(10 * 32 + 10) * 4 + 3], 0);
  assert.equal(idleRawShifted.data[(8 * 32 + 13) * 4 + 3], 255);

  // Resetting offset back to (0, 0) restores bit-identical SHA-256 hash
  const resetFrames = resetFrameOffset(nudgedFrames, 'frame-idle');
  const restoredRes = processFrameItemsBuffers(resetFrames, pixelConfig);
  assert.equal(
    sha256(restoredRes.framesById['frame-idle'].data),
    idleBaselineHash,
    'resetting offset restores bit-identical Phase 1-4 output hash',
  );
});

test('Phase 5: Undo/Redo history tracks frame toggles, nudge offsets, and manual edits cleanly', () => {
  let frames = makeManifestFrameItems(3, 16);
  let history = EMPTY_FRAME_HISTORY;

  const commit = (mutator) => {
    const snap = captureFrameEditSnapshot(frames);
    const next = mutator(frames);
    if (next !== frames) {
      history = pushFrameHistory(history, snap);
      frames = next;
    }
  };

  // Step 1: disable walk2
  commit((f) => toggleFrameEnabled(f, 'frame-walk2'));
  assert.equal(frames.find((x) => x.id === 'frame-walk2')?.enabled, false);
  assert.equal(history.past.length, 1);

  // Step 2: nudge jump frame by (-2, +4)
  commit((f) => nudgeFrameOffset(f, 'frame-jump', -2, 4));
  assert.equal(frames.find((x) => x.id === 'frame-jump')?.offsetX, -2);
  assert.equal(frames.find((x) => x.id === 'frame-jump')?.offsetY, 4);
  assert.equal(history.past.length, 2);

  // Step 3: apply manual 1x pixel edit to idle
  const manual = makeSolidPixelSprite(16, { x: 2, y: 2, w: 3, h: 3 }, [10, 200, 30, 255]);
  commit((f) => updateFrameManualEdit(f, 'frame-idle', manual));
  assert.ok(frames.find((x) => x.id === 'frame-idle')?.manualEdit);
  assert.equal(history.past.length, 3);

  // Undo 3 -> clears manualEdit
  let res = undoFrameHistory(frames, history);
  assert.ok(res);
  frames = res.frames;
  history = res.history;
  assert.equal(frames.find((x) => x.id === 'frame-idle')?.manualEdit, null);
  assert.equal(history.future.length, 1);

  // Undo 2 -> restores jump offset to (0, 0)
  res = undoFrameHistory(frames, history);
  assert.ok(res);
  frames = res.frames;
  history = res.history;
  assert.equal(frames.find((x) => x.id === 'frame-jump')?.offsetX, 0);
  assert.equal(frames.find((x) => x.id === 'frame-jump')?.offsetY, 0);
  assert.equal(history.future.length, 2);

  // Redo -> reapplies jump offset (-2, +4)
  res = redoFrameHistory(frames, history);
  assert.ok(res);
  frames = res.frames;
  history = res.history;
  assert.equal(frames.find((x) => x.id === 'frame-jump')?.offsetX, -2);
  assert.equal(frames.find((x) => x.id === 'frame-jump')?.offsetY, 4);
  assert.equal(history.future.length, 1);

  // New mutation clears redo stack
  commit((f) => nudgeFrameOffset(f, 'frame-idle', 1, 0));
  assert.equal(history.future.length, 0);
  assert.equal(frames.find((x) => x.id === 'frame-idle')?.offsetX, 1);
});

test('Phase 5: full 3x3 and 4x4 stage playback resolution & tag filtering parity', () => {
  // 3x3 (9 frames)
  const frames3 = makeManifestFrameItems(3, 32);
  const stage3 = resolveStagePlaybackFrames(frames3);
  assert.equal(stage3.idleCycle.length, 1);
  assert.deepEqual(
    stage3.walkCycle.map((f) => f.key),
    ['walk1', 'walk2', 'walk3', 'walk4'],
  );
  assert.equal(stage3.hasJumpArc, true);
  assert.equal(stage3.jumpFrame?.key, 'jump');
  assert.equal(stage3.fallFrame?.key, 'fall');
  assert.equal(stage3.landFrame?.key, 'land');
  assert.equal(stage3.hasRunFrames, false);
  assert.equal(stage3.hasHurtFrame, false);
  assert.equal(stage3.hasVictoryFrame, false);

  const plan3 = resolveExportPlan(frames3, 'Cheer');
  assert.deepEqual(
    plan3.animations.map((a) => a.name),
    ['idle', 'walk', 'jump', 'action'],
  );

  // 4x4 (16 frames)
  const frames4 = makeManifestFrameItems(4, 32);
  const stage4 = resolveStagePlaybackFrames(frames4);
  assert.deepEqual(
    stage4.idleCycle.map((f) => f.key),
    ['idle1', 'idle2'],
  );
  assert.deepEqual(
    stage4.walkCycle.map((f) => f.key),
    ['walk1', 'walk2', 'walk3', 'walk4'],
  );
  assert.deepEqual(
    stage4.runCycle.map((f) => f.key),
    ['run1', 'run2', 'run3', 'run4'],
  );
  assert.equal(stage4.hasRunFrames, true);
  assert.equal(stage4.hasJumpArc, true);
  assert.equal(stage4.hasHurtFrame, true);
  assert.equal(stage4.hasVictoryFrame, true);
  assert.equal(stage4.hurtFrame?.key, 'hurt');
  assert.equal(stage4.victoryFrame?.key, 'victory');

  const plan4 = resolveExportPlan(frames4, 'Slash');
  assert.deepEqual(
    plan4.animations.map((a) => a.name),
    ['idle', 'walk', 'run', 'jump', 'hurt', 'action', 'victory'],
  );

  // Disabling all run frames gracefully disables hasRunFrames & omits run tag
  let noRun = frames4;
  for (const key of ['frame-run1', 'frame-run2', 'frame-run3', 'frame-run4']) {
    noRun = toggleFrameEnabled(noRun, key);
  }
  const stageNoRun = resolveStagePlaybackFrames(noRun);
  assert.equal(stageNoRun.hasRunFrames, false);
  assert.deepEqual(
    stageNoRun.runCycle.map((f) => f.key),
    ['walk1', 'walk2', 'walk3', 'walk4'],
  );
  const planNoRun = resolveExportPlan(noRun, 'Slash');
  assert.equal(
    planNoRun.animations.some((a) => a.name === 'run'),
    false,
  );
});

test('Phase 5: Local Project Library serializes, saves, lists, hydrates, caps, and deletes 4x4 projects', async () => {
  const adapter = createMemoryProjectStorage();
  const library = createProjectLibrary(adapter);

  let frames4 = makeManifestFrameItems(4, 16);
  frames4 = toggleFrameEnabled(frames4, 'frame-hurt');
  frames4 = nudgeFrameOffset(frames4, 'frame-run2', 4, -3);
  const manualEdit = makeSolidPixelSprite(16, { x: 1, y: 1, w: 2, h: 2 }, [255, 0, 128, 255]);
  frames4 = updateFrameManualEdit(frames4, 'frame-idle1', manualEdit);

  const fakeManualDataUrl = 'data:image/png;base64,FAKE_MANUAL_EDIT';

  const project = serializeWorkspaceToProject({
    name: 'Mecha Beetle 4x4',
    savedAt: 1_700_000_000_000,
    source: {
      name: 'Mecha Beetle 4x4',
      previewUrl: 'data:image/png;base64,SRC_PREVIEW',
      base64: 'SRC_PREVIEW',
      mimeType: 'image/png',
    },
    view: 'platformer',
    gridSize: 4,
    actionLabel: 'Dash',
    fps: 12,
    exportScale: 4,
    generationMode: 'sheet-2x2',
    pipelineConfig: { ...DEFAULT_PIPELINE_CONFIG, enabled: true, resolution: 32 },
    frames: frames4,
    serializeImageData: () => fakeManualDataUrl,
  });

  assert.equal(project.gridSize, 4);
  assert.equal(project.frameCount, 16);
  assert.equal(project.enabledFrameCount, 15);
  assert.equal(project.fps, 12);

  const afterSave = await library.saveProject(project);
  assert.equal(afterSave.length, 1);
  assert.equal(afterSave[0].id, project.id);

  // Hydrate back into live workspace frames
  const hydrated = await hydrateProjectToWorkspace(afterSave[0], {
    loadImage: async () => null,
    decodeManualEdit: async (url) =>
      url === fakeManualDataUrl ? manualEdit : null,
  });
  assert.equal(hydrated.frames.length, 16);
  assert.equal(hydrated.frames.find((f) => f.key === 'hurt')?.enabled, false);
  assert.equal(hydrated.frames.find((f) => f.key === 'run2')?.offsetX, 4);
  assert.equal(hydrated.frames.find((f) => f.key === 'run2')?.offsetY, -3);
  assert.ok(hydrated.frames.find((f) => f.key === 'idle1')?.manualEdit);
  assert.ok(hydrated.rawFrames.run2?.base64);

  // Enforce MAX_SAVED_PROJECTS bounded cap (oldest pruned first)
  for (let i = 1; i <= MAX_SAVED_PROJECTS + 3; i += 1) {
    await library.saveProject({
      ...project,
      id: `proj_cap_${i}`,
      name: `Sprite ${i}`,
      savedAt: 1_700_000_000_000 + i * 1000,
    });
  }
  const capped = await library.listProjects();
  assert.equal(capped.length, MAX_SAVED_PROJECTS);
  assert.equal(capped[0].id, `proj_cap_${MAX_SAVED_PROJECTS + 3}`);
  assert.equal(
    capped.some((p) => p.id === project.id),
    false,
    'oldest project pruned once MAX_SAVED_PROJECTS is exceeded',
  );

  // Delete removes project cleanly
  const afterDelete = await library.deleteProject(capped[0].id);
  assert.equal(afterDelete.length, MAX_SAVED_PROJECTS - 1);
  assert.equal(
    afterDelete.some((p) => p.id === capped[0].id),
    false,
  );
});

test('Every save and export in App applies unsaved Pixel Studio strokes first', () => {
  const app = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const wired = [
    ...app.matchAll(
      /(onDownload\w+|onQuickSaveProject|onSaveCurrent)=\{([\s\S]*?)\}\n/g,
    ),
  ];
  assert.equal(wired.length, 14, 'save and export props found in App.tsx');
  for (const [, prop, handler] of wired) {
    assert.match(handler, /runWithLatestEdits\('/, `${prop} skips unapplied strokes`);
  }
  assert.match(
    app,
    /const runWithLatestEdits[^\n]*\n\s*commitPendingPixelEdits\(\);\n\s*runWhenSettled\(/,
  );
});
