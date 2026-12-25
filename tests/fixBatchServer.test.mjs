// Regression tests for the 2026-12-18 P0/P1 audit fix batch, section A
// (items 1-6: global cap, trust proxy, limiter eviction/order, fail-closed
// runtime, attempt cap, upstream validation). Upstream is always faked.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { createApiApp } from '../server/app.ts';
import {
  createRateLimiter,
  isAllowedOriginString,
  parseTrustProxyHops,
  resolveRuntimeMode,
  shouldMountViteDevMiddleware,
} from '../server/security.ts';
import {
  MAX_UPSTREAM_ATTEMPTS,
  readUpstreamJson,
  validateUpstreamPng,
} from '../server/spriteApi.ts';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** Build a real PNG: colorType 6=RGBA, 2=RGB. alpha: per-pixel alpha byte. */
function buildPng({ width, height, colorType = 6, alpha = 0 }) {
  const channels = colorType === 6 ? 4 : 3;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * channels);
    for (let x = 0; x < width; x += 1) {
      const o = 1 + x * channels;
      row[o] = 200;
      row[o + 1] = 30;
      row[o + 2] = 30;
      if (channels === 4) row[o + 3] = alpha;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.concat(rows))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function startServer(app) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') return reject(new Error('no port'));
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}
const VALID_BODY = JSON.stringify({
  imageData: TINY_PNG_BASE64,
  mimeType: 'image/png',
  view: 'platformer',
  pose: 'idle',
});
function okUpstream(data = TINY_PNG_BASE64) {
  return async () =>
    new Response(
      JSON.stringify({ outputs: [{ type: 'image', data }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
}
async function withKey(fn) {
  const prev = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-valid-key-0123456789';
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  }
}
function post(baseUrl, headers = {}, body = VALID_BODY) {
  return fetch(`${baseUrl}/api/generate-frame`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://ai.studio', ...headers },
    body,
  });
}

describe('Fix batch A: runtime + trust proxy units', () => {
  test('resolveRuntimeMode fails closed without explicit dev or prod env', () => {
    assert.equal(resolveRuntimeMode({}), 'unconfigured');
    assert.equal(resolveRuntimeMode({ VITE_DEV: 'true' }), 'unconfigured');
    assert.equal(resolveRuntimeMode({ NODE_ENV: 'development' }), 'unconfigured');
    assert.equal(
      resolveRuntimeMode({ VITE_DEV: 'true', NODE_ENV: 'development' }),
      'development',
    );
    assert.equal(resolveRuntimeMode({ K_SERVICE: 'svc' }), 'production');
    assert.equal(resolveRuntimeMode({ NODE_ENV: 'production' }), 'production');
    assert.equal(resolveRuntimeMode({ APP_URL: 'https://x.example' }), 'production');
    // Production signals win over dev flags.
    assert.equal(
      resolveRuntimeMode({ K_SERVICE: 'svc', VITE_DEV: 'true', NODE_ENV: 'development' }),
      'production',
    );
  });

  test('shouldMountViteDevMiddleware allows local dev and AI Studio ais-dev containers only', () => {
    assert.equal(shouldMountViteDevMiddleware({}), false);
    assert.equal(
      shouldMountViteDevMiddleware({ VITE_DEV: 'true', NODE_ENV: 'development' }),
      true,
    );
    assert.equal(
      shouldMountViteDevMiddleware({
        K_SERVICE: 'ais-dev-abc123',
        APP_URL: 'https://ais-dev-abc123-398209984749.us-east1.run.app',
        VITE_DEV: 'true',
        NODE_ENV: 'development',
      }),
      true,
    );
    // Production / shared preview never mount Vite even if dev flags are present.
    assert.equal(
      shouldMountViteDevMiddleware({
        K_SERVICE: 'ais-pre-abc123',
        VITE_DEV: 'true',
        NODE_ENV: 'development',
      }),
      false,
    );
    assert.equal(
      shouldMountViteDevMiddleware({
        K_SERVICE: 'sprite-hop-prod',
        VITE_DEV: 'true',
        NODE_ENV: 'development',
      }),
      false,
    );
    assert.equal(
      shouldMountViteDevMiddleware({
        K_SERVICE: 'ais-dev-abc123',
        NODE_ENV: 'production',
      }),
      false,
    );
  });

  test('localhost origin allowed only in explicit dev mode', () => {
    const prev = { ...process.env };
    try {
      delete process.env.K_SERVICE;
      delete process.env.APP_URL;
      process.env.NODE_ENV = 'development';
      delete process.env.VITE_DEV;
      assert.equal(isAllowedOriginString('http://localhost:3000'), false);
      process.env.VITE_DEV = 'true';
      assert.equal(isAllowedOriginString('http://localhost:3000'), true);
    } finally {
      process.env = prev;
    }
  });

  test('parseTrustProxyHops defaults to 1 and rejects junk', () => {
    assert.equal(parseTrustProxyHops(undefined), 1);
    assert.equal(parseTrustProxyHops(''), 1);
    assert.equal(parseTrustProxyHops('2'), 2);
    assert.equal(parseTrustProxyHops('0'), 0);
    assert.equal(parseTrustProxyHops('99'), 1);
    assert.equal(parseTrustProxyHops('-1'), 1);
    assert.equal(parseTrustProxyHops('x'), 1);
  });
});

describe('Fix batch A: limiter eviction', () => {
  function mockReqRes(ip) {
    const req = { ip, method: 'POST', headers: {} };
    const res = Object.assign(new EventEmitter(), {
      statusCode: null,
      setHeader() {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json() {
        this.emit('finish');
        return this;
      },
    });
    return { req, res };
  }

  test('flooding fake IPs never evicts/resets an active bucket', () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 1,
      maxConcurrent: 4,
      maxBuckets: 2,
    });
    const call = (ip) => {
      const { req, res } = mockReqRes(ip);
      let next = false;
      limiter(req, res, () => {
        next = true;
        res.emit('finish');
      });
      return { next, status: res.statusCode };
    };
    assert.equal(call('10.0.0.1').next, true);
    assert.equal(call('10.0.0.2').next, true);
    // Bucket table full of active buckets: new IP is rejected, not evicted-in.
    const flooded = call('10.0.0.3');
    assert.equal(flooded.next, false);
    assert.equal(flooded.status, 429);
    // Original bucket still remembers its request (maxRequests=1).
    const again = call('10.0.0.1');
    assert.equal(again.next, false);
    assert.equal(again.status, 429);
  });
});

