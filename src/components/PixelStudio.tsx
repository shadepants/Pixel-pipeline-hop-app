import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getActiveFrameLayer,
  getEnabledLoadedFrames,
  getFrameDisplayLabel,
} from '../lib/frameStore.ts';
import {
  decideEditorFrameLoad,
  isEditorDirty,
  pixelBuffersEqual,
  pushEditorHistory,
} from '../lib/dataLossGuards.ts';
import { hexToRgb, rgbToHex } from '../lib/oklab.ts';
import type { OnionSkinMode, SpriteFrameItem } from '../types.ts';

type EditorTool = 'pencil' | 'eraser' | 'fill' | 'pick';

export interface PixelStudioHandle {
  /** Saves unsaved strokes to the frame store. Call before leaving the editor. */
  commitPendingEdits: () => void;
  hasPendingEdits: () => boolean;
  /**
   * Reverts unsaved strokes to the baseline. Only call after the user has
   * explicitly confirmed discarding them (character switch, reset edits).
   */
  discardPendingEdits: () => void;
}

export interface PixelStudioProps {
  frames: readonly SpriteFrameItem[];
  initialFrameId?: string | null;
  actionLabel: string;
  paletteHex: readonly string[];
  pipelineEnabled: boolean;
  onEnablePipeline?: () => void;
  onBackToStage: () => void;
  onSaveFrame: (frameId: string, imageData: ImageData) => void;
  onResetFrame: (frameId: string) => void;
  studioHandleRef?: { current: PixelStudioHandle | null };
}

const ONION_MODES: readonly { id: OnionSkinMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'prev', label: 'Prev' },
  { id: 'prev-next', label: 'Prev + Next' },
];

function cloneImageData(img: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
}

function shiftWorkingImageData(
  img: ImageData,
  dx: number,
  dy: number,
): ImageData {
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    const sy = y - dy;
    if (sy < 0 || sy >= height) continue;
    for (let x = 0; x < width; x += 1) {
      const sx = x - dx;
      if (sx < 0 || sx >= width) continue;
      const srcOff = (sy * width + sx) * 4;
      const dstOff = (y * width + x) * 4;
      out[dstOff] = data[srcOff];
      out[dstOff + 1] = data[srcOff + 1];
      out[dstOff + 2] = data[srcOff + 2];
      out[dstOff + 3] = data[srcOff + 3];
    }
  }
  return new ImageData(out, width, height);
}

function floodFillImageData(
  img: ImageData,
  startX: number,
  startY: number,
  fillRgba: [number, number, number, number],
): boolean {
  const { width, height, data } = img;
  if (startX < 0 || startX >= width || startY < 0 || startY >= height) {
    return false;
  }
  const startOff = (startY * width + startX) * 4;
  const targetR = data[startOff];
  const targetG = data[startOff + 1];
  const targetB = data[startOff + 2];
  const targetA = data[startOff + 3];

  if (
    targetR === fillRgba[0] &&
    targetG === fillRgba[1] &&
    targetB === fillRgba[2] &&
    targetA === fillRgba[3]
  ) {
    return false;
  }

  const stack: number[] = [startY * width + startX];
  const visited = new Uint8Array(width * height);

  while (stack.length > 0) {
    const idx = stack.pop()!;
    if (visited[idx]) continue;
    const off = idx * 4;
    if (
      data[off] !== targetR ||
      data[off + 1] !== targetG ||
      data[off + 2] !== targetB ||
      data[off + 3] !== targetA
    ) {
      continue;
    }
    visited[idx] = 1;
    data[off] = fillRgba[0];
    data[off + 1] = fillRgba[1];
    data[off + 2] = fillRgba[2];
    data[off + 3] = fillRgba[3];

    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) stack.push(idx - 1);
    if (x < width - 1) stack.push(idx + 1);
    if (y > 0) stack.push(idx - width);
    if (y < height - 1) stack.push(idx + width);
  }
  return true;
}

