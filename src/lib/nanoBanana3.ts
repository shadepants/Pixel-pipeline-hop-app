import type { GameView, GridSize, SpriteFrameKey } from '../types.ts';

export const IMAGE_MODEL = 'gemini-nano-banana-3';

const GENERATE_FRAME_ENDPOINT = '/api/generate-frame';
const REQUEST_TIMEOUT_MS = 135_000;
const MAX_NETWORK_RETRIES = 1;

export type ApiPose = 'idle' | 'walk1' | 'walk2' | 'action';

export interface GeneratedSpriteImage {
  base64: string;
  mimeType: string;
  model: string;
}

export class NanoBananaApiError extends Error {
  readonly status?: number;
  readonly isRetryable: boolean;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    options: {
      status?: number;
      isRetryable?: boolean;
      retryAfterSeconds?: number;
    } = {},
  ) {
    super(message);
    this.name = 'NanoBananaApiError';
    this.status = options.status;
    this.isRetryable = Boolean(options.isRetryable);
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function frameKeyToApiPose(frame: SpriteFrameKey): ApiPose {
  return frame === 'jump' ? 'action' : frame;
}

export function parseRetryAfterSeconds(
  rawHeader: string | null,
  nowMs = Date.now(),
): number | undefined {
  if (!rawHeader) return undefined;
  const trimmed = rawHeader.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds > 0
      ? Math.min(300, Math.ceil(seconds))
      : 1;
  }

  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - nowMs) / 1000);
    return Math.min(300, Math.max(1, diffSec));
  }

  return undefined;
}

function isTransientNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError') return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed')
  );
}

function isJsonResponse(response: Response): boolean {
  const ct = response.headers.get('content-type') || '';
  return ct.toLowerCase().includes('application/json');
}

