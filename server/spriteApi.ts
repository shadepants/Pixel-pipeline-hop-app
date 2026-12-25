import { inflateSync } from 'node:zlib';
import type { Request, Response } from 'express';
import {
  assertValidThinkingLevel,
  buildCellRegenPromptForGrid,
  buildGridFramePrompt,
  buildSheetGridPrompt,
  buildSpritePrompt,
  MAX_ACTION_LENGTH,
  sanitizeActionLabel,
} from '../src/lib/prompts.ts';
import type {
  ApiGenerationMode,
  GameView,
  GridSize,
  SpriteFrameKey,
} from '../src/types.ts';
import {
  decodeStrictBase64,
  getGeminiApiKey,
  matchesImageMagicBytes,
  MAX_DECODED_IMAGE_BYTES,
  redactApiKey,
  resolveAllowedModel,
  safeErrorStatus,
} from './security.ts';

export const IMAGE_MODEL = 'gemini-nano-banana-3';
export const ALLOWED_MODELS: ReadonlySet<string> = new Set([IMAGE_MODEL]);
export const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);
export const ALLOWED_VIEWS: ReadonlySet<GameView> = new Set([
  'platformer',
  'isometric',
  'top-down',
]);

export type ApiPose = 'idle' | 'walk1' | 'walk2' | 'action';

export const ALLOWED_POSES: ReadonlySet<ApiPose> = new Set([
  'idle',
  'walk1',
  'walk2',
  'action',
]);

export const ALLOWED_MODES: ReadonlySet<ApiGenerationMode> = new Set([
  'frame',
  'sheet',
  'cell',
]);

export const ALLOWED_GRID_SIZES: ReadonlySet<GridSize> = new Set([2, 3, 4]);
export const MIN_CELL_INDEX = 0;
export const MAX_CELL_INDEX = 15;

const ALLOWED_REQUEST_FIELDS: ReadonlySet<string> = new Set([
  'mode',
  'gridSize',
  'cellIndex',
  'imageData',
  'mimeType',
  'sheetImageData',
  'sheetMimeType',
  'view',
  'pose',
  'actionLabel',
]);

const INTERACTIONS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions';
const RETRYABLE_UPSTREAM_STATUSES = new Set([500, 502, 503, 504]);
/**
 * Hard cap on billed upstream generations per logical call (audit P1-2):
 * at most 2 Interactions attempts + 1 generateContent fallback = 3 total,
 * under one overall deadline. The attempt count is returned to the client
 * (`attempts`) so UI labels can state the real cost.
 */
export const MAX_UPSTREAM_ATTEMPTS = 3;
const MAX_INTERACTIONS_ATTEMPTS = 2;
const UPSTREAM_TIMEOUT_MS = 65_000;
const UPSTREAM_TOTAL_DEADLINE_MS = 150_000;
/** Cap on upstream JSON body before parsing (audit P1-6). */
export const MAX_UPSTREAM_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_UPSTREAM_IMAGE_DIMENSION = 4096;
const DEFAULT_RETRY_AFTER_SECONDS = '15';
const MIN_RETRY_AFTER_SECONDS = 1;
const MAX_RETRY_AFTER_SECONDS = 120;

export function sanitizeRetryAfter(
  raw: string | null | undefined,
  nowMs: number = Date.now(),
): string {
  if (typeof raw !== 'string') return DEFAULT_RETRY_AFTER_SECONDS;
  if (/[\r\n\u0000-\u001f\u007f]/.test(raw)) {
    return DEFAULT_RETRY_AFTER_SECONDS;
  }
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_RETRY_AFTER_SECONDS;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) {
      return DEFAULT_RETRY_AFTER_SECONDS;
    }
    const clamped = Math.min(
      MAX_RETRY_AFTER_SECONDS,
      Math.max(MIN_RETRY_AFTER_SECONDS, Math.round(seconds)),
    );
    return String(clamped);
  }

  // Reject signed or decimal numeric strings before Date.parse, which accepts
  // some numeric strings loosely in V8.
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    return DEFAULT_RETRY_AFTER_SECONDS;
  }

  // Parse RFC 9110 HTTP-date delta seconds.
  if (/[a-zA-Z]/.test(trimmed)) {
    const targetMs = Date.parse(trimmed);
    if (Number.isFinite(targetMs)) {
      const deltaSec = Math.ceil((targetMs - nowMs) / 1000);
      if (!Number.isFinite(deltaSec) || deltaSec < 0) {
        return DEFAULT_RETRY_AFTER_SECONDS;
      }
      const clamped = Math.min(
        MAX_RETRY_AFTER_SECONDS,
        Math.max(MIN_RETRY_AFTER_SECONDS, deltaSec),
      );
      return String(clamped);
    }
  }

  return DEFAULT_RETRY_AFTER_SECONDS;
}