function decodeLayerToImageData(frame: SpriteFrameItem): ImageData | null {
  const layer = getActiveFrameLayer(frame, true);
  if (layer?.imageData) {
    return cloneImageData(layer.imageData);
  }
  const imgEl = layer?.image;
  if (!imgEl || !imgEl.complete || imgEl.naturalWidth === 0) return null;
  const w = imgEl.naturalWidth || 32;
  const h = imgEl.naturalHeight || 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const cCtx = c.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!cCtx) return null;
  cCtx.imageSmoothingEnabled = false;
  cCtx.drawImage(imgEl, 0, 0, w, h);
  return cCtx.getImageData(0, 0, w, h);
}

function drawTintedOnionGhost(
  ctx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  tintCanvas: HTMLCanvasElement,
  ghostData: ImageData,
  tintHex: string,
  cw: number,
  ch: number,
): void {
  if (srcCanvas.width !== ghostData.width || srcCanvas.height !== ghostData.height) {
    srcCanvas.width = ghostData.width;
    srcCanvas.height = ghostData.height;
  }
  const sCtx = srcCanvas.getContext('2d', { colorSpace: 'srgb' });
  if (!sCtx) return;
  sCtx.clearRect(0, 0, ghostData.width, ghostData.height);
  sCtx.putImageData(ghostData, 0, 0);

  if (tintCanvas.width !== ghostData.width || tintCanvas.height !== ghostData.height) {
    tintCanvas.width = ghostData.width;
    tintCanvas.height = ghostData.height;
  }
  const tCtx = tintCanvas.getContext('2d', { colorSpace: 'srgb' });
  if (!tCtx) return;
  tCtx.clearRect(0, 0, ghostData.width, ghostData.height);
  tCtx.globalCompositeOperation = 'source-over';
  tCtx.imageSmoothingEnabled = false;
  tCtx.drawImage(srcCanvas, 0, 0);
  tCtx.globalCompositeOperation = 'source-atop';
  tCtx.fillStyle = tintHex;
  tCtx.fillRect(0, 0, ghostData.width, ghostData.height);
  tCtx.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tintCanvas, 0, 0, cw, ch);
  ctx.restore();
}

