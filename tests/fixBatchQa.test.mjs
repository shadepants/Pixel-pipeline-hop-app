// Regression tests for the 2026-12-18 P0/P1 audit fix batch, section B
// (items 7-9: QA/export empty-slot unification, QA false-pass classes,
// regen scale check on raw candidate).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { canDisableFrame, setFrameEnabled } from '../src/lib/frameStore.ts';
import {
  createPixelBuffer,
  evaluateFrameEntriesQa,
  processFrameItemsBuffers,
} from '../src/lib/pixelPipeline.ts';
import { evaluateRegenScaleCheck } from '../src/lib/sheet2x2.ts';
import { DEFAULT_PIPELINE_CONFIG } from '../src/types.ts';

function frame(size, paint) {
  const data = new Uint8ClampedArray(size * size * 4);
  paint(data, size);
  return createPixelBuffer(data, size, size);
}
function rect(data, size, x0, y0, x1, y1, [r, g, b], a = 255) {
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const o = (y * size + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    }
  }
}
/** Clean sprite: small silhouette, transparent border, few colours. */
const cleanSprite = (size = 32) =>
  frame(size, (d, s) => rect(d, s, 10, 8, 21, 27, [200, 40, 40]));
const entry = (key, imageData, role = 'grounded') => ({ key, role, imageData });

describe('Fix batch B item 7: missing slots fail QA', () => {
  test('enabled-empty slot is a named QA FAIL, not excluded', () => {
    const qa = evaluateFrameEntriesQa(
      [entry('idle', cleanSprite()), entry('walk1', null)],
      true,
      { paletteCap: 16 },
    );
    assert.equal(qa.status, 'fail');
    assert.equal(qa.frameCount, 2);
    assert.deepEqual(qa.emptyFrames, ['walk1']);
    assert.ok(qa.failedConditions.some((c) => c.includes('Missing') && c.includes('walk1')));
  });

  test('processFrameItemsBuffers: 1 loaded + 1 enabled-empty fails (was PASS frameCount 1)', () => {
    const items = [
      {
        id: 'f0', index: 0, key: 'idle', role: 'grounded', label: 'Idle',
        enabled: true,
        normalized: { url: '', width: 32, height: 32, imageData: cleanSprite() },
      },
      {
        id: 'f1', index: 1, key: 'walk1', role: 'grounded', label: 'Walk 1',
        enabled: true, normalized: null, raw: null,
      },
    ];
    const config = { ...DEFAULT_PIPELINE_CONFIG, enabled: true, resolution: 32 };
    const out = processFrameItemsBuffers(items, config);
    assert.equal(out.qa.status, 'fail');
    assert.ok(out.qa.failedConditions.some((c) => c.includes('walk1')));
  });

  test('last-enabled guard counts enabled+loaded, not just enabled', () => {
    const frames = [
      {
        id: 'f0', index: 0, key: 'idle', role: 'grounded', label: 'Idle',
        enabled: true, raw: { base64: 'x', mimeType: 'image/png' },
      },
      {
        id: 'f1', index: 1, key: 'walk1', role: 'grounded', label: 'Walk 1',
        enabled: true, raw: null, normalized: null,
      },
    ];
    assert.equal(canDisableFrame(frames, 'idle'), false);
    assert.equal(setFrameEnabled(frames, 'idle', false)[0].enabled, true);
    // Disabling the empty slot itself is fine.
    assert.equal(canDisableFrame(frames, 'walk1'), true);
    assert.equal(setFrameEnabled(frames, 'walk1', false)[1].enabled, false);
  });
});

