// Regression tests for the 2026-12-26 delta-audit P1 data-loss findings.
// The client paths (React effects, canvas, IndexedDB) cannot run in Node, so
// the decision logic lives in src/lib/dataLossGuards.ts and is tested here;
// component wiring is covered by source assertions at the bottom.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  AttemptLedger,
  decideEditorFrameLoad,
  debounceMsForPipelineChange,
  enqueueSettledAction,
  isEditorDirty,
  partitionSettledActions,
  pixelBuffersEqual,
  preRunRestoreTarget,
  pushEditorHistory,
} from '../src/lib/dataLossGuards.ts';

function buf(pixels, width = 2, height = 2) {
  const data = new Uint8ClampedArray(width * height * 4);
  pixels.forEach((rgba, i) => data.set(rgba, i * 4));
  return { width, height, data };
}
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const EMPTY = [0, 0, 0, 0];

describe('P1-1: dirty strokes survive displayFrames identity changes', () => {
  const base = {
    hasWorking: true,
    loadedFrameId: 'idle',
    incomingFrameId: 'idle',
    loadedSig: 'idle|url-a',
    incomingSig: 'idle|url-a',
    dirty: true,
    incomingEqualsWorking: false,
  };

  test('identity-only change (action typing, alpha/lit/normals fill) keeps strokes', () => {
    assert.equal(decideEditorFrameLoad(base), 'keep');
  });

  test('own-commit echo keeps working buffer and editor history', () => {
    assert.equal(
      decideEditorFrameLoad({
        ...base,
        incomingSig: 'idle|url-committed',
        dirty: false,
        incomingEqualsWorking: true,
      }),
      'keep',
    );
  });

  test('sprite replaced under dirty strokes keeps them as orphaned, never wipes', () => {
    // App Undo/Redo, generation completing, character switch without discard:
    // same frame id, different pixels, strokes pending.
    assert.equal(
      decideEditorFrameLoad({ ...base, incomingSig: 'idle|url-new-sprite' }),
      'keep-orphaned',
    );
  });

  test('clean editor reloads when pixels change', () => {
    assert.equal(
      decideEditorFrameLoad({
        ...base,
        incomingSig: 'idle|url-b',
        dirty: false,
      }),
      'load',
    );
  });

  test('first load and frame step load; dirty frame step commits first', () => {
    assert.equal(
      decideEditorFrameLoad({ ...base, hasWorking: false, dirty: false }),
      'load',
    );
    assert.equal(
      decideEditorFrameLoad({
        ...base,
        incomingFrameId: 'walk1',
        incomingSig: 'walk1|url-a',
        dirty: false,
      }),
      'load',
    );
    assert.equal(
      decideEditorFrameLoad({
        ...base,
        incomingFrameId: 'walk1',
        incomingSig: 'walk1|url-a',
        dirty: true,
      }),
      'commit-then-load',
    );
  });

  test('action-label-only pipeline change is debounced, frame changes are not', () => {
    assert.ok(
      debounceMsForPipelineChange({
        baseFramesChanged: false,
        debouncedConfigChanged: false,
        actionLabelChanged: true,
      }) > 0,
    );
    assert.equal(
      debounceMsForPipelineChange({
        baseFramesChanged: true,
        debouncedConfigChanged: false,
        actionLabelChanged: true,
      }),
      0,
    );
    assert.equal(
      debounceMsForPipelineChange({
        baseFramesChanged: false,
        debouncedConfigChanged: false,
        actionLabelChanged: false,
      }),
      0,
    );
  });
});

describe('P1-2: dirty flag derived from baseline comparison', () => {
  test('Apply-then-Undo is dirty again (baseline reset on Apply)', () => {
    const original = buf([RED, EMPTY, EMPTY, EMPTY]);
    const applied = buf([BLUE, EMPTY, EMPTY, EMPTY]);
    // After Apply the baseline is the applied pixels; undoing back to the
    // original diverges from that baseline, so the revert is pending work.
    assert.equal(isEditorDirty(applied, applied), false);
    assert.equal(isEditorDirty(original, applied), true);
  });

  test('history-cap rollover cannot mark the editor clean', () => {
    const baseline = buf([EMPTY, EMPTY, EMPTY, EMPTY]);
    let history = [baseline];
    let index = 0;
    for (let i = 1; i <= 40; i += 1) {
      const next = buf([[i, 0, 0, 255], EMPTY, EMPTY, EMPTY]);
      ({ history, index } = pushEditorHistory(history, index, next, 32));
    }
    assert.equal(history.length, 32);
    assert.equal(index, 31);
    // Baseline fell out of history, but dirty is a pixel comparison.
    assert.equal(isEditorDirty(history[index], baseline), true);
    // Undoing to the oldest retained entry is still not the baseline.
    assert.equal(isEditorDirty(history[0], baseline), true);
  });

  test('pushEditorHistory truncates redo tail and respects cap', () => {
    const a = buf([RED, EMPTY, EMPTY, EMPTY]);
    const b = buf([BLUE, EMPTY, EMPTY, EMPTY]);
    const c = buf([EMPTY, BLUE, EMPTY, EMPTY]);
    let state = pushEditorHistory([a], 0, b, 32);
    state = pushEditorHistory(state.history, 0, c, 32);
    assert.deepEqual(state.history, [a, c]);
    assert.equal(state.index, 1);
  });

  test('pixelBuffersEqual handles size and content', () => {
    assert.equal(
      pixelBuffersEqual(buf([RED, EMPTY, EMPTY, EMPTY]), buf([RED, EMPTY, EMPTY, EMPTY])),
      true,
    );
    assert.equal(
      pixelBuffersEqual(buf([RED, EMPTY, EMPTY, EMPTY]), buf([BLUE, EMPTY, EMPTY, EMPTY])),
      false,
    );
    assert.equal(pixelBuffersEqual(buf([RED], 1, 1), buf([RED, EMPTY, EMPTY, EMPTY])), false);
    assert.equal(pixelBuffersEqual(null, buf([RED], 1, 1)), false);
    assert.equal(isEditorDirty(null, buf([RED], 1, 1)), false);
  });
});