export function PixelStudioWorkspace({
  frames,
  initialFrameId,
  actionLabel,
  paletteHex,
  pipelineEnabled,
  onEnablePipeline,
  onBackToStage,
  onSaveFrame,
  onResetFrame,
  studioHandleRef,
}: PixelStudioProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const workingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const onionSrcCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const onionTintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const checkerCacheRef = useRef<{ step: number; pattern: CanvasPattern | null }>({
    step: 0,
    pattern: null,
  });
  const workingRef = useRef<ImageData | null>(null);
  // Baseline = pixels last loaded from / committed to the frame store.
  // Dirty is derived by comparing working pixels against it (P1-2), never
  // from history position, so Apply-then-Undo and history-cap rollover
  // cannot report clean while a revert is still pending.
  const baselineRef = useRef<ImageData | null>(null);
  const loadedFrameIdRef = useRef<string | null>(null);
  const loadedSigRef = useRef<string | null>(null);
  const prevOnionRef = useRef<ImageData | null>(null);
  const nextOnionRef = useRef<ImageData | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const drawingRef = useRef(false);

  const loadedFrames = useMemo(
    () => frames.filter((f) => Boolean(getActiveFrameLayer(f, true)?.url)),
    [frames],
  );
  const enabledFrames = useMemo(
    () => getEnabledLoadedFrames(frames),
    [frames],
  );

  const [activeFrameId, setActiveFrameId] = useState<string>(
    initialFrameId || loadedFrames[0]?.id || '',
  );
  const [tool, setTool] = useState<EditorTool>('pencil');
  const [color, setColor] = useState<string>(paletteHex[0] || '#1F2024');
  const [showGrid, setShowGrid] = useState(true);
  const [mirrorX, setMirrorX] = useState(false);
  const [onionMode, setOnionMode] = useState<OnionSkinMode>('prev');
  const [gridDim, setGridDim] = useState(32);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [dirty, setDirty] = useState(false);
  // The sprite changed under pending strokes (undo/redo, generation, …).
  // Strokes are kept; Apply will overwrite the current frame explicitly.
  const [orphaned, setOrphaned] = useState(false);

  const onSaveFrameRef = useRef(onSaveFrame);
  onSaveFrameRef.current = onSaveFrame;
  const framesRef = useRef(frames);
  framesRef.current = frames;

  const refreshDirty = useCallback(() => {
    const next = isEditorDirty(workingRef.current, baselineRef.current);
    setDirty(next);
    if (!next) setOrphaned(false);
    return next;
  }, []);

  const activeFrame = useMemo(() => {
    if (loadedFrames.length === 0) return null;
    return (
      loadedFrames.find((f) => f.id === activeFrameId) ??
      enabledFrames[0] ??
      loadedFrames[0]
    );
  }, [activeFrameId, enabledFrames, loadedFrames]);

  useEffect(() => {
    if (activeFrame && activeFrame.id !== activeFrameId) {
      setActiveFrameId(activeFrame.id);
    }
  }, [activeFrame, activeFrameId]);

  useEffect(() => {
    if (paletteHex.length > 0 && !paletteHex.includes(color)) {
      setColor(paletteHex[0]);
    }
  }, [paletteHex, color]);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = workingRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;

    const cw = canvas.width;
    const ch = canvas.height;
    const w = img.width;
    const h = img.height;
    const pxW = cw / w;
    const pxH = ch / h;

    const checkerStep = Math.max(8, Math.round(pxW * 0.5));
    if (
      checkerCacheRef.current.step !== checkerStep ||
      !checkerCacheRef.current.pattern
    ) {
      const tile = document.createElement('canvas');
      tile.width = checkerStep * 2;
      tile.height = checkerStep * 2;
      const tileCtx = tile.getContext('2d', { colorSpace: 'srgb' });
      if (tileCtx) {
        tileCtx.fillStyle = '#F8F6F1';
        tileCtx.fillRect(0, 0, tile.width, tile.height);
        tileCtx.fillStyle = '#E6E2D8';
        tileCtx.fillRect(checkerStep, 0, checkerStep, checkerStep);
        tileCtx.fillRect(0, checkerStep, checkerStep, checkerStep);
        checkerCacheRef.current = {
          step: checkerStep,
          pattern: ctx.createPattern(tile, 'repeat'),
        };
      }
    }
    ctx.fillStyle = checkerCacheRef.current.pattern ?? '#F8F6F1';
    ctx.fillRect(0, 0, cw, ch);

    // 25% cyan/magenta onion skin ghosts (editor canvas only; never baked into saved pixel data)
    if (onionMode !== 'off') {
      if (!onionSrcCanvasRef.current) {
        onionSrcCanvasRef.current = document.createElement('canvas');
      }
      if (!onionTintCanvasRef.current) {
        onionTintCanvasRef.current = document.createElement('canvas');
      }
      if (prevOnionRef.current) {
        drawTintedOnionGhost(
          ctx,
          onionSrcCanvasRef.current,
          onionTintCanvasRef.current,
          prevOnionRef.current,
          '#0EA5E9',
          cw,
          ch,
        );
      }
      if (onionMode === 'prev-next' && nextOnionRef.current) {
        drawTintedOnionGhost(
          ctx,
          onionSrcCanvasRef.current,
          onionTintCanvasRef.current,
          nextOnionRef.current,
          '#E11D48',
          cw,
          ch,
        );
      }
    }

    if (!workingCanvasRef.current) {
      workingCanvasRef.current = document.createElement('canvas');
    }
    const tmp = workingCanvasRef.current;
    if (tmp.width !== w || tmp.height !== h) {
      tmp.width = w;
      tmp.height = h;
    }
    const tCtx = tmp.getContext('2d', { colorSpace: 'srgb' });
    if (tCtx) {
      tCtx.clearRect(0, 0, w, h);
      tCtx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmp, 0, 0, cw, ch);
    }

    if (showGrid && w <= 64) {
      ctx.strokeStyle = 'rgba(31, 32, 36, 0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < w; x += 1) {
        const sx = Math.round(x * pxW) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, ch);
      }
      for (let y = 1; y < h; y += 1) {
        const sy = Math.round(y * pxH) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(cw, sy);
      }
      ctx.stroke();
    }

    if (mirrorX) {
      ctx.strokeStyle = 'rgba(201, 59, 30, 0.55)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cw * 0.5, 0);
      ctx.lineTo(cw * 0.5, ch);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [mirrorX, onionMode, showGrid]);

  // Read through a ref so toggling grid/mirror/onion skin only redraws. As an
  // effect dependency it would reload the frame and drop unsaved strokes.
  const redrawCanvasRef = useRef(redrawCanvas);
  redrawCanvasRef.current = redrawCanvas;

  // Decode selected frame + neighboring enabled onion-skin ghosts whenever activeFrame changes
  const activeLayerSig = activeFrame
    ? `${activeFrame.id}|${getActiveFrameLayer(activeFrame, true)?.url ?? ''}`
    : '';

  // Onion ghosts only; never touches the working buffer, history or dirty.
  const refreshOnionGhosts = useCallback(() => {
    if (!activeFrame) return;
    const seq = enabledFrames.length > 1 ? enabledFrames : loadedFrames;
    const idxInSeq = seq.findIndex((f) => f.id === activeFrame.id);
    if (seq.length > 1 && idxInSeq !== -1) {
      const prevFrame = seq[(idxInSeq - 1 + seq.length) % seq.length];
      const nextFrame = seq[(idxInSeq + 1) % seq.length];
      prevOnionRef.current =
        prevFrame.id !== activeFrame.id
          ? decodeLayerToImageData(prevFrame)
          : null;
      nextOnionRef.current =
        nextFrame.id !== activeFrame.id && nextFrame.id !== prevFrame.id
          ? decodeLayerToImageData(nextFrame)
          : null;
    } else {
      prevOnionRef.current = null;
      nextOnionRef.current = null;
    }
  }, [activeFrame, enabledFrames, loadedFrames]);

  // Single guard for every displayFrames change (P1-1). Identity-only
  // changes (Action-label typing, first Alpha/Lit/Normals fill, palette
  // refresh) keep pending strokes untouched; a sprite replaced under dirty
  // strokes keeps them orphaned instead of wiping them. Explicit discard
  // paths confirm in App and revert via discardPendingEdits first, so they
  // arrive here clean and load normally.
  useEffect(() => {
    if (!pipelineEnabled || !activeFrame) return;

    const sameSig =
      loadedFrameIdRef.current === activeFrame.id &&
      loadedSigRef.current === activeLayerSig;
    if (sameSig && workingRef.current) {
      refreshOnionGhosts();
      redrawCanvasRef.current();
      return;
    }

    const data = decodeLayerToImageData(activeFrame);
    if (!data) return;

    const decision = decideEditorFrameLoad({
      hasWorking: Boolean(workingRef.current),
      loadedFrameId: loadedFrameIdRef.current,
      incomingFrameId: activeFrame.id,
      loadedSig: loadedSigRef.current,
      incomingSig: activeLayerSig,
      dirty: isEditorDirty(workingRef.current, baselineRef.current),
      incomingEqualsWorking: pixelBuffersEqual(data, workingRef.current),
    });

    if (decision === 'keep' || decision === 'keep-orphaned') {
      // Own-commit echo: adopt the incoming pixels as the new baseline so
      // editor Undo past the Apply reads dirty again (P1-2).
      if (decision === 'keep') {
        baselineRef.current = cloneImageData(data);
      }
      loadedFrameIdRef.current = activeFrame.id;
      loadedSigRef.current = activeLayerSig;
      setOrphaned(decision === 'keep-orphaned');
      refreshOnionGhosts();
      refreshDirty();
      redrawCanvasRef.current();
      return;
    }

    if (decision === 'commit-then-load' && loadedFrameIdRef.current) {
      onSaveFrameRef.current(
        loadedFrameIdRef.current,
        cloneImageData(workingRef.current!),
      );
    }

    workingRef.current = cloneImageData(data);
    baselineRef.current = cloneImageData(data);
    loadedFrameIdRef.current = activeFrame.id;
    loadedSigRef.current = activeLayerSig;
    refreshOnionGhosts();
    historyRef.current = [cloneImageData(data)];
    historyIdxRef.current = 0;
    setGridDim(data.width);
    setCanUndo(false);
    setCanRedo(false);
    setOrphaned(false);
    refreshDirty();
    redrawCanvasRef.current();
  }, [
    pipelineEnabled,
    activeFrame,
    activeLayerSig,
    refreshDirty,
    refreshOnionGhosts,
  ]);

  useEffect(() => {
    if (pipelineEnabled) redrawCanvas();
  }, [pipelineEnabled, showGrid, mirrorX, onionMode, redrawCanvas]);

  const pushHistory = () => {
    const cur = workingRef.current;
    if (!cur) return;
    const next = pushEditorHistory(
      historyRef.current,
      historyIdxRef.current,
      cloneImageData(cur),
    );
    historyRef.current = next.history;
    historyIdxRef.current = next.index;
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(false);
    refreshDirty();
  };

  const getPixelCoord = (e: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    const img = workingRef.current;
    if (!canvas || !img) return null;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * img.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * img.height);
    if (x < 0 || x >= img.width || y < 0 || y >= img.height) return null;
    return { x, y };
  };

  const paintAt = (x: number, y: number) => {
    const img = workingRef.current;
    if (!img) return;
    const rgb = hexToRgb(color) ?? { r: 31, g: 32, b: 36 };

    if (tool === 'pick') {
      const off = (y * img.width + x) * 4;
      if (img.data[off + 3] > 0) {
        setColor(rgbToHex(img.data[off], img.data[off + 1], img.data[off + 2]));
        setTool('pencil');
      }
      return;
    }

    if (tool === 'fill') {
      const changed = floodFillImageData(img, x, y, [rgb.r, rgb.g, rgb.b, 255]);
      if (changed) {
        pushHistory();
        redrawCanvas();
      }
      return;
    }

    const setPx = (px: number, py: number) => {
      if (px < 0 || px >= img.width || py < 0 || py >= img.height) return;
      const off = (py * img.width + px) * 4;
      if (tool === 'eraser') {
        img.data[off] = 0;
        img.data[off + 1] = 0;
        img.data[off + 2] = 0;
        img.data[off + 3] = 0;
      } else {
        img.data[off] = rgb.r;
        img.data[off + 1] = rgb.g;
        img.data[off + 2] = rgb.b;
        img.data[off + 3] = 255;
      }
    };

    setPx(x, y);
    if (mirrorX) {
      setPx(img.width - 1 - x, y);
    }
    // Mid-stroke pixels are pending work too; derived dirty sees them
    // before pointer-up pushes history.
    refreshDirty();
    redrawCanvas();
  };

  const handlePointerDown = (e: {
    clientX: number;
    clientY: number;
    pointerId: number;
  }) => {
    const pt = getPixelCoord(e);
    if (!pt) return;
    if (tool === 'fill' || tool === 'pick') {
      paintAt(pt.x, pt.y);
      return;
    }
    canvasRef.current?.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    paintAt(pt.x, pt.y);
  };

  const handlePointerMove = (e: { clientX: number; clientY: number }) => {
    if (!drawingRef.current) return;
    const pt = getPixelCoord(e);
    if (!pt) return;
    paintAt(pt.x, pt.y);
  };

  const handlePointerUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    pushHistory();
  };

  const handleNudgePixels = (dx: number, dy: number) => {
    if (!workingRef.current) return;
    workingRef.current = shiftWorkingImageData(workingRef.current, dx, dy);
    pushHistory();
    redrawCanvas();
  };

  const handleUndo = () => {
    if (historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    workingRef.current = cloneImageData(
      historyRef.current[historyIdxRef.current],
    );
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(historyIdxRef.current < historyRef.current.length - 1);
    refreshDirty();
    redrawCanvas();
  };

  const handleRedo = () => {
    if (historyIdxRef.current >= historyRef.current.length - 1) return;
    historyIdxRef.current += 1;
    workingRef.current = cloneImageData(
      historyRef.current[historyIdxRef.current],
    );
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(historyIdxRef.current < historyRef.current.length - 1);
    refreshDirty();
    redrawCanvas();
  };

  const handleCommit = () => {
    const frameId = loadedFrameIdRef.current ?? activeFrame?.id;
    if (!workingRef.current || !frameId) return;
    // If the frame the strokes belong to no longer exists, committing would
    // silently no-op in the store; stay dirty and orphaned instead.
    if (!framesRef.current.some((f) => f.id === frameId)) {
      setOrphaned(true);
      refreshDirty();
      return;
    }
    onSaveFrame(frameId, cloneImageData(workingRef.current));
    // Baseline reset on Apply (P1-2): undoing past this point diverges
    // from the applied pixels and reads dirty again.
    baselineRef.current = cloneImageData(workingRef.current);
    setOrphaned(false);
    refreshDirty();
  };

  const commitPendingEdits = () => {
    if (isEditorDirty(workingRef.current, baselineRef.current)) {
      handleCommit();
    }
  };

  const discardPendingEdits = () => {
    if (!baselineRef.current) return;
    workingRef.current = cloneImageData(baselineRef.current);
    historyRef.current = [cloneImageData(baselineRef.current)];
    historyIdxRef.current = 0;
    setCanUndo(false);
    setCanRedo(false);
    setOrphaned(false);
    refreshDirty();
    redrawCanvas();
  };

  useImperativeHandle(studioHandleRef, () => ({
    commitPendingEdits,
    hasPendingEdits: () =>
      isEditorDirty(workingRef.current, baselineRef.current),
    discardPendingEdits,
  }));

  const handleStepFrame = (delta: -1 | 1) => {
    if (loadedFrames.length <= 1 || !activeFrame) return;
    commitPendingEdits();
    const idx = loadedFrames.findIndex((f) => f.id === activeFrame.id);
    const nextIdx =
      (idx + delta + loadedFrames.length) % loadedFrames.length;
    setActiveFrameId(loadedFrames[nextIdx].id);
  };

  if (!pipelineEnabled) {
    return (
      <section
        className="pixel-studio-empty panel"
        aria-label="Pixel Studio requires 1x Pixel Mode"
      >
        <div className="pixel-studio-empty-copy">
          <h3>Pixel Studio (N-Frame 1× Editor)</h3>
          <p>
            Turn on <strong>1× Pixel Mode</strong> to snap all{' '}
            {loadedFrames.length || frames.length} frames to a crisp pixel grid
            with locked palette swatches, onion skin, and per-pixel editing.
          </p>
          {onEnablePipeline && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onEnablePipeline}
            >
              Enable 1× Pixel Mode (32×32)
            </button>
          )}
        </div>
      </section>
    );
  }

  if (!activeFrame) {
    return (
      <section className="pixel-studio-empty panel">
        <div className="pixel-studio-empty-copy">
          <h3>Pixel Studio</h3>
          <p>Generate or pixelize a character first to edit individual pixels.</p>
        </div>
      </section>
    );
  }

  const swatches =
    paletteHex.length > 0
      ? paletteHex
      : ['#1A1C2C', '#C93B1E', '#FFCD75', '#38B764', '#3B5DC9', '#F4F4F4'];

  const activeLabel = getFrameDisplayLabel(activeFrame, actionLabel);

  return (
    <div
      className="pixel-studio-shell panel"
    >
      <div className="modal-head">
        <div>
          <h2 className="modal-title">
            Pixel Studio · {activeLabel}
          </h2>
          <p className="modal-subtitle">
            {gridDim}×{gridDim} native grid · Frame {activeFrame.index + 1}/
            {loadedFrames.length} · 25% onion skin never baked into export
          </p>
        </div>
        <div className="pixel-editor-head-actions">
          {loadedFrames.length > 1 && (
            <div className="pixel-step-group" role="group" aria-label="Step editable frame">
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                aria-label="Previous frame"
                onClick={() => handleStepFrame(-1)}
              >
                ‹ Prev
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                aria-label="Next frame"
                onClick={() => handleStepFrame(1)}
              >
                Next ›
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable N-frame selector supporting 2×2, 3×3 (9), and 4×4 (16) */}
      <div
        className="pixel-frame-tabs"
        role="tablist"
        aria-label="Choose frame to edit"
      >
        {loadedFrames.map((frame) => {
          const label = getFrameDisplayLabel(frame, actionLabel);
          const isCurrent = activeFrame.id === frame.id;
          return (
            <button
              key={frame.id}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              className={`pixel-frame-tab ${isCurrent ? 'is-active' : ''} ${!frame.enabled ? 'is-disabled' : ''}`}
              onClick={() => {
                commitPendingEdits();
                setActiveFrameId(frame.id);
              }}
            >
              <span className="pixel-frame-tab-idx">#{frame.index + 1}</span>
              <span>{label}</span>
              {frame.manualEdit && (
                <span className="pixel-edited-dot" title="Manual pixel edits" />
              )}
            </button>
          );
        })}
      </div>

      <div className="pixel-editor-body">
        <div className="pixel-canvas-wrap">
          <canvas
            ref={canvasRef}
            width={384}
            height={384}
            className="pixel-editor-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        </div>

        <div className="pixel-editor-sidebar">
          <div className="pipe-field">
            <span className="pipe-label">Tools</span>
            <div className="pixel-tools-grid" role="group" aria-label="Pixel tools">
              {(
                [
                  ['pencil', 'Pencil'],
                  ['eraser', 'Eraser'],
                  ['fill', 'Fill'],
                  ['pick', 'Eyedropper'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`seg-btn ${tool === id ? 'is-active' : ''}`}
                  aria-pressed={tool === id}
                  onClick={() => setTool(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="pipe-field">
            <span className="pipe-label">Onion Skin (25%)</span>
            <div
              className="segmented segmented-mini"
              role="group"
              aria-label="Pixel editor onion skin"
            >
              {ONION_MODES.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`seg-btn ${onionMode === opt.id ? 'is-active' : ''}`}
                  aria-pressed={onionMode === opt.id}
                  onClick={() => setOnionMode(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pipe-field">
            <span className="pipe-label">Helpers &amp; Pixel Nudge</span>
            <div className="pixel-helpers-row">
              <button
                type="button"
                className={`btn btn-secondary btn-compact ${showGrid ? 'is-selected-chip' : ''}`}
                aria-pressed={showGrid}
                onClick={() => setShowGrid((g) => !g)}
              >
                Grid
              </button>
              <button
                type="button"
                className={`btn btn-secondary btn-compact ${mirrorX ? 'is-selected-chip' : ''}`}
                aria-pressed={mirrorX}
                onClick={() => setMirrorX((m) => !m)}
              >
                Mirror X
              </button>
            </div>
            <div className="pixel-nudge-strip" role="group" aria-label="Shift pixels 1px">
              <button
                type="button"
                className="btn btn-secondary btn-compact pixel-nudge-btn"
                aria-label="Shift pixels left"
                onClick={() => handleNudgePixels(-1, 0)}
              >
                ←
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact pixel-nudge-btn"
                aria-label="Shift pixels up"
                onClick={() => handleNudgePixels(0, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact pixel-nudge-btn"
                aria-label="Shift pixels down"
                onClick={() => handleNudgePixels(0, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact pixel-nudge-btn"
                aria-label="Shift pixels right"
                onClick={() => handleNudgePixels(1, 0)}
              >
                →
              </button>
            </div>
          </div>

          <div className="pipe-field">
            <div className="pipe-field-row">
              <span className="pipe-label">Locked Palette</span>
              <span className="panel-meta">{color.toUpperCase()}</span>
            </div>
            <div className="pixel-swatch-grid">
              {swatches.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  className={`pixel-swatch ${color.toUpperCase() === hex.toUpperCase() ? 'is-active' : ''}`}
                  style={{ backgroundColor: hex }}
                  title={hex}
                  aria-label={`Select color ${hex}`}
                  onClick={() => {
                    setColor(hex);
                    if (tool === 'eraser' || tool === 'pick') setTool('pencil');
                  }}
                />
              ))}
            </div>
          </div>

          <div className="pixel-history-row">
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              disabled={!canUndo}
              onClick={handleUndo}
            >
              Undo
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              disabled={!canRedo}
              onClick={handleRedo}
            >
              Redo
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={() => onResetFrame(activeFrame.id)}
            >
              Reset Frame
            </button>
          </div>
        </div>
      </div>

      <div className="modal-foot">
        <span className="pixel-editor-note">
          {dirty && orphaned
            ? 'Sprite changed under your unsaved edits — Apply overwrites the current frame'
            : dirty
              ? 'Unsaved edits on this frame'
              : 'All pixels stay strictly 1-bit alpha & palette-clean'}
        </span>
        <div className="modal-foot-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onBackToStage}
          >
            Back to Stage
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!dirty}
            onClick={handleCommit}
          >
            Apply to {activeLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
