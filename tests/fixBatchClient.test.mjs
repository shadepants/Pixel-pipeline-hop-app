// Regression tests for the 2026-12-18 P0/P1 audit fix batch, items 5
// (client retry/labels/attempts), 13 (env/docs completeness), 14
// (demand-gated alpha/normals encodes).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import {
  generateSheetGrid,
  NanoBananaApiError,
  parseAttempts,
} from '../src/lib/nanoBanana3.ts';
import {
  createPixelBuffer,
  ensureAlphaMasksForFrameItems,
  runPixelPipelineForFrames,
} from '../src/lib/pixelPipeline.ts';
import { formatCallCost } from '../src/lib/sheet2x2.ts';
import { DEFAULT_PIPELINE_CONFIG } from '../src/types.ts';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SHEET_PARAMS = {
  referenceBase64: TINY_PNG_BASE64,
  referenceMimeType: 'image/png',
  view: 'platformer',
  gridSize: 2,
};

describe('Fix batch item 5: client retry + attempts + labels', () => {
  test('no client auto-retry on transient network error (no double-bill)', async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      throw new TypeError('Failed to fetch');
    };
    try {
      await assert.rejects(
        () => generateSheetGrid(SHEET_PARAMS),
        (err) => {
          assert.ok(err instanceof NanoBananaApiError);
          assert.match(err.message, /may still have completed/);
          assert.match(err.message, /may bill another call/);
          return true;
        },
      );
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('attempts surfaced on success and error; junk tolerated', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({
            data: TINY_PNG_BASE64,
            mimeType: 'image/png',
            model: 'gemini-nano-banana-3',
            attempts: 3,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      const ok = await generateSheetGrid(SHEET_PARAMS);
      assert.equal(ok.attempts, 3);

      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: 'boom', attempts: 2 }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      await assert.rejects(
        () => generateSheetGrid(SHEET_PARAMS),
        (err) => err instanceof NanoBananaApiError && err.attempts === 2,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(parseAttempts(1), 1);
    assert.equal(parseAttempts(3), 3);
    assert.equal(parseAttempts(0), undefined);
    assert.equal(parseAttempts(99), undefined);
    assert.equal(parseAttempts('2'), undefined);
    assert.equal(parseAttempts(undefined), undefined);
  });

  test('honest cost labels state worst-case attempts', () => {
    assert.equal(formatCallCost(1), '1 call · up to 3 attempts');
    assert.equal(formatCallCost(4), '4 calls · up to 12 attempts');
    assert.equal(formatCallCost(9), '9 calls · up to 27 attempts');
    assert.equal(formatCallCost(16), '16 calls · up to 48 attempts');
    // No bare call-count copy left in UI surfaces.
    for (const rel of [
      'src/App.tsx',
      'src/components/FrameDebugger.tsx',
      'src/components/PipelineQaBar.tsx',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      assert.ok(
        !/\} calls?\)/.test(src) && !/\} calls?\./.test(src),
        `${rel} still has bare call-count label`,
      );
    }
  });
});

describe('Fix batch item 13: env/docs completeness', () => {
  test('.env.example covers every env var read in code; LICENSE present', () => {
    const root = process.cwd();
    const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
    const exampleKeys = new Set(
      example
        .split('\n')
        .map((line) => line.match(/^([A-Z_][A-Z0-9_]*)=/)?.[1])
        .filter(Boolean),
    );
    const found = new Set();
    const scan = (file) => {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)/g)) found.add(m[1]);
      for (const m of src.matchAll(/import\.meta\.env\.([A-Z_][A-Z0-9_]*)/g)) found.add(m[1]);
      for (const m of src.matchAll(/\benv\.([A-Z_][A-Z0-9_]*)/g)) found.add(m[1]);
    };
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) scan(full);
      }
    };
    walk(path.join(root, 'src'));
    walk(path.join(root, 'server'));
    scan(path.join(root, 'server.ts'));
    scan(path.join(root, 'vite.config.ts'));
    for (const name of found) {
      assert.ok(exampleKeys.has(name), `${name} missing from .env.example`);
    }
    // No real-looking key values in the example.
    assert.ok(!/AIza[A-Za-z0-9_-]{20,}/.test(example));
    const license = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
    assert.match(license, /MIT License/);
    assert.match(license, /shadepants/);
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.license, 'MIT');
    assert.ok(fs.existsSync(path.join(root, 'README.md')));
    // Internal docs gone from public assets (item 12).
    assert.ok(!fs.existsSync(path.join(root, 'public/assets/aistudio')));
  });
});

