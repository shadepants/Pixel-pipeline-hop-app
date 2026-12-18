// Regression tests for the 2026-12-18 P0/P1 audit fix batch, section C
// (items 10-11: export honesty/format, determinism routing). Canvas
// colour-space pinning is verified by source scan (no DOM in Node).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { packAtlasMetadata } from '../src/lib/atlas.ts';
import {
  buildAsepriteJson,
  packSheetRgbaBuffer,
  scaleRgbaBufferNearest,
} from '../src/lib/engineExporters.ts';
import { resolveGifFrameOrder } from '../src/lib/frameStore.ts';
import { createPixelBuffer } from '../src/lib/pixelPipeline.ts';

function spriteBuffer(size, footY, [r, g, b] = [200, 40, 40], alpha = 255) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 4; y <= footY; y += 1) {
    for (let x = 8; x <= size - 9; x += 1) {
      const o = (y * size + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = alpha;
    }
  }
  return createPixelBuffer(data, size, size);
}
function item(key, role, index, imageData, enabled = true) {
  return {
    id: `f${index}`,
    index,
    key,
    role,
    label: key,
    enabled,
    processed: imageData
      ? { url: '', width: imageData.width, height: imageData.height, imageData }
      : null,
    normalized: null,
    raw: null,
  };
}
const fourFrames = () => [
  item('idle', 'idle', 0, spriteBuffer(32, 27)),
  item('walk1', 'walk1', 1, spriteBuffer(32, 27, [40, 200, 40])),
  item('walk2', 'walk2', 2, spriteBuffer(32, 27, [40, 40, 200])),
  item('jump', 'action', 3, spriteBuffer(32, 20)),
];

describe('Fix batch C item 10: export format/honesty', () => {
  test('10a Aseprite frames is an array; tag indices address it directly', () => {
    const json = buildAsepriteJson({
      character: 'Test',
      view: 'platformer',
      frameSize: 32,
      frames: fourFrames(),
    });
    assert.ok(Array.isArray(json.frames));
    assert.equal(json.meta.scale, '1');
    for (const tag of json.meta.frameTags) {
      assert.ok(tag.from >= 0 && tag.to < json.frames.length, tag.name);
      assert.ok(tag.to >= tag.from, tag.name);
    }
    const walk = json.meta.frameTags.find((t) => t.name === 'walk');
    assert.ok(walk);
    // Duplicate idle entries preserved in walk timeline.
    const walkEntries = json.frames.slice(walk.from, walk.to + 1);
    assert.equal(walkEntries.length, 4);
    assert.equal(walkEntries[1].frame.x, walkEntries[3].frame.x);
    assert.ok(json.frames.every((f) => typeof f.filename === 'string'));
    // No Pixi animations in the Aseprite file (labelling honesty).
    assert.equal(json.animations, undefined);
  });

  test('10b ExportCard labels distinguish Aseprite vs PixiJS atlas', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/components/ExportCard.tsx'),
      'utf8',
    );
    assert.ok(!src.includes('Aseprite / PixiJS'));
    assert.ok(src.includes('Export Aseprite JSON'));
    assert.ok(src.includes('Export PixiJS Atlas JSON'));
    assert.ok(src.includes('res://assets/sprites/'));
  });

  test('10c atlas pivot measured from actual frame foot line', () => {
    const frames = fourFrames();
    const atlas = packAtlasMetadata({
      character: 'Test',
      view: 'platformer',
      frameSize: 32,
      frames,
      pivotNormalize: true,
    });
    // idle foot at y=27 of 32 -> pivot (27+1)/32 = 0.875, not 240/256.
    assert.equal(atlas.frames.idle.pivot.y, 0.875);
    assert.equal(atlas.frames.idle.anchor.y, 0.875);
    // jump foot higher -> smaller pivot.
    const jumpKey = Object.keys(atlas.frames).find((k) => k !== 'idle' && !k.startsWith('walk'));
    assert.ok(atlas.frames[jumpKey].pivot.y < 0.875);
    // pivotNormalize OFF keeps explicit centre pivot.
    const centred = packAtlasMetadata({
      character: 'Test',
      view: 'platformer',
      frameSize: 32,
      frames,
      pivotNormalize: false,
    });
    assert.equal(centred.frames.idle.pivot.y, 0.5);
  });

  test('10d GIF order is walk cycle with duplicated idle', () => {
    const order = resolveGifFrameOrder(fourFrames()).map((f) => f.key);
    assert.deepEqual(order, ['walk1', 'idle', 'walk2', 'idle']);
    // Disabled walk frame excluded, cycle remapped.
    const frames = fourFrames();
    frames[2].enabled = false;
    assert.deepEqual(
      resolveGifFrameOrder(frames).map((f) => f.key),
      ['walk1', 'idle'],
    );
  });

  test('10e legacy packer leaves missing slot blank, no idle duplication', () => {
    const idle = spriteBuffer(32, 27);
    const packed = packSheetRgbaBuffer(
      { idle },
      { baseFrameSize: 32, scale: 1 },
    );
    assert.equal(packed.width, 128);
    // Cell 0 has pixels; cells 1-3 fully transparent.
    const cellHasPixels = (cell) => {
      for (let y = 0; y < 32; y += 1) {
        for (let x = 0; x < 32; x += 1) {
          if (packed.data[(y * packed.width + cell * 32 + x) * 4 + 3] > 0) return true;
        }
      }
      return false;
    };
    assert.equal(cellHasPixels(0), true);
    assert.equal(cellHasPixels(1), false);
    assert.equal(cellHasPixels(2), false);
    assert.equal(cellHasPixels(3), false);
  });
});

describe('Fix batch C item 11: determinism routing', () => {
  test('pure-buffer parity incl. low-alpha pixels (no premultiply loss)', () => {
    const src = spriteBuffer(32, 27, [10, 200, 90], 37);
    const scaled = scaleRgbaBufferNearest(src, 32);
    assert.deepEqual(Array.from(scaled.data), Array.from(src.data));
    const packed = packSheetRgbaBuffer([item('idle', 'idle', 0, src)], {
      baseFrameSize: 32,
      scale: 1,
    });
    assert.deepEqual(Array.from(packed.data), Array.from(src.data));
    // 2x nearest: each source pixel becomes a 2x2 block, alpha exact.
    const up = scaleRgbaBufferNearest(src, 64);
    const off = (10 * 64 + 20) * 4;
    assert.equal(up.data[off + 3], 37);
    assert.equal(up.data[off], 10);
  });

  test("every getContext('2d') in src pins colorSpace srgb", () => {
    const offenders = [];
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) {
          const src = fs.readFileSync(full, 'utf8');
          for (const match of src.matchAll(/getContext\('2d'[^)]*\)/gs)) {
            if (!match[0].includes("colorSpace: 'srgb'")) {
              offenders.push(`${path.relative(process.cwd(), full)}: ${match[0].slice(0, 80)}`);
            }
          }
        }
      }
    };
    walk(path.join(process.cwd(), 'src'));
    assert.deepEqual(offenders, []);
  });
});