describe('Fix batch B item 8: QA false-pass classes', () => {
  test('8a opaque block inset by 1px transparent border FAILs', () => {
    const inset = frame(32, (d, s) => rect(d, s, 1, 1, 30, 30, [240, 240, 240]));
    const qa = evaluateFrameEntriesQa([entry('idle', inset)], true, { paletteCap: 16 });
    assert.equal(qa.status, 'fail');
    assert.ok(qa.failedConditions.some((c) => c.includes('opaque')));
  });

  test('8a mostly-opaque border FAILs; clean sprite still PASSes', () => {
    const clipped = frame(32, (d, s) => rect(d, s, 0, 0, 31, 27, [200, 40, 40]));
    const qa = evaluateFrameEntriesQa([entry('idle', clipped)], true, { paletteCap: 16 });
    assert.equal(qa.status, 'fail');
    assert.ok(qa.failedConditions.some((c) => c.includes('transparent border')));
    const ok = evaluateFrameEntriesQa([entry('idle', cleanSprite())], true, { paletteCap: 16 });
    assert.equal(ok.status, 'pass');
  });

  test('8b palette none with >48 colours is warn, not pass', () => {
    const many = frame(32, (d, s) => {
      let i = 0;
      for (let y = 8; y <= 27; y += 1) {
        for (let x = 10; x <= 21; x += 1) {
          const o = (y * s + x) * 4;
          d[o] = (i * 37) % 256;
          d[o + 1] = (i * 91) % 256;
          d[o + 2] = (i * 53) % 256;
          d[o + 3] = 255;
          i += 1;
        }
      }
    });
    const qa = evaluateFrameEntriesQa([entry('idle', many)], true, { paletteCap: null });
    assert.ok(qa.uniqueColors > 48);
    assert.equal(qa.status, 'warn');
    assert.ok(qa.warnings.some((w) => w.includes('no palette locked')));
    const few = evaluateFrameEntriesQa([entry('idle', cleanSprite())], true, { paletteCap: null });
    assert.equal(few.status, 'pass');
  });

  test('8c palette membership gated, not just colour count', () => {
    const offPalette = frame(32, (d, s) => rect(d, s, 10, 8, 21, 27, [1, 2, 3]));
    const qa = evaluateFrameEntriesQa([entry('idle', offPalette)], true, {
      paletteCap: 16,
      paletteColors: ['#c82828', '#1a1c2c'],
    });
    assert.equal(qa.status, 'fail');
    assert.ok(qa.failedConditions.some((c) => c.includes('not in the locked palette')));
    const onPalette = evaluateFrameEntriesQa([entry('idle', cleanSprite())], true, {
      paletteCap: 16,
      paletteColors: ['#c82828'],
    });
    assert.equal(onPalette.status, 'pass');
  });

  test('8d mixed and non-square frame sizes FAIL', () => {
    const mixed = evaluateFrameEntriesQa(
      [entry('idle', cleanSprite(32)), entry('walk1', cleanSprite(64))],
      true,
      { paletteCap: 16 },
    );
    assert.equal(mixed.status, 'fail');
    assert.ok(mixed.failedConditions.some((c) => c.includes('Mixed frame sizes')));

    const wide = (() => {
      const w = 64;
      const h = 32;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 8; y <= 27; y += 1) {
        for (let x = 20; x <= 43; x += 1) {
          const o = (y * w + x) * 4;
          data[o] = 200;
          data[o + 3] = 255;
        }
      }
      return createPixelBuffer(data, w, h);
    })();
    const nonSquare = evaluateFrameEntriesQa([entry('idle', wide)], true, { paletteCap: 16 });
    assert.equal(nonSquare.status, 'fail');
    assert.ok(nonSquare.failedConditions.some((c) => c.includes('Non-square')));
  });
});

describe('Fix batch B item 9: regen scale check on raw candidate', () => {
  const cell = (size, bboxH) =>
    frame(size, (d, s) => rect(d, s, Math.floor(s / 4), s - bboxH, Math.floor(s / 2), s - 1, [200, 40, 40]));

  test('raw candidate at 50% relative scale warns (ratio, not raw px)', () => {
    // Existing normalized cells: bbox 128 of 256 (50%).
    const existing = [cell(256, 128), cell(256, 128), cell(256, 128)];
    // Raw candidate 1024 frame, bbox 256 (25%) = half scale. Raw-px
    // comparison would say +100%; pre-normalized would say ~0%.
    const half = evaluateRegenScaleCheck(cell(1024, 256), existing);
    assert.equal(half.deltaPct, -50);
    assert.ok(half.warning && half.warning.includes('-50%'));
    // Same relative scale: bbox 512 of 1024 (50%) -> no warning.
    const same = evaluateRegenScaleCheck(cell(1024, 512), existing);
    assert.equal(same.deltaPct, 0);
    assert.equal(same.warning, null);
  });
});
