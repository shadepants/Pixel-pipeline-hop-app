import fs from 'node:fs';
import path from 'node:path';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import {
  DEFAULT_GSTATIC_BASE_URL,
  extractGstaticBaseFromHtml,
  injectGstaticIntoHtml,
} from '../src/lib/gstaticUrl.ts';
import {
  createGlobalRateLimiter,
  createPreBufferByteCap,
  createRateLimiter,
  MAX_JSON_BODY_BYTES,
  parsePositiveIntEnv,
  parseTrustProxyHops,
  requireAllowedOrigin,
  requireJsonContentType,
  stripBodyMiddleware,
} from './security.ts';
import { handleGenerateFrame } from './spriteApi.ts';

export interface CreateAppOptions {
  maxBodyBytes?: number;
  rateLimit?: {
    windowMs: number;
    maxRequests: number;
    maxConcurrent: number;
    maxBuckets?: number;
  };
  /** Global generation cap shared by all callers (audit P0-1). */
  globalLimit?: {
    windowMs: number;
    maxRequests: number;
    maxConcurrent: number;
  };
  /** Proxy hops to trust for req.ip; default from TRUST_PROXY_HOPS (1). */
  trustProxyHops?: number;
  fetchImpl?: typeof fetch;
  gstaticBaseUrl?: string;
}

export interface MountStaticOptions {
  gstaticBaseUrl?: string;
}

export function createApiApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const maxBodyBytes = options.maxBodyBytes ?? MAX_JSON_BODY_BYTES;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  // See parseTrustProxyHops: assumed topology is one appending Google
  // front-end hop (AI Studio / Cloud Run). Trusting more hops than append
  // makes req.ip attacker-controlled (audit P0-2).
  app.set('trust proxy', options.trustProxyHops ?? parseTrustProxyHops());
  app.disable('x-powered-by');
  if (options.gstaticBaseUrl !== undefined) {
    app.locals.gstaticBaseUrl = options.gstaticBaseUrl;
  }

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });

  app.all('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Method not allowed.' });
  });

  const frameRateLimiter = createRateLimiter(
    options.rateLimit ?? {
      windowMs: 60_000,
      maxRequests: 40,
      maxConcurrent: 4,
    },
  );
  // Global spend brake (audit P0-1): applies regardless of IP/origin.
  // Defaults: 120 generations/min and 8 concurrent across ALL callers on
  // this instance (a 4x4 chaining run is 16 calls; per-IP cap is 40/min).
  const globalGenerationLimiter = createGlobalRateLimiter(
    options.globalLimit ?? {
      windowMs: 60_000,
      maxRequests: parsePositiveIntEnv(
        process.env.GLOBAL_GENERATION_MAX_PER_MINUTE,
        120,
        10_000,
      ),
      maxConcurrent: parsePositiveIntEnv(
        process.env.GLOBAL_GENERATION_MAX_CONCURRENT,
        8,
        1_000,
      ),
    },
  );

  app.use('/api', requireAllowedOrigin);
  // Limiters run BEFORE body parsing (audit P1-5): a limited caller gets
  // 429 without the server parsing/copying an 8 MiB JSON body first.
  app.use('/api/generate-frame', (req, res, next) => {
    if (req.method !== 'POST') {
      next();
      return;
    }
    frameRateLimiter(req, res, (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      globalGenerationLimiter(req, res, next);
    });
  });
  app.use('/api', createPreBufferByteCap(maxBodyBytes));
  app.use('/api', requireJsonContentType);
  app.use('/api', express.json({ limit: maxBodyBytes }));
  app.use('/api', stripBodyMiddleware);

  app.post('/api/generate-frame', (req, res, next) => {
    handleGenerateFrame(req, res, fetchImpl).catch(next);
  });

  app.all('/api/generate-frame', (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Operation unavailable.' });
  });

  app.use(
    (err: unknown, _req: Request, res: Response, next: NextFunction): void => {
      if (!err) {
        next();
        return;
      }
      if (res.headersSent) {
        return;
      }
      const errObj = err as { type?: string; status?: number; statusCode?: number };
      if (
        errObj.type === 'entity.too.large' ||
        errObj.status === 413 ||
        errObj.statusCode === 413
      ) {
        res.status(413).json({
          error: 'The reference image is too large. Keep uploads under 6 MB.',
        });
        return;
      }
      if (errObj.status === 415 || errObj.statusCode === 415) {
        res.status(415).json({
          error: 'Content-Type must be application/json.',
        });
        return;
      }
      if (
        errObj.type === 'entity.parse.failed' ||
        errObj.status === 400 ||
        errObj.statusCode === 400
      ) {
        res.status(400).json({ error: 'The request JSON format is invalid.' });
        return;
      }
      res.status(500).json({ error: 'Internal server error.' });
    },
  );

  return app;
}