describe('P1-3: settled save/export queue identity, dedupe, drop feedback', () => {
  test('double-click Save queues one action, not duplicates', () => {
    let queue = [];
    queue = enqueueSettledAction(queue, { name: 'save', arg: undefined, identity: 7 });
    queue = enqueueSettledAction(queue, { name: 'save', arg: undefined, identity: 7 });
    assert.equal(queue.length, 1);
    // A different intent (overwrite a named project) is not deduped away.
    queue = enqueueSettledAction(queue, { name: 'save', arg: 'proj-1', identity: 7 });
    assert.equal(queue.length, 2);
    // Same intent under a new identity is a new action.
    queue = enqueueSettledAction(queue, { name: 'save', arg: undefined, identity: 8 });
    assert.equal(queue.length, 3);
  });

  test('actions bound to a stale identity are dropped, never run on the new sprite', () => {
    const queue = [
      { name: 'save', arg: 'old-project', identity: 3 },
      { name: 'sheetPng', arg: undefined, identity: 3 },
      { name: 'gif', arg: undefined, identity: 4 },
    ];
    const { ready, dropped } = partitionSettledActions(queue, 4);
    assert.deepEqual(ready.map((a) => a.name), ['gif']);
    assert.deepEqual(dropped.map((a) => a.name), ['save', 'sheetPng']);
  });
});

describe('P1-4: failure restore and cancelled-attempt accounting', () => {
  test('pre-run sprite is the restore target only when it had an image', () => {
    const withImage = { frames: [{ img: true }], rawFrames: {}, gridAdherence: null };
    const empty = { frames: [{ img: false }], rawFrames: {}, gridAdherence: null };
    const hasImage = (f) => f.img;
    assert.equal(preRunRestoreTarget(withImage, hasImage), withImage);
    assert.equal(preRunRestoreTarget(empty, hasImage), null);
    assert.equal(preRunRestoreTarget(null, hasImage), null);
  });

  test('cancelled in-flight calls are recorded once in Last run accounting', () => {
    const ledger = new AttemptLedger();
    ledger.begin(4);
    const idle = ledger.startCall();
    ledger.settleCall(idle, 2); // anchor succeeded with a server retry
    const a = ledger.startCall();
    const b = ledger.startCall();
    const c = ledger.startCall();
    assert.equal(ledger.cancelInFlight(), 3);
    // Late abort rejections must not double-count.
    ledger.settleCall(a, undefined);
    ledger.settleCall(b, undefined);
    ledger.settleCall(c, undefined);
    const summary = ledger.summary();
    assert.equal(summary.logicalCalls, 4);
    assert.equal(summary.upstreamAttempts, 5);
    assert.equal(summary.cancelledAttempts, 3);
  });

  test('failed calls record server-reported attempts; new run resets', () => {
    const ledger = new AttemptLedger();
    ledger.begin(1);
    const call = ledger.startCall();
    ledger.settleCall(call, 3); // 429 after 3 billed attempts
    assert.equal(ledger.summary().upstreamAttempts, 3);
    ledger.begin(2);
    assert.deepEqual(ledger.summary(), {
      logicalCalls: 2,
      upstreamAttempts: 0,
      cancelledAttempts: 0,
    });
    // Cancelling with nothing in flight records nothing.
    assert.equal(ledger.cancelInFlight(), 0);
  });
});

describe('P1 wiring (source assertions for client-only paths)', () => {
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  test('PixelStudio load effect goes through the guard decision', () => {
    const src = read('src/components/PixelStudio.tsx');
    assert.match(src, /decideEditorFrameLoad\(/);
    assert.match(src, /discardPendingEdits/);
    assert.match(src, /isEditorDirty\(/);
  });

  test('App guards character switches and resets behind one confirm path', () => {
    const src = read('src/App.tsx');
    assert.match(src, /confirmDiscardPendingPixelEdits/);
    // Every wipe trigger routes through it.
    for (const trigger of [
      'handleReturnHome',
      'loadExamplePack',
      'handleSelectFile',
      'handleApplySketch',
    ]) {
      const start = src.indexOf(`const ${trigger}`);
      assert.ok(start !== -1, `${trigger} not found`);
      assert.match(
        src.slice(start, start + 700),
        /confirmDiscardPendingPixelEdits/,
        `${trigger} does not guard pending edits`,
      );
    }
  });

  test('generation, pixelize and input-apply bump settled-action identity', () => {
    const gen = read('src/hooks/useSpriteGeneration.ts');
    assert.ok(
      (gen.match(/onSpriteIdentityChange\(\)/g) ?? []).length >= 5,
      'generation paths must bump identity',
    );
    const app = read('src/App.tsx');
    assert.match(app, /handleApplyInputEditor[\s\S]{0,400}bumpWorkspaceIdentity\(\)/);
  });

  test('chaining failure restores pre-run frames like cancel', () => {
    const gen = read('src/hooks/useSpriteGeneration.ts');
    assert.match(gen, /restorePreRunFrames\(\)/);
    // Cancel, sheet failure, chaining failure and regen failure all restore.
    assert.ok((gen.match(/restorePreRunFrames\(\)/g) ?? []).length >= 4);
  });
});