async function readErrorPayload(
  response: Response,
): Promise<{ message?: string; retryable?: boolean }> {
  if (!isJsonResponse(response)) {
    return {};
  }
  try {
    const parsed = (await response.json()) as {
      error?: unknown;
      retryable?: unknown;
    };
    const message =
      typeof parsed?.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : undefined;
    const retryable = Boolean(parsed?.retryable);
    return { message, retryable };
  } catch {
    return {};
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(
    () => controller.abort(new DOMException('Request timed out', 'TimeoutError')),
    REQUEST_TIMEOUT_MS,
  );
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

function buildFriendlyErrorMessage(
  status: number,
  serverMessage: string | undefined,
  retryAfterSeconds: number | undefined,
): string {
  if (status === 429) {
    if (retryAfterSeconds) {
      return `Too many requests right now. Wait ${retryAfterSeconds}s and try again.`;
    }
    return (
      serverMessage || 'Too many requests right now. Wait a moment and try again.'
    );
  }
  if (status === 413) {
    return (
      serverMessage || 'That image is too large. Try a PNG, JPEG, or WebP under 6 MB.'
    );
  }
  if (status === 415) {
    return (
      serverMessage || 'Unsupported image format. Try a PNG, JPEG, or WebP.'
    );
  }
  if (status === 401) {
    return (
      serverMessage || 'Could not authorize this request. Reload the page and try again.'
    );
  }
  if (status === 422) {
    return (
      serverMessage ||
      'Nano Banana 3 returned no transparent PNG image. Try another character or action.'
    );
  }
  return serverMessage || 'Could not generate sprite frame. Try again in a moment.';
}

async function postGenerationRequest(
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<GeneratedSpriteImage> {
  let response: Response | null = null;
  for (let attempt = 0; attempt <= MAX_NETWORK_RETRIES; attempt += 1) {
    try {
      response = await fetchWithTimeout(
        GENERATE_FRAME_ENDPOINT,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        signal,
      );
      break;
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      const isTimeout = err instanceof Error && err.name === 'TimeoutError';
      if (isTimeout) {
        throw new NanoBananaApiError(
          'Nano Banana 3 timed out. Try generating again.',
          { isRetryable: true },
        );
      }
      if (attempt < MAX_NETWORK_RETRIES && isTransientNetworkError(err)) {
        console.warn('[sprite-hop] Transient network error, retrying request:', err);
        await sleepWithAbort(700, signal);
        continue;
      }
      throw new NanoBananaApiError(
        'Network error while reaching the sprite server. Check your connection and try again.',
        { isRetryable: true },
      );
    }
  }

  if (!response) {
    throw new NanoBananaApiError('Could not reach the sprite server.', {
      isRetryable: true,
    });
  }

  if (!response.ok) {
    const retryAfterSeconds = parseRetryAfterSeconds(
      response.headers.get('retry-after'),
    );
    const { message, retryable } = await readErrorPayload(response);
    throw new NanoBananaApiError(
      buildFriendlyErrorMessage(response.status, message, retryAfterSeconds),
      {
        status: response.status,
        isRetryable: retryable || response.status === 429 || response.status >= 500,
        retryAfterSeconds,
      },
    );
  }

  if (!isJsonResponse(response)) {
    throw new NanoBananaApiError(
      'Received an unexpected response from the sprite server. Try again.',
      { status: response.status, isRetryable: true },
    );
  }

  const parsed = (await response.json()) as {
    mimeType?: unknown;
    data?: unknown;
    model?: unknown;
  };

  if (typeof parsed?.data !== 'string' || parsed.data.length === 0) {
    throw new NanoBananaApiError(
      'Nano Banana 3 returned no transparent PNG image. Try again.',
      { status: 422, isRetryable: false },
    );
  }

  return {
    base64: parsed.data,
    mimeType:
      typeof parsed.mimeType === 'string' && parsed.mimeType
        ? parsed.mimeType
        : 'image/png',
    model:
      typeof parsed.model === 'string' && parsed.model
        ? parsed.model
        : IMAGE_MODEL,
  };
}

export async function generateTransparentSpriteFrame(params: {
  referenceBase64: string;
  referenceMimeType: string;
  view: GameView;
  frame: SpriteFrameKey;
  actionLabel?: string;
  signal?: AbortSignal;
}): Promise<GeneratedSpriteImage> {
  const payload: Record<string, unknown> = {
    mode: 'frame',
    imageData: params.referenceBase64,
    mimeType: params.referenceMimeType,
    view: params.view,
    pose: frameKeyToApiPose(params.frame),
  };

  if (params.actionLabel !== undefined) {
    payload.actionLabel = params.actionLabel;
  }

  return postGenerationRequest(payload, params.signal);
}

export async function generateGridFrame(params: {
  referenceBase64: string;
  referenceMimeType: string;
  view: GameView;
  gridSize: 3 | 4;
  cellIndex: number;
  actionLabel?: string;
  signal?: AbortSignal;
}): Promise<GeneratedSpriteImage> {
  const payload: Record<string, unknown> = {
    mode: 'frame',
    gridSize: params.gridSize,
    cellIndex: params.cellIndex,
    imageData: params.referenceBase64,
    mimeType: params.referenceMimeType,
    view: params.view,
  };

  if (params.actionLabel !== undefined) {
    payload.actionLabel = params.actionLabel;
  }

  return postGenerationRequest(payload, params.signal);
}

export async function generateSheetGrid(params: {
  referenceBase64: string;
  referenceMimeType: string;
  view: GameView;
  gridSize: GridSize;
  actionLabel?: string;
  signal?: AbortSignal;
}): Promise<GeneratedSpriteImage> {
  const payload: Record<string, unknown> = {
    mode: 'sheet',
    gridSize: params.gridSize,
    imageData: params.referenceBase64,
    mimeType: params.referenceMimeType,
    view: params.view,
  };

  if (params.actionLabel !== undefined) {
    payload.actionLabel = params.actionLabel;
  }

  return postGenerationRequest(payload, params.signal);
}

export async function generateSheet2x2(params: {
  referenceBase64: string;
  referenceMimeType: string;
  view: GameView;
  actionLabel?: string;
  signal?: AbortSignal;
}): Promise<GeneratedSpriteImage> {
  return generateSheetGrid({ ...params, gridSize: 2 });
}

export async function regenerateSingleCell(params: {
  characterBase64: string;
  characterMimeType: string;
  sheetBase64: string;
  sheetMimeType: string;
  view: GameView;
  cellIndex: number;
  gridSize?: GridSize;
  actionLabel?: string;
  signal?: AbortSignal;
}): Promise<GeneratedSpriteImage> {
  const payload: Record<string, unknown> = {
    mode: 'cell',
    gridSize: params.gridSize ?? 2,
    cellIndex: params.cellIndex,
    imageData: params.characterBase64,
    mimeType: params.characterMimeType,
    sheetImageData: params.sheetBase64,
    sheetMimeType: params.sheetMimeType,
    view: params.view,
  };

  if (params.actionLabel !== undefined) {
    payload.actionLabel = params.actionLabel;
  }

  return postGenerationRequest(payload, params.signal);
}