export function mountStaticDist(
  app: Express,
  distDir: string,
  options: MountStaticOptions = {},
): void {
  const resolvedDist = path.resolve(distDir);
  const distPrefix = resolvedDist.endsWith(path.sep)
    ? resolvedDist
    : resolvedDist + path.sep;
  const indexPath = path.join(resolvedDist, 'index.html');
  let cachedIndexHtml: string | null = null;

  const readIndexHtml = (): string | null => {
    if (cachedIndexHtml !== null) return cachedIndexHtml;
    try {
      const stat = fs.lstatSync(indexPath);
      if (stat.isSymbolicLink() || !stat.isFile()) return null;
      cachedIndexHtml = fs.readFileSync(indexPath, 'utf8');
      return cachedIndexHtml;
    } catch {
      return null;
    }
  };

  const sendIndexHtml = (_req: Request, res: Response): void => {
    const rawHtml = readIndexHtml();
    if (rawHtml === null) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    const explicitBase =
      options.gstaticBaseUrl !== undefined
        ? options.gstaticBaseUrl
        : (app.locals.gstaticBaseUrl as string | undefined);
    const runtimeRaw =
      explicitBase !== undefined ? explicitBase : process.env.GSTATIC_BASE_URL;
    const effectiveRawBase =
      runtimeRaw !== undefined
        ? runtimeRaw
        : extractGstaticBaseFromHtml(rawHtml) || DEFAULT_GSTATIC_BASE_URL;
    const rendered = injectGstaticIntoHtml(rawHtml, effectiveRawBase);
    res.setHeader('Cache-Control', 'no-cache');
    res.type('text/html; charset=utf-8').status(200).send(rendered);
  };

  // Guard against traversal, null bytes, encoded separators, dotfiles, and symlinks.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }

    const rawUrl = req.originalUrl.split('?')[0] || '/';
    if (
      rawUrl.includes('\0') ||
      rawUrl.includes('\\') ||
      /%2e|%2f|%5c|%00/i.test(rawUrl)
    ) {
      res.status(400).json({ error: 'Invalid request path.' });
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).json({ error: 'Invalid request path.' });
      return;
    }

    const segments = decodedPath.split('/').filter(Boolean);
    if (segments.some((seg) => seg === '..' || seg.startsWith('.'))) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }

    const candidate = path.resolve(resolvedDist, ...segments);
    if (candidate !== resolvedDist && !candidate.startsWith(distPrefix)) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }

    if (candidate !== resolvedDist) {
      try {
        const stat = fs.lstatSync(candidate);
        if (stat.isSymbolicLink()) {
          res.status(404).json({ error: 'Not found.' });
          return;
        }
      } catch {
        // Non-existent path falls through to SPA index.html if appropriate.
      }
    }

    next();
  });

  app.use(
    '/assets',
    express.static(path.join(resolvedDist, 'assets'), {
      dotfiles: 'ignore',
      index: false,
      immutable: true,
      maxAge: '1y',
      fallthrough: false,
    }),
  );

  app.get(['/', '/index.html'], sendIndexHtml);

  app.use(
    express.static(resolvedDist, {
      dotfiles: 'ignore',
      index: false,
    }),
  );

  app.get('/favicon.ico', (_req: Request, res: Response) => {
    res.status(204).end();
  });

  app.get('*', (req: Request, res: Response) => {
    // Missing asset file extensions return 404 rather than index.html HTML.
    if (path.extname(req.path)) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    sendIndexHtml(req, res);
  });

  // Handle fallthrough:false 404s from /assets cleanly as JSON.
  app.use(
    (err: unknown, _req: Request, res: Response, next: NextFunction): void => {
      if (!err || res.headersSent) {
        next(err);
        return;
      }
      const status = (err as { status?: number; statusCode?: number }).status ??
        (err as { statusCode?: number }).statusCode;
      if (status === 404) {
        res.status(404).json({ error: 'Asset not found.' });
        return;
      }
      res.status(500).json({ error: 'Internal server error.' });
    },
  );
}
