import type { NextFunction, Request, Response } from 'express';

const RUN_APP_ORIGIN_RE =
  /^https:\/\/(?:[a-z0-9-]+-853813963450|ais-(?:dev|pre)-[a-z0-9-]+-73428471351)\.[a-z0-9-]+\.run\.app$/;
const AI_STUDIO_SUBDOMAIN_RE = /^https:\/\/[a-z0-9-]+\.ai\.studio$/;
const LOCALHOST_DEV_ORIGIN_RE =
  /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;
const MODEL_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const STRICT_CONTENT_LENGTH_RE = /^\d+$/;

export const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024; // 8 MiB pre-buffer JSON cap
export const MAX_DECODED_IMAGE_BYTES = 6_000_000; // 6 MB decoded image cap

export const FORBIDDEN_PAYLOAD_KEYS = new Set<string>([
  '__proto__',
  'constructor',
  'prototype',
  'httpOptions',
  'http_options',
  'abortSignal',
  'abort_signal',
  'cachedContent',
  'cached_content',
  'fileSearch',
  'file_search',
  'fileSearchStoreNames',
  'file_search_store_names',
  'corpora',
  'semanticRetriever',
  'semantic_retriever',
  'previousInteractionId',
  'previous_interaction_id',
  'environment',
  'environmentId',
  'environment_id',
  'fileData',
  'file_data',
]);

const PLACEHOLDER_KEYS = new Set<string>([
  '',
  'GEMINI_API_KEY',
  'API_KEY',
  'YOUR_API_KEY',
  'MY_GEMINI_API_KEY',
  'REPLACE_ME',
]);

export type RuntimeMode = 'production' | 'development' | 'unconfigured';

/**
 * Fail-closed runtime resolution (audit P1-8). Dev mode requires BOTH
 * VITE_DEV=true AND NODE_ENV=development (the `npm run dev` script sets
 * both). Production requires K_SERVICE, APP_URL, or NODE_ENV=production.
 * Anything else is 'unconfigured' and the server must refuse to start
 * rather than silently mounting the Vite dev server with an open API.
 */
export function resolveRuntimeMode(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeMode {
  if (env.K_SERVICE?.trim() || env.APP_URL?.trim() || env.NODE_ENV === 'production') {
    return 'production';
  }
  if (env.VITE_DEV === 'true' && env.NODE_ENV === 'development') {
    return 'development';
  }
  return 'unconfigured';
}

export function isExplicitDevMode(): boolean {
  return resolveRuntimeMode() === 'development';
}

export function isProductionRuntime(): boolean {
  return resolveRuntimeMode() === 'production';
}

/**
 * Whether server.ts should mount Vite's dev middleware instead of static dist/.
 * True for local `npm run dev` and for AI Studio's dev preview container
 * (`K_SERVICE=ais-dev-*` / `APP_URL=https://ais-dev-*` with explicit
 * `VITE_DEV=true` and `NODE_ENV=development`), while keeping
 * `resolveRuntimeMode() === 'production'` so Cloud Run API origin checks stay
 * fail-closed (no localhost or missing-Origin bypass).
 */
export function shouldMountViteDevMiddleware(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.VITE_DEV !== 'true' || env.NODE_ENV !== 'development') {
    return false;
  }
  const mode = resolveRuntimeMode(env);
  if (mode === 'development') return true;
  if (mode === 'production') {
    const service = env.K_SERVICE?.trim() ?? '';
    const appUrl = env.APP_URL?.trim() ?? '';
    return (
      service.startsWith('ais-dev-') ||
      appUrl.startsWith('https://ais-dev-')
    );
  }
  return false;
}

/**
 * Number of proxy hops Express should trust for req.ip (audit P0-2).
 * Assumed topology: AI Studio / Cloud Run, where exactly one Google
 * front-end hop appends the client IP to X-Forwarded-For, so the default
 * is 1 and req.ip is that appended address — entries a client prepends
 * itself are ignored. If a second appending proxy is ever placed in front,
 * set TRUST_PROXY_HOPS=2; trusting MORE hops than actually append makes
 * req.ip attacker-controlled and the per-IP limiter spoofable, so when in
 * doubt trust fewer (limiter buckets get shared, never bypassed).
 */
export function parseTrustProxyHops(
  raw: string | undefined = process.env.TRUST_PROXY_HOPS,
): number {
  if (raw === undefined || raw.trim() === '') return 1;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 5) return 1;
  return parsed;
}

export function parsePositiveIntEnv(
  raw: string | undefined,
  fallback: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) return fallback;
  return parsed;
}

export function isUsableApiKey(raw: string | undefined | null): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 10) return false;
  if (PLACEHOLDER_KEYS.has(trimmed.toUpperCase())) return false;
  return true;
}