describe('Fix batch item 14: demand-gated alpha/normals', () => {
  function installDomStubs() {
    const counter = { encodes: 0 };
    const originalDocument = globalThis.document;
    const originalImage = globalThis.Image;
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          clearRect() {},
          putImageData() {},
          drawImage() {},
          getImageData: (x, y, w, h) =>
            createPixelBuffer(new Uint8ClampedArray(w * h * 4), w, h),
        }),
        toDataURL() {
          counter.encodes += 1;
          return `data:image/png;base64,stub${counter.encodes}`;
        },
      }),
    };
    globalThis.Image = class {
      naturalWidth = 32;
      naturalHeight = 32;
      width = 32;
      height = 32;
      set src(_v) {
        queueMicrotask(() => this.onload?.());
      }
    };
    return {
      counter,
      restore() {
        globalThis.document = originalDocument;
        globalThis.Image = originalImage;
      },
    };
  }

  function spriteItems(prefix) {
    return ['idle', 'walk1', 'walk2', 'jump'].map((key, index) => {
      const data = new Uint8ClampedArray(32 * 32 * 4);
      for (let y = 8; y <= 27; y += 1) {
        for (let x = 10; x <= 21; x += 1) {
          const o = (y * 32 + x) * 4;
          data[o] = 200;
          data[o + 1] = 40;
          data[o + 2] = 40;
          data[o + 3] = 255;
        }
      }
      const buf = createPixelBuffer(data, 32, 32);
      return {
        id: `${prefix}-${key}`,
        index,
        key,
        role: key === 'jump' ? 'action' : key,
        label: key,
        enabled: true,
        normalized: {
          url: `data:image/png;base64,${prefix}${key}`,
          width: 32,
          height: 32,
          imageData: buf,
        },
        raw: null,
      };
    });
  }

  test('sprite view: zero alpha/normal encodes; demand fills on view', async () => {
    const { counter, restore } = installDomStubs();
    try {
      const config = {
        ...DEFAULT_PIPELINE_CONFIG,
        enabled: true,
        resolution: 32,
        normalsEnabled: true,
      };
      const items = spriteItems('demand-a');
      const out = await runPixelPipelineForFrames(items, config);
      // Processed encode per frame only (was 12: processed+alpha+normal).
      assert.equal(counter.encodes, 4);
      for (const frame of out.frames) {
        assert.equal(frame.alpha, null);
        assert.equal(frame.normal, null);
        assert.ok(frame.processed?.url);
      }

      // Alpha on demand: +4 encodes, processed untouched.
      const processedUrls = out.frames.map((f) => f.processed.url);
      const withAlpha = await ensureAlphaMasksForFrameItems(out.frames);
      assert.equal(counter.encodes, 8);
      for (const [i, frame] of withAlpha.entries()) {
        assert.ok(frame.alpha?.url);
        assert.equal(frame.processed.url, processedUrls[i]);
      }
      // Idempotent: second ensure is a no-op (same refs, no encodes).
      const again = await ensureAlphaMasksForFrameItems(withAlpha);
      assert.equal(counter.encodes, 8);
      assert.ok(again.every((frame, i) => frame === withAlpha[i]));

      // Explicit demand in pipeline run still works.
      counter.encodes = 0;
      const demanded = await runPixelPipelineForFrames(
        spriteItems('demand-b'),
        config,
        { includeNormals: true, includeAlphaMask: true },
      );
      assert.equal(counter.encodes, 12);
      for (const frame of demanded.frames) {
        assert.ok(frame.alpha?.url);
        assert.ok(frame.normal?.url);
        // Normal buffer carried for pure-buffer export routing (item 11).
        assert.ok(frame.normal?.imageData);
      }
    } finally {
      restore();
    }
  });
});