interface ExtractedImage {
  data: string;
  mimeType: 'image/png';
}

function generateContentEndpoint(modelId: string): string {
  const safeModel = resolveAllowedModel(modelId, ALLOWED_MODELS, IMAGE_MODEL);
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    safeModel,
  )}:generateContent`;
}

function extractImageFromInteractionsPayload(
  payload: unknown,
): ExtractedImage | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;

  if (Array.isArray(root.steps)) {
    for (let i = root.steps.length - 1; i >= 0; i -= 1) {
      const step = root.steps[i] as Record<string, unknown> | undefined;
      if (!step || step.type !== 'model_output') continue;
      const content = step.content;
      if (Array.isArray(content)) {
        for (let j = content.length - 1; j >= 0; j -= 1) {
          const item = content[j] as Record<string, unknown> | undefined;
          if (
            item &&
            item.type === 'image' &&
            typeof item.data === 'string' &&
            item.data.length > 0
          ) {
            return { data: item.data, mimeType: 'image/png' };
          }
        }
      }
    }
  }

  if (Array.isArray(root.outputs)) {
    for (let i = root.outputs.length - 1; i >= 0; i -= 1) {
      const out = root.outputs[i] as Record<string, unknown> | undefined;
      if (!out) continue;
      if (
        out.type === 'image' &&
        typeof out.data === 'string' &&
        out.data.length > 0
      ) {
        return { data: out.data, mimeType: 'image/png' };
      }
      if (Array.isArray(out.content)) {
        for (let j = out.content.length - 1; j >= 0; j -= 1) {
          const item = out.content[j] as Record<string, unknown> | undefined;
          if (
            item &&
            item.type === 'image' &&
            typeof item.data === 'string' &&
            item.data.length > 0
          ) {
            return { data: item.data, mimeType: 'image/png' };
          }
        }
      }
    }
  }

  return null;
}

function extractImageFromGenerateContentPayload(
  payload: unknown,
): ExtractedImage | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  if (!Array.isArray(root.candidates)) return null;

  for (const candidate of root.candidates) {
    const content = (candidate as Record<string, unknown> | undefined)
      ?.content as Record<string, unknown> | undefined;
    const parts = content?.parts;
    if (!Array.isArray(parts)) continue;
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const part = parts[i] as Record<string, unknown> | undefined;
      if (!part || part.thought) continue;
      const inline = (part.inlineData ?? part.inline_data) as
        | Record<string, unknown>
        | undefined;
      if (
        inline &&
        typeof inline.data === 'string' &&
        inline.data.length > 0
      ) {
        return { data: inline.data, mimeType: 'image/png' };
      }
    }
  }
  return null;
}


export type UpstreamPngValidation =
  | { ok: true; width: number; height: number }
  | { ok: false; reason: string };

/**
 * Validate a generated image before forwarding it (audit P1-6): strict
 * base64 is checked by the caller; here: size cap, PNG magic, IHDR
 * dimensions (square, bounded — 1:1 was requested), and actual
 * transparency (alpha channel / tRNS plus, for 8/16-bit alpha types, a
 * decoded scan for at least one non-opaque pixel). Transparency was
 * requested from the model; previously it was never verified.
 */
export function validateUpstreamPng(buf: Buffer): UpstreamPngValidation {
  if (buf.byteLength === 0 || buf.byteLength > MAX_DECODED_IMAGE_BYTES) {
    return { ok: false, reason: 'size' };
  }
  if (!matchesImageMagicBytes(buf, 'image/png') || buf.byteLength < 33) {
    return { ok: false, reason: 'not-png' };
  }
  // IHDR must be the first chunk.
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') {
    return { ok: false, reason: 'no-ihdr' };
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  const interlace = buf[28];
  if (
    width === 0 ||
    height === 0 ||
    width > MAX_UPSTREAM_IMAGE_DIMENSION ||
    height > MAX_UPSTREAM_IMAGE_DIMENSION
  ) {
    return { ok: false, reason: 'dimensions' };
  }
  if (width !== height) {
    return { ok: false, reason: 'non-square' };
  }

  const idat: Buffer[] = [];
  let hasTrns = false;
  let offset = 8;
  while (offset + 12 <= buf.byteLength) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    if (dataStart + length + 4 > buf.byteLength) {
      return { ok: false, reason: 'truncated-chunk' };
    }
    if (type === 'IDAT') idat.push(buf.subarray(dataStart, dataStart + length));
    if (type === 'tRNS') hasTrns = true;
    if (type === 'IEND') break;
    offset = dataStart + length + 4;
  }
  if (idat.length === 0) return { ok: false, reason: 'no-idat' };

  const hasAlphaChannel = colorType === 4 || colorType === 6;
  if (!hasAlphaChannel && !hasTrns) {
    return { ok: false, reason: 'opaque-no-alpha' };
  }
  if (!hasAlphaChannel) {
    // tRNS transparency on palette/grey/RGB: presence verified; per-pixel
    // scan not implemented for these types.
    return { ok: true, width, height };
  }
  if (interlace === 1 || (bitDepth !== 8 && bitDepth !== 16)) {
    // Alpha channel verified; Adam7 / sub-byte pixel scan not implemented.
    return { ok: true, width, height };
  }

  const channels = colorType === 6 ? 4 : 2;
  const bytesPerChannel = bitDepth / 8;
  const bpp = channels * bytesPerChannel;
  const rowBytes = width * bpp;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), {
      maxOutputLength: height * (rowBytes + 1),
    });
  } catch {
    return { ok: false, reason: 'inflate-failed' };
  }
  if (raw.byteLength < height * (rowBytes + 1)) {
    return { ok: false, reason: 'short-image-data' };
  }

  const alphaOffset = (channels - 1) * bytesPerChannel;
  let prevRow = Buffer.alloc(rowBytes);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (rowBytes + 1);
    const filter = raw[rowStart];
    const row = Buffer.from(raw.subarray(rowStart + 1, rowStart + 1 + rowBytes));
    for (let x = 0; x < rowBytes; x += 1) {
      const left = x >= bpp ? row[x - bpp] : 0;
      const up = prevRow[x];
      const upLeft = x >= bpp ? prevRow[x - bpp] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) {
        return { ok: false, reason: 'bad-filter' };
      }
      row[x] = (row[x] + predictor) & 0xff;
    }
    for (let x = alphaOffset; x < rowBytes; x += bpp) {
      if (row[x] < 0xff) return { ok: true, width, height };
    }
    prevRow = row;
  }
  return { ok: false, reason: 'fully-opaque' };
}

/** Read an upstream JSON body with a hard byte cap (audit P1-6). */
export async function readUpstreamJson(
  response: globalThis.Response,
  maxBytes: number = MAX_UPSTREAM_RESPONSE_BYTES,
): Promise<unknown> {
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) {
      throw new Error('Upstream response too large');
    }
    return JSON.parse(text) as unknown;
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Upstream response too large');
      }
      chunks.push(Buffer.from(value));
    }
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

/** Extract + validate; returns null (→422) on any validation failure. */
function validatedExtractedImage(
  extracted: ExtractedImage | null,
): ExtractedImage | null {
  if (!extracted) return null;
  const decoded = decodeStrictBase64(extracted.data);
  if (!decoded) return null;
  const verdict = validateUpstreamPng(decoded);
  if (!verdict.ok) {
    console.warn(`[generate-frame] upstream image rejected: ${verdict.reason}`);
    return null;
  }
  return extracted;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function stripControlCharacters(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
}

function poseToInternalFrame(pose: ApiPose): SpriteFrameKey {
  return pose === 'action' ? 'jump' : pose;
}

interface ParsedGenerateFrameRequest {
  mode: ApiGenerationMode;
  mimeType: string;
  view: GameView;
  pose: ApiPose;
  gridSize: GridSize;
  cellIndex?: number;
  isExtendedChainingFrame: boolean;
  actionLabel?: string;
  imageData: string;
  sheetImageData?: string;
  sheetMimeType?: string;
}

type ParseRequestResult =
  | { ok: true; value: ParsedGenerateFrameRequest }
  | { ok: false; status: number; error: string };

function parseGenerateFrameRequest(body: unknown): ParseRequestResult {
  const raw =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;

  if (!raw) {
    return {
      ok: false,
      status: 400,
      error: 'Request body must be a JSON object.',
    };
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_REQUEST_FIELDS.has(key)) {
      return {
        ok: false,
        status: 400,
        error: `Unexpected field "${key}".`,
      };
    }
  }

  const rawMode = raw.mode === undefined ? 'frame' : raw.mode;
  if (
    typeof rawMode !== 'string' ||
    !ALLOWED_MODES.has(rawMode as ApiGenerationMode)
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid mode. Allowed values: frame, sheet, cell.',
    };
  }
  const mode = rawMode as ApiGenerationMode;

  if (typeof raw.mimeType !== 'string' || !raw.mimeType.trim()) {
    return {
      ok: false,
      status: 400,
      error: 'Missing or invalid image MIME type.',
    };
  }
  const mimeType = raw.mimeType.trim().toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return {
      ok: false,
      status: 415,
      error: 'Unsupported image MIME type. Use PNG, JPEG, or WebP.',
    };
  }

  if (
    typeof raw.view !== 'string' ||
    !ALLOWED_VIEWS.has(raw.view as GameView)
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid view. Allowed values: platformer, isometric, top-down.',
    };
  }
  const view = raw.view as GameView;

  let pose: ApiPose = 'idle';
  let gridSize: GridSize = 2;
  let cellIndex: number | undefined;
  let isExtendedChainingFrame = false;

  if (mode === 'frame') {
    if (
      raw.sheetImageData !== undefined ||
      raw.sheetMimeType !== undefined
    ) {
      return {
        ok: false,
        status: 400,
        error: 'Unexpected sheet image fields for single-frame mode.',
      };
    }

    if (raw.gridSize !== undefined) {
      if (
        raw.pose !== undefined ||
        typeof raw.gridSize !== 'number' ||
        !Number.isInteger(raw.gridSize) ||
        (raw.gridSize !== 3 && raw.gridSize !== 4)
      ) {
        return {
          ok: false,
          status: 400,
          error:
            'Invalid gridSize for grid chaining frame mode. Allowed values: 3, 4.',
        };
      }
      gridSize = raw.gridSize;
      const maxIndex = gridSize * gridSize - 1;
      if (
        typeof raw.cellIndex !== 'number' ||
        !Number.isInteger(raw.cellIndex) ||
        raw.cellIndex < MIN_CELL_INDEX ||
        raw.cellIndex > maxIndex
      ) {
        return {
          ok: false,
          status: 400,
          error: `Invalid cellIndex for ${gridSize}x${gridSize} frame mode. Must be an integer from ${MIN_CELL_INDEX} to ${maxIndex}.`,
        };
      }
      cellIndex = raw.cellIndex;
      isExtendedChainingFrame = true;
    } else {
      if (raw.cellIndex !== undefined) {
        return {
          ok: false,
          status: 400,
          error: 'Unexpected cellIndex for legacy single-frame mode.',
        };
      }
      if (
        typeof raw.pose !== 'string' ||
        !ALLOWED_POSES.has(raw.pose as ApiPose)
      ) {
        return {
          ok: false,
          status: 400,
          error: 'Invalid pose. Allowed values: idle, walk1, walk2, action.',
        };
      }
      pose = raw.pose as ApiPose;
    }
  } else if (mode === 'sheet') {
    if (
      raw.cellIndex !== undefined ||
      raw.sheetImageData !== undefined ||
      raw.sheetMimeType !== undefined ||
      raw.pose !== undefined
    ) {
      return {
        ok: false,
        status: 400,
        error: 'Unexpected cell or pose fields for sheet mode.',
      };
    }
    if (
      typeof raw.gridSize !== 'number' ||
      !Number.isInteger(raw.gridSize) ||
      !ALLOWED_GRID_SIZES.has(raw.gridSize as GridSize)
    ) {
      return {
        ok: false,
        status: 400,
        error: 'Invalid gridSize. Allowed values: 2, 3, 4.',
      };
    }
    gridSize = raw.gridSize as GridSize;
  } else {
    // mode === 'cell'
    if (raw.pose !== undefined) {
      return {
        ok: false,
        status: 400,
        error: 'Unexpected pose field for cell regeneration mode.',
      };
    }
    if (raw.gridSize !== undefined) {
      if (
        typeof raw.gridSize !== 'number' ||
        !Number.isInteger(raw.gridSize) ||
        !ALLOWED_GRID_SIZES.has(raw.gridSize as GridSize)
      ) {
        return {
          ok: false,
          status: 400,
          error: 'Invalid gridSize. Allowed values: 2, 3, 4.',
        };
      }
      gridSize = raw.gridSize as GridSize;
    }
    const maxIndex = gridSize * gridSize - 1;
    if (
      typeof raw.cellIndex !== 'number' ||
      !Number.isInteger(raw.cellIndex) ||
      raw.cellIndex < MIN_CELL_INDEX ||
      raw.cellIndex > maxIndex
    ) {
      return {
        ok: false,
        status: 400,
        error: `Invalid cellIndex for ${gridSize}x${gridSize} grid. Must be an integer from ${MIN_CELL_INDEX} to ${maxIndex}.`,
      };
    }
    cellIndex = raw.cellIndex;
  }

  let actionLabel: string | undefined;
  if (raw.actionLabel !== undefined) {
    if (
      typeof raw.actionLabel !== 'string' ||
      raw.actionLabel.length > MAX_ACTION_LENGTH
    ) {
      return {
        ok: false,
        status: 400,
        error: `Invalid actionLabel. Must be a string of at most ${MAX_ACTION_LENGTH} characters.`,
      };
    }
    actionLabel = sanitizeActionLabel(stripControlCharacters(raw.actionLabel));
  }

  const decoded = decodeStrictBase64(raw.imageData);
  if (!decoded) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid base64 imageData payload.',
    };
  }
  if (decoded.byteLength > MAX_DECODED_IMAGE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'The reference image is too large. Keep uploads under 6 MB.',
    };
  }
  if (!matchesImageMagicBytes(decoded, mimeType)) {
    return {
      ok: false,
      status: 400,
      error: 'Image bytes do not match the declared MIME type.',
    };
  }
  const imageData = raw.imageData as string;

  let sheetImageData: string | undefined;
  let sheetMimeType: string | undefined;
  if (mode === 'cell') {
    if (typeof raw.sheetMimeType !== 'string' || !raw.sheetMimeType.trim()) {
      return {
        ok: false,
        status: 400,
        error:
          'Missing or invalid sheetMimeType for dual-reference cell regeneration.',
      };
    }
    const normalizedSheetMime = raw.sheetMimeType.trim().toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(normalizedSheetMime)) {
      return {
        ok: false,
        status: 415,
        error: 'Unsupported sheet image MIME type. Use PNG, JPEG, or WebP.',
      };
    }
    const decodedSheet = decodeStrictBase64(raw.sheetImageData);
    if (!decodedSheet) {
      return {
        ok: false,
        status: 400,
        error: 'Invalid base64 sheetImageData payload.',
      };
    }
    if (
      decodedSheet.byteLength > MAX_DECODED_IMAGE_BYTES ||
      decoded.byteLength + decodedSheet.byteLength > MAX_DECODED_IMAGE_BYTES
    ) {
      return {
        ok: false,
        status: 413,
        error: 'Combined reference images exceed the 6 MB upload limit.',
      };
    }
    if (!matchesImageMagicBytes(decodedSheet, normalizedSheetMime)) {
      return {
        ok: false,
        status: 400,
        error: 'Sheet image bytes do not match the declared sheetMimeType.',
      };
    }
    sheetImageData = raw.sheetImageData as string;
    sheetMimeType = normalizedSheetMime;
  }

  return {
    ok: true,
    value: {
      mode,
      mimeType,
      view,
      pose,
      gridSize,
      cellIndex,
      isExtendedChainingFrame,
      actionLabel,
      imageData,
      sheetImageData,
      sheetMimeType,
    },
  };
}

interface GenerationPlan {
  model: string;
  thinkingLevel: 'minimal' | 'medium';
  prompt: string;
}

function resolveGenerationPlan(
  parsed: ParsedGenerateFrameRequest,
): GenerationPlan {
  const model = resolveAllowedModel(IMAGE_MODEL, ALLOWED_MODELS, IMAGE_MODEL);
  const thinkingLevel: 'minimal' | 'medium' =
    parsed.mode === 'sheet'
      ? 'medium'
      : parsed.mode === 'cell'
        ? 'medium'
        : parsed.isExtendedChainingFrame
          ? parsed.cellIndex === 0
            ? 'medium'
            : 'minimal'
          : parsed.pose === 'idle'
            ? 'medium'
            : 'minimal';
  assertValidThinkingLevel(thinkingLevel);

  const prompt =
    parsed.mode === 'sheet'
      ? buildSheetGridPrompt(parsed.view, parsed.gridSize, parsed.actionLabel)
      : parsed.mode === 'cell'
        ? buildCellRegenPromptForGrid(
            parsed.view,
            parsed.gridSize,
            parsed.cellIndex ?? 0,
            parsed.actionLabel,
          )
        : parsed.isExtendedChainingFrame &&
            (parsed.gridSize === 3 || parsed.gridSize === 4)
          ? buildGridFramePrompt(
              parsed.view,
              parsed.gridSize,
              parsed.cellIndex ?? 0,
              parsed.actionLabel,
            )
          : buildSpritePrompt(
              parsed.view,
              poseToInternalFrame(parsed.pose),
              parsed.actionLabel,
            );

  return { model, thinkingLevel, prompt };
}

interface UpstreamCallContext {
  parsed: ParsedGenerateFrameRequest;
  plan: GenerationPlan;
  apiKey: string;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
  deadlineAt: number;
  state: { attempts: number };
}

type InteractionsOutcome =
  | { kind: 'success'; image: ExtractedImage }
  | { kind: 'rate_limited'; retryAfter: string | null }
  | { kind: 'failed'; status: number; shouldTryFallback: boolean };

function remainingAttemptTimeoutMs(deadlineAt: number): number {
  return Math.max(1, Math.min(UPSTREAM_TIMEOUT_MS, deadlineAt - Date.now()));
}

async function callInteractionsUpstream(
  ctx: UpstreamCallContext,
): Promise<InteractionsOutcome> {
  const { parsed, plan, apiKey, fetchImpl, signal, deadlineAt, state } = ctx;

  const interactionsInput: Array<Record<string, unknown>> = [
    {
      type: 'image',
      data: parsed.imageData,
      mime_type: parsed.mimeType,
    },
  ];
  if (parsed.sheetImageData && parsed.sheetMimeType) {
    interactionsInput.push({
      type: 'image',
      data: parsed.sheetImageData,
      mime_type: parsed.sheetMimeType,
    });
  }
  interactionsInput.push({
    type: 'text',
    text: plan.prompt,
  });

  const interactionsBody = JSON.stringify({
    model: plan.model,
    input: interactionsInput,
    response_format: {
      type: 'image',
      background: 'transparent',
      mime_type: 'image/png',
      aspect_ratio: '1:1',
      image_size: '1K',
    },
    generation_config: {
      thinking_level: plan.thinkingLevel,
    },
  });

  let lastStatus = 500;
  let shouldTryFallback = false;

  for (
    let attempt = 0;
    attempt < MAX_INTERACTIONS_ATTEMPTS &&
    state.attempts < MAX_UPSTREAM_ATTEMPTS;
    attempt += 1
  ) {
    if (Date.now() >= deadlineAt) break;
    state.attempts += 1;

    const response = await fetchImpl(INTERACTIONS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: interactionsBody,
      redirect: 'error',
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(remainingAttemptTimeoutMs(deadlineAt)),
      ]),
    });

    lastStatus = response.status;
    const retryAfter = response.headers.get('retry-after');

    if (response.ok) {
      let payload: unknown = await readUpstreamJson(response);
      const extracted = validatedExtractedImage(
        extractImageFromInteractionsPayload(payload),
      );
      // Drop large upstream signatures/thoughts immediately before responding.
      payload = null;
      if (extracted) {
        return { kind: 'success', image: extracted };
      }
      lastStatus = 422;
      break;
    }

    await response.body?.cancel();

    if (lastStatus === 429) {
      return { kind: 'rate_limited', retryAfter };
    }

    if (!RETRYABLE_UPSTREAM_STATUSES.has(lastStatus)) {
      break;
    }

    shouldTryFallback = true;
    if (attempt < MAX_INTERACTIONS_ATTEMPTS - 1) {
      const baseDelay = 750 * Math.pow(2, attempt);
      const jitter = Math.round(baseDelay * (0.75 + Math.random() * 0.5));
      const remaining = deadlineAt - Date.now();
      if (remaining <= 0) break;
      await sleepWithAbort(Math.min(jitter, remaining), signal);
    }
  }

  return { kind: 'failed', status: lastStatus, shouldTryFallback };
}

type FallbackOutcome =
  | { kind: 'success'; image: ExtractedImage }
  | { kind: 'rate_limited'; retryAfter: string | null }
  | { kind: 'failed'; status: number };

async function callGenerateContentFallback(
  ctx: UpstreamCallContext,
): Promise<FallbackOutcome> {
  const { parsed, plan, apiKey, fetchImpl, signal, deadlineAt, state } = ctx;

  const fallbackParts: Array<Record<string, unknown>> = [
    {
      inlineData: {
        mimeType: parsed.mimeType,
        data: parsed.imageData,
      },
    },
  ];
  if (parsed.sheetImageData && parsed.sheetMimeType) {
    fallbackParts.push({
      inlineData: {
        mimeType: parsed.sheetMimeType,
        data: parsed.sheetImageData,
      },
    });
  }
  fallbackParts.push({
    text: plan.prompt,
  });

  const fallbackBody = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: fallbackParts,
      },
    ],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: {
        aspectRatio: '1:1',
        imageSize: '1K',
        background: 'TRANSPARENT',
      },
      thinkingConfig: {
        thinkingLevel: plan.thinkingLevel.toUpperCase(),
      },
    },
  });

  state.attempts += 1;
  const fallbackRes = await fetchImpl(generateContentEndpoint(plan.model), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: fallbackBody,
    redirect: 'error',
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(remainingAttemptTimeoutMs(deadlineAt)),
    ]),
  });

  const status = fallbackRes.status;
  const retryAfter = fallbackRes.headers.get('retry-after');

  if (fallbackRes.ok) {
    let payload: unknown = await readUpstreamJson(fallbackRes);
    const extracted = validatedExtractedImage(
      extractImageFromGenerateContentPayload(payload),
    );
    // Drop large upstream thoughtSignature blobs immediately.
    payload = null;
    if (extracted) {
      return { kind: 'success', image: extracted };
    }
    return { kind: 'failed', status: 422 };
  }

  await fallbackRes.body?.cancel();
  if (status === 429) {
    return { kind: 'rate_limited', retryAfter };
  }
  return { kind: 'failed', status };
}

function sendRateLimitedResponse(
  res: Response,
  retryAfter: string | null,
  attempts: number,
): void {
  res.setHeader('Retry-After', sanitizeRetryAfter(retryAfter));
  res.status(429).json({
    error: 'Rate or quota limit reached. Wait a moment and try again.',
    attempts,
  });
}

function sendMappedUpstreamError(
  res: Response,
  lastStatus: number,
  attempts: number,
): void {
  const mappedStatus = safeErrorStatus(lastStatus);
  const messages: Record<number, string> = {
    400: 'The generation request was rejected. Try another character or action.',
    401: 'The server API key is unauthorized or lacks access to Nano Banana 3.',
    404: 'Nano Banana 3 is unavailable for this API key.',
    422: 'Nano Banana 3 returned no transparent PNG image. Try another character or action.',
  };
  const retryable = mappedStatus === 500;
  res.status(mappedStatus).json({
    error:
      messages[mappedStatus] ||
      'Could not generate sprite frame. Try again in a moment.',
    attempts,
    ...(retryable ? { retryable: true } : {}),
  });
}

export async function handleGenerateFrame(
  req: Request,
  res: Response,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  const parsedResult = parseGenerateFrameRequest(req.body);
  if (!parsedResult.ok) {
    res.status(parsedResult.status).json({ error: parsedResult.error });
    return;
  }
  const parsed = parsedResult.value;

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    res.status(500).json({
      error: 'Gemini API key is not configured on the server.',
    });
    return;
  }

  const plan = resolveGenerationPlan(parsed);

  const requestAbort = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      requestAbort.abort();
    }
  };
  res.on('close', onClose);

  const state = { attempts: 0 };
  const deadlineAt = Date.now() + UPSTREAM_TOTAL_DEADLINE_MS;
  const ctx: UpstreamCallContext = {
    parsed,
    plan,
    apiKey,
    fetchImpl,
    signal: requestAbort.signal,
    deadlineAt,
    state,
  };

  try {
    const primary = await callInteractionsUpstream(ctx);
    if (primary.kind === 'success') {
      res.status(200).json({
        mimeType: primary.image.mimeType,
        data: primary.image.data,
        model: plan.model,
        attempts: state.attempts,
      });
      return;
    }
    if (primary.kind === 'rate_limited') {
      sendRateLimitedResponse(res, primary.retryAfter, state.attempts);
      return;
    }

    let lastStatus = primary.status;
    if (
      primary.shouldTryFallback &&
      state.attempts < MAX_UPSTREAM_ATTEMPTS &&
      Date.now() < deadlineAt
    ) {
      const fallback = await callGenerateContentFallback(ctx);
      if (fallback.kind === 'success') {
        res.status(200).json({
          mimeType: fallback.image.mimeType,
          data: fallback.image.data,
          model: plan.model,
          attempts: state.attempts,
        });
        return;
      }
      if (fallback.kind === 'rate_limited') {
        sendRateLimitedResponse(res, fallback.retryAfter, state.attempts);
        return;
      }
      lastStatus = fallback.status;
    }

    sendMappedUpstreamError(res, lastStatus, state.attempts);
  } catch (err) {
    if (requestAbort.signal.aborted || res.writableEnded) {
      return;
    }
    const isTimeout =
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError');
    console.warn('[generate-frame] error:', redactApiKey(err, apiKey));
    res.status(500).json({
      error: isTimeout
        ? 'Nano Banana 3 timed out. Try generating again.'
        : 'Could not generate sprite frame. Try again in a moment.',
      attempts: state.attempts,
      retryable: true,
    });
  } finally {
    res.off('close', onClose);
  }
}