export function getGeminiApiKey(): string {
  const candidates = [process.env.GEMINI_API_KEY, process.env.API_KEY];
  for (const candidate of candidates) {
    if (isUsableApiKey(candidate)) {
      return candidate.trim();
    }
  }
  return '';
}

export function stripHttpOptions<T>(input: T, depth = 0): T {
  if (depth > 24 || input === null || typeof input !== 'object') {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) =>
      stripHttpOptions(item, depth + 1),
    ) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_PAYLOAD_KEYS.has(key)) {
      continue;
    }
    clean[key] = stripHttpOptions(value, depth + 1);
  }
  return clean as T;
}

export function stripBodyMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (req.body && typeof req.body === 'object') {
    req.body = stripHttpOptions(req.body);
  }
  next();
}

export function requireJsonContentType(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (
    req.method !== 'POST' &&
    req.method !== 'PUT' &&
    req.method !== 'PATCH'
  ) {
    next();
    return;
  }
  const rawContentType = req.headers['content-type'];
  const mediaType =
    typeof rawContentType === 'string'
      ? rawContentType.split(';')[0].trim().toLowerCase()
      : '';
  if (mediaType !== 'application/json') {
    res.status(415).json({
      error: 'Content-Type must be application/json.',
    });
    return;
  }
  next();
}

export function createPreBufferByteCap(maxBytes: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const closeAndSend = (status: number, error: string) => {
      req.pause();
      if (res.headersSent || res.writableEnded) {
        if (!req.destroyed) req.destroy();
        return;
      }
      res.once('finish', () => {
        if (!req.destroyed) req.destroy();
      });
      res.setHeader('Connection', 'close');
      res.status(status).json({ error });
    };

    const rawLen = req.headers['content-length'];
    if (rawLen !== undefined) {
      if (typeof rawLen !== 'string') {
        closeAndSend(400, 'Invalid Content-Length header.');
        return;
      }
      const trimmed = rawLen.trim();
      if (!STRICT_CONTENT_LENGTH_RE.test(trimmed)) {
        closeAndSend(400, 'Invalid Content-Length header.');
        return;
      }
      const parsed = Number(trimmed);
      if (!Number.isSafeInteger(parsed) || parsed > maxBytes) {
        closeAndSend(
          413,
          'The reference image is too large. Keep uploads under 6 MB.',
        );
        return;
      }
    }

    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      req.headers['transfer-encoding'] === undefined
    ) {
      next();
      return;
    }

    let received = 0;
    let settled = false;

    const cleanup = () => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', cleanup);
      req.removeListener('close', cleanup);
      req.removeListener('error', cleanup);
      res.removeListener('finish', cleanup);
      res.removeListener('close', cleanup);
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) return;
      received += Buffer.isBuffer(chunk)
        ? chunk.byteLength
        : Buffer.byteLength(chunk);
      if (received > maxBytes) {
        cleanup();
        closeAndSend(
          413,
          'The reference image is too large. Keep uploads under 6 MB.',
        );
      }
    };

    req.on('data', onData);
    req.once('end', cleanup);
    req.once('close', cleanup);
    req.once('error', cleanup);
    res.once('finish', cleanup);
    res.once('close', cleanup);
    next();
  };
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.origin === 'null') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isAllowedOriginString(rawOrigin: string): boolean {
  const origin = normalizeOrigin(rawOrigin);
  if (!origin) return false;

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    const allowedAppOrigin = normalizeOrigin(appUrl);
    if (allowedAppOrigin && origin === allowedAppOrigin) {
      return true;
    }
  }

  if (
    origin === 'https://aistudio.google.com' ||
    origin === 'https://ai.studio' ||
    RUN_APP_ORIGIN_RE.test(origin) ||
    AI_STUDIO_SUBDOMAIN_RE.test(origin)
  ) {
    return true;
  }

  if (isExplicitDevMode()) {
    if (LOCALHOST_DEV_ORIGIN_RE.test(origin)) {
      return true;
    }
  }

  return false;
}

/**
 * CSRF defence ONLY — this is not authentication (audit P0-1). Origin,
 * Referer, and Sec-Fetch-Site are all settable by any non-browser client.
 * The allowlist stays broad (*.ai.studio, the two run.app patterns) because
 * AI Studio's preview/deploy origins require it; consequently the paid
 * generation endpoint must not be publicly reachable outside AI Studio /
 * platform gating, and the global generation caps in app.ts are the cost
 * brake that applies regardless of origin or IP.
 */