describe('Fix batch A: HTTP caps', () => {
  test('global cap trips even with rotating IPs and origins', async () => {
    const app = createApiApp({
      trustProxyHops: 1,
      rateLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
      globalLimit: { windowMs: 60_000, maxRequests: 2, maxConcurrent: 10 },
      fetchImpl: okUpstream(),
    });
    const { server, baseUrl } = await startServer(app);
    try {
      await withKey(async () => {
        const r1 = await post(baseUrl, {
          Origin: 'https://ai.studio',
          'X-Forwarded-For': '203.0.113.1',
        });
        assert.equal(r1.status, 200);
        assert.equal((await r1.json()).attempts, 1);
        const r2 = await post(baseUrl, {
          Origin: 'https://sub.ai.studio',
          'X-Forwarded-For': '203.0.113.2',
        });
        assert.equal(r2.status, 200);
        const r3 = await post(baseUrl, {
          Origin: 'https://aistudio.google.com',
          'X-Forwarded-For': '203.0.113.3',
        });
        assert.equal(r3.status, 429);
      });
    } finally {
      server.close();
    }
  });

  test('rotating spoofed XFF prefix does not reset per-IP bucket (trust 1 hop)', async () => {
    const app = createApiApp({
      trustProxyHops: 1,
      rateLimit: { windowMs: 60_000, maxRequests: 2, maxConcurrent: 10 },
      globalLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
      fetchImpl: okUpstream(),
    });
    const { server, baseUrl } = await startServer(app);
    try {
      await withKey(async () => {
        // Last XFF entry is the one the single trusted hop appended;
        // rotating the client-supplied prefix must not change req.ip.
        for (const spoof of ['1.1.1.1', '2.2.2.2']) {
          const res = await post(baseUrl, {
            'X-Forwarded-For': `${spoof}, 203.0.113.9`,
          });
          assert.equal(res.status, 200);
        }
        const third = await post(baseUrl, {
          'X-Forwarded-For': '3.3.3.3, 203.0.113.9',
        });
        assert.equal(third.status, 429);
      });
    } finally {
      server.close();
    }
  });

  test('limited caller with oversized body gets 429 before body parse', async () => {
    const app = createApiApp({
      maxBodyBytes: 4096,
      rateLimit: { windowMs: 60_000, maxRequests: 1, maxConcurrent: 10 },
      globalLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
      fetchImpl: okUpstream(),
    });
    const { server, baseUrl } = await startServer(app);
    try {
      await withKey(async () => {
        assert.equal((await post(baseUrl)).status, 200);
        const oversized = JSON.stringify({
          imageData: 'A'.repeat(6000),
          mimeType: 'image/png',
          view: 'platformer',
          pose: 'idle',
        });
        const res = await post(baseUrl, {}, oversized);
        assert.equal(res.status, 429);
      });
    } finally {
      server.close();
    }
  });
});

