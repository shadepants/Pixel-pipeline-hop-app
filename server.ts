import 'dotenv/config';
import path from 'node:path';
import { createApiApp, mountStaticDist } from './server/app.ts';
import {
  resolveRuntimeMode,
  shouldMountViteDevMiddleware,
} from './server/security.ts';

function resolvePort(): number {
  const raw = process.env.PORT;
  if (raw === undefined || raw.trim() === '') return 3000;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
    return parsed;
  }
  return 3000;
}

async function startServer(): Promise<void> {
  const mode = resolveRuntimeMode();
  if (mode === 'unconfigured') {
    // Fail closed (audit P1-8): missing production env must never silently
    // ship the Vite dev server + unauthenticated generation API.
    console.error(
      'Refusing to start: runtime is neither production (set K_SERVICE, ' +
        'APP_URL, or NODE_ENV=production) nor explicit dev (VITE_DEV=true ' +
        'and NODE_ENV=development, as `npm run dev` sets).',
    );
    process.exit(1);
  }

  const app = createApiApp();

  if (shouldMountViteDevMiddleware()) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    mountStaticDist(app, distPath);
  }

  const port = resolvePort();
  const server = app.listen(port, '0.0.0.0', () => {
    const addr = server.address();
    const boundPort =
      typeof addr === 'object' && addr !== null ? addr.port : port;
    console.log(`Sprite Hop server listening on port ${boundPort}`);
  });
  server.requestTimeout = 310_000;
  server.headersTimeout = 315_000;
}

void startServer();