export function isAllowedRequestOrigin(req: Request): boolean {
  const rawOrigin = req.headers.origin;
  if (typeof rawOrigin === 'string' && rawOrigin.trim().length > 0) {
    return isAllowedOriginString(rawOrigin);
  }

  const rawReferer = req.headers.referer;
  if (typeof rawReferer === 'string' && rawReferer.trim().length > 0) {
    return isAllowedOriginString(rawReferer);
  }

  const secFetchSite = String(
    req.headers['sec-fetch-site'] || '',
  ).toLowerCase();
  if (secFetchSite === 'same-origin') {
    return true;
  }
  if (secFetchSite === 'cross-site') {
    return false;
  }

  return isExplicitDevMode();
}

export function requireAllowedOrigin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!isAllowedRequestOrigin(req)) {
    res.status(401).json({ error: 'Origin not allowed.' });
    return;
  }
  next();
}

export function resolveAllowedModel(
  requested: unknown,
  allowedModels: ReadonlySet<string>,
  defaultModel: string,
): string {
  if (typeof requested !== 'string') return defaultModel;
  const normalized = requested.trim().replace(/^models\//, '');
  if (!MODEL_ID_RE.test(normalized)) return defaultModel;
  return allowedModels.has(normalized) ? normalized : defaultModel;
}

export function safeErrorStatus(status: number): number {
  if (status === 403) return 401;
  if (status === 502 || status === 503 || status === 504) return 500;
  if (status >= 400 && status <= 599) return status;
  return 500;
}

export function redactApiKey(err: unknown, apiKey?: string): string {
  let msg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  if (apiKey && apiKey.length >= 8) {
    msg = msg.split(apiKey).join('[REDACTED]');
  }
  return msg.replace(/AIza[A-Za-z0-9_-]{20,}/g, '[REDACTED]').slice(0, 600);
}

export function decodeStrictBase64(raw: unknown): Buffer | null {
  if (typeof raw !== 'string') return null;
  if (raw.length === 0 || raw.length % 4 !== 0) return null;
  if (!STRICT_BASE64_RE.test(raw)) return null;
  const buf = Buffer.from(raw, 'base64');
  if (buf.byteLength === 0) return null;
  return buf;
}

export function matchesImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/png') {
    return (
      buf.byteLength >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/jpeg') {
    return (
      buf.byteLength >= 3 &&
      buf[0] === 0xff &&
      buf[1] === 0xd8 &&
      buf[2] === 0xff
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buf.byteLength >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

interface RateBucket {
  timestamps: number[];
  active: number;
  lastSeen: number;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxConcurrent: number;
  maxBuckets?: number;
  /** Bucket key; defaults to client IP. Global limiter uses a constant. */
  keyFn?: (req: Request) => string;
}) {
  const buckets = new Map<string, RateBucket>();
  const maxBuckets = options.maxBuckets ?? 2000;
  const keyFn = options.keyFn ?? ((req: Request) => req.ip || 'unknown');

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = keyFn(req);
    const now = Date.now();
    const cutoff = now - options.windowMs;

    let bucket = buckets.get(ip);
    if (bucket) {
      // Refresh LRU ordering.
      buckets.delete(ip);
      buckets.set(ip, bucket);
    } else {
      if (buckets.size >= maxBuckets) {
        // Evict only expired, inactive buckets (audit P1-5). Evicting an
        // active bucket resets its count, so flooding fake IPs must never
        // clear a real bucket: if nothing is evictable, reject the new
        // bucket instead.
        for (const [k, b] of buckets) {
          if (b.active === 0 && b.lastSeen < cutoff) {
            buckets.delete(k);
          }
          if (buckets.size < maxBuckets) break;
        }
        if (buckets.size >= maxBuckets) {
          res.setHeader('Retry-After', '5');
          res.status(429).json({
            error: 'Rate limit exceeded. Please try again shortly.',
          });
          return;
        }
      }
      bucket = { timestamps: [], active: 0, lastSeen: now };
      buckets.set(ip, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    bucket.lastSeen = now;

    if (bucket.active >= options.maxConcurrent) {
      res.setHeader('Retry-After', '5');
      res.status(429).json({
        error: 'Too many concurrent requests. Please wait a moment.',
      });
      return;
    }

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retrySec = Math.max(
        1,
        Math.ceil((oldest + options.windowMs - now) / 1000),
      );
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: 'Rate limit exceeded. Please try again shortly.',
      });
      return;
    }

    bucket.timestamps.push(now);
    bucket.active += 1;

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      bucket.active = Math.max(0, bucket.active - 1);
    };
    res.on('finish', release);
    res.on('close', release);
    next();
  };
}

/**
 * Global generation cap (audit P0-1): one shared bucket for every caller,
 * regardless of IP or origin, so rotating either cannot multiply spend.
 * Per-instance only — multi-instance deployments multiply the effective
 * cap by instance count; there is no cross-instance coordination in-repo.
 */
export function createGlobalRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxConcurrent: number;
}) {
  return createRateLimiter({ ...options, maxBuckets: 1, keyFn: () => 'global' });
}
