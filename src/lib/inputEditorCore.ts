import { createPixelBuffer } from './pixelPipeline.ts';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InputEditorHistoryState {
  original: ImageData;
  current: ImageData;
  undoStack: ImageData[];
  maxUndo: number;
}

export const INPUT_EDITOR_MAX_UNDO = 10;
export const DEFAULT_BLANK_CANVAS_SIZE = 512;

export function cloneImageData(src: ImageData): ImageData {
  return createPixelBuffer(
    new Uint8ClampedArray(src.data),
    src.width,
    src.height,
  );
}

/**
 * Creates a clean white paper RGBA buffer for doodling from scratch.
 */
export function createBlankCanvasBuffer(
  size = DEFAULT_BLANK_CANVAS_SIZE,
): ImageData {
  const dim = Math.max(32, Math.round(size));
  const data = new Uint8ClampedArray(dim * dim * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 253;
    data[i + 2] = 249;
    data[i + 3] = 255;
  }
  return createPixelBuffer(data, dim, dim);
}

/**
 * Crops an ImageData to an integer bounding rectangle clamped safely within image bounds.
 */
export function cropImageData(src: ImageData, rect: CropRect): ImageData {
  const x0 = Math.max(0, Math.min(src.width - 1, Math.round(rect.x)));
  const y0 = Math.max(0, Math.min(src.height - 1, Math.round(rect.y)));
  const maxW = src.width - x0;
  const maxH = src.height - y0;
  const w = Math.max(1, Math.min(maxW, Math.round(rect.width)));
  const h = Math.max(1, Math.min(maxH, Math.round(rect.height)));

  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const srcOff = ((y0 + y) * src.width + x0) * 4;
    const dstOff = y * w * 4;
    out.set(src.data.subarray(srcOff, srcOff + w * 4), dstOff);
  }
  return createPixelBuffer(out, w, h);
}

/**
 * Rotates an ImageData by exactly 90° clockwise ('cw') or counter-clockwise ('ccw').
 */
export function rotateImageData90(
  src: ImageData,
  direction: 'cw' | 'ccw',
): ImageData {
  const { width, height, data } = src;
  const outW = height;
  const outH = width;
  const out = new Uint8ClampedArray(outW * outH * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dstX = direction === 'cw' ? height - 1 - y : y;
      const dstY = direction === 'cw' ? x : width - 1 - x;
      const srcOff = (y * width + x) * 4;
      const dstOff = (dstY * outW + dstX) * 4;
      out[dstOff] = data[srcOff];
      out[dstOff + 1] = data[srcOff + 1];
      out[dstOff + 2] = data[srcOff + 2];
      out[dstOff + 3] = data[srcOff + 3];
    }
  }

  return createPixelBuffer(out, outW, outH);
}

/**
 * Flips an ImageData horizontally (left-to-right mirror).
 */
export function flipImageDataHorizontal(src: ImageData): ImageData {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dstX = width - 1 - x;
      const srcOff = (y * width + x) * 4;
      const dstOff = (y * width + dstX) * 4;
      out[dstOff] = data[srcOff];
      out[dstOff + 1] = data[srcOff + 1];
      out[dstOff + 2] = data[srcOff + 2];
      out[dstOff + 3] = data[srcOff + 3];
    }
  }

  return createPixelBuffer(out, width, height);
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : Math.round(n);
}

/**
 * Applies brightness (-100..100) and contrast (-100..100) adjustment while preserving alpha.
 * Designed to boost faint pencil sketches before AI sprite generation.
 */
export function applyBrightnessContrast(
  src: ImageData,
  brightness: number,
  contrast: number,
): ImageData {
  const b = Math.max(-100, Math.min(100, brightness));
  const c = Math.max(-100, Math.min(100, contrast));
  if (b === 0 && c === 0) {
    return cloneImageData(src);
  }

  const brightnessOffset = (b / 100) * 128;
  const cScaled = (c / 100) * 255;
  const factor = (259 * (cScaled + 255)) / (255 * (259 - cScaled));

  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data.length);

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0) {
      out[i] = data[i];
      out[i + 1] = data[i + 1];
      out[i + 2] = data[i + 2];
      out[i + 3] = 0;
      continue;
    }
    out[i] = clampByte(factor * (data[i] + brightnessOffset - 128) + 128);
    out[i + 1] = clampByte(
      factor * (data[i + 1] + brightnessOffset - 128) + 128,
    );
    out[i + 2] = clampByte(
      factor * (data[i + 2] + brightnessOffset - 128) + 128,
    );
    out[i + 3] = a;
  }

  return createPixelBuffer(out, width, height);
}

export function createInputEditorHistory(
  original: ImageData,
  maxUndo = INPUT_EDITOR_MAX_UNDO,
  initialCurrent?: ImageData,
): InputEditorHistoryState {
  const origCopy = cloneImageData(original);
  return {
    original: origCopy,
    current: initialCurrent ? cloneImageData(initialCurrent) : cloneImageData(origCopy),
    undoStack: [],
    maxUndo: Math.max(1, maxUndo),
  };
}

export function pushHistorySnapshot(
  state: InputEditorHistoryState,
  nextCurrent: ImageData,
): InputEditorHistoryState {
  const nextStack = [...state.undoStack, cloneImageData(state.current)];
  while (nextStack.length > state.maxUndo) {
    nextStack.shift();
  }
  return {
    ...state,
    current: cloneImageData(nextCurrent),
    undoStack: nextStack,
  };
}

export function undoHistory(
  state: InputEditorHistoryState,
): InputEditorHistoryState {
  if (state.undoStack.length === 0) return state;
  const nextStack = state.undoStack.slice(0, -1);
  const restored = state.undoStack[state.undoStack.length - 1];
  return {
    ...state,
    current: cloneImageData(restored),
    undoStack: nextStack,
  };
}

export function resetHistoryToOriginal(
  state: InputEditorHistoryState,
): InputEditorHistoryState {
  return pushHistorySnapshot(state, state.original);
}

/**
 * Computes a default centered 1:1 square crop box covering 85% of the shorter side.
 */
export function getDefaultSquareCrop(width: number, height: number): CropRect {
  const side = Math.max(16, Math.round(Math.min(width, height) * 0.85));
  return {
    x: Math.round((width - side) / 2),
    y: Math.round((height - side) / 2),
    width: side,
    height: side,
  };
}