describe('Fix batch A: upstream attempts + validation', () => {
  test('attempt cap: always-503 upstream yields exactly MAX_UPSTREAM_ATTEMPTS calls', async () => {
    let calls = 0;
    const app = createApiApp({
      rateLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
      globalLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
      fetchImpl: async () => {
        calls += 1;
        return new Response('upstream down', { status: 503 });
      },
    });
    const { server, baseUrl } = await startServer(app);
    try {
      await withKey(async () => {
        const res = await post(baseUrl);
        assert.equal(res.status, 500);
        const body = await res.json();
        assert.equal(calls, MAX_UPSTREAM_ATTEMPTS);
        assert.equal(body.attempts, MAX_UPSTREAM_ATTEMPTS);
      });
    } finally {
      server.close();
    }
  });

  test('validateUpstreamPng rejects opaque / non-square / wrong-magic, accepts transparent', () => {
    assert.equal(validateUpstreamPng(buildPng({ width: 4, height: 4, alpha: 0 })).ok, true);
    assert.equal(validateUpstreamPng(buildPng({ width: 4, height: 4, alpha: 128 })).ok, true);
    const opaqueAlpha = validateUpstreamPng(buildPng({ width: 4, height: 4, alpha: 255 }));
    assert.equal(opaqueAlpha.ok, false);
    assert.equal(opaqueAlpha.reason, 'fully-opaque');
    const opaqueRgb = validateUpstreamPng(buildPng({ width: 4, height: 4, colorType: 2 }));
    assert.equal(opaqueRgb.ok, false);
    assert.equal(opaqueRgb.reason, 'opaque-no-alpha');
    const nonSquare = validateUpstreamPng(buildPng({ width: 8, height: 4, alpha: 0 }));
    assert.equal(nonSquare.ok, false);
    assert.equal(nonSquare.reason, 'non-square');
    assert.equal(validateUpstreamPng(Buffer.from('not a png at all......')).ok, false);
    assert.equal(
      validateUpstreamPng(Buffer.from(TINY_PNG_BASE64, 'base64')).ok,
      true,
    );
  });

  test('opaque upstream image is rejected with 422, not forwarded', async () => {
    const opaque = buildPng({ width: 4, height: 4, colorType: 2 }).toString('base64');
    const app = createApiApp({
      rateLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
      globalLimit: { windowMs: 60_000, maxRequests: 100, maxConcurrent: 10 },
      fetchImpl: okUpstream(opaque),
    });
    const { server, baseUrl } = await startServer(app);
    try {
      await withKey(async () => {
        const res = await post(baseUrl);
        assert.equal(res.status, 422);
        assert.equal((await res.json()).attempts, 1);
      });
    } finally {
      server.close();
    }
  });

  test('readUpstreamJson enforces byte cap', async () => {
    const big = new Response(JSON.stringify({ data: 'x'.repeat(5000) }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    await assert.rejects(() => readUpstreamJson(big, 1024), /too large/);
    const small = new Response(JSON.stringify({ ok: true }), { status: 200 });
    assert.deepEqual(await readUpstreamJson(small, 1024), { ok: true });
  });
});
