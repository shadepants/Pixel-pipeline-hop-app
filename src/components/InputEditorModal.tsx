import { trapDialogFocus } from './trapDialogFocus';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyBrightnessContrast,
  cloneImageData,
  createBlankCanvasBuffer,
  createInputEditorHistory,
  cropImageData,
  DEFAULT_BLANK_CANVAS_SIZE,
  flipImageDataHorizontal,
  getDefaultSquareCrop,
  INPUT_EDITOR_MAX_UNDO,
  pushHistorySnapshot,
  resetHistoryToOriginal,
  rotateImageData90,
  undoHistory,
  type CropRect,
  type InputEditorHistoryState,
} from '../lib/inputEditorCore.ts';
import { loadImageElement } from '../lib/spritePacker.ts';

type EditorTool = 'crop' | 'brush' | 'eraser';
type BrushSizeKey = 's' | 'm' | 'l';
type CropDragMode = 'none' | 'move' | 'nw' | 'ne' | 'sw' | 'se';

const BRUSH_SIZES: Record<BrushSizeKey, { label: string; px: number }> = {
  s: { label: 'S', px: 4 },
  m: { label: 'M', px: 10 },
  l: { label: 'L', px: 22 },
};

const PRESET_SWATCHES = [
  '#1F2024',
  '#C93B1E',
  '#2D6A4F',
  '#2563EB',
  '#E09F3E',
  '#FFFDF9',
] as const;

const MAX_EDITOR_DIM = 1024;

interface InputEditorModalProps {
  open: boolean;
  /** Current active input URL (may include previous edits). Undefined opens a blank doodle canvas. */
  activeImageUrl?: string | null;
  /** Untouched original upload URL preserved for Reset to Original. */
  originalImageUrl?: string | null;
  initialName?: string;
  onClose: () => void;
  onApply: (result: {
    base64: string;
    mimeType: 'image/png';
    previewUrl: string;
    name: string;
    isResetToOriginal: boolean;
  }) => void;
}

async function decodeUrlToImageData(url: string): Promise<ImageData> {
  const img = await loadImageElement(url);
  const rawW = img.naturalWidth || img.width || DEFAULT_BLANK_CANVAS_SIZE;
  const rawH = img.naturalHeight || img.height || DEFAULT_BLANK_CANVAS_SIZE;
  const scale = Math.min(1, MAX_EDITOR_DIM / Math.max(rawW, rawH));
  const w = Math.max(16, Math.round(rawW * scale));
  const h = Math.max(16, Math.round(rawH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

function imageDataToPng(img: ImageData): {
  dataUrl: string;
  base64: string;
} {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.putImageData(img, 0, 0);
  const dataUrl = canvas.toDataURL('image/png');
  return {
    dataUrl,
    base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
  };
}

export function InputEditorModal({
  open,
  activeImageUrl,
  originalImageUrl,
  initialName,
  onClose,
  onApply,
}: InputEditorModalProps) {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [history, setHistory] = useState<InputEditorHistoryState | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [tool, setTool] = useState<EditorTool>('brush');
  const [brushSize, setBrushSize] = useState<BrushSizeKey>('m');
  const [brushColor, setBrushColor] = useState<string>('#1F2024');
  const [brightness, setBrightness] = useState<number>(0);
  const [contrast, setContrast] = useState<number>(0);

  const [cropSquareLock, setCropSquareLock] = useState<boolean>(true);
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [didResetOriginal, setDidResetOriginal] = useState<boolean>(false);

  // Pointer drawing / crop drag refs
  const activePointerIdRef = useRef<number | null>(null);
  const lastDrawPtRef = useRef<{ x: number; y: number } | null>(null);
  const strokeDirtyRef = useRef<boolean>(false);
  const cropDragRef = useRef<{
    mode: CropDragMode;
    startX: number;
    startY: number;
    origRect: CropRect;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    origRect: { x: 0, y: 0, width: 64, height: 64 },
  });

  // Load image or create blank 512x512 canvas whenever modal opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setBrightness(0);
    setContrast(0);
    setDidResetOriginal(false);
    setTool(activeImageUrl ? 'crop' : 'brush');

    const init = async () => {
      try {
        if (activeImageUrl) {
          const activeBuf = await decodeUrlToImageData(activeImageUrl);
          const origBuf =
            originalImageUrl && originalImageUrl !== activeImageUrl
              ? await decodeUrlToImageData(originalImageUrl)
              : cloneImageData(activeBuf);
          if (cancelled) return;
          const h = createInputEditorHistory(
            origBuf,
            INPUT_EDITOR_MAX_UNDO,
            activeBuf,
          );
          setHistory(h);
          setCropRect(getDefaultSquareCrop(h.current.width, h.current.height));
        } else {
          const blank = createBlankCanvasBuffer(DEFAULT_BLANK_CANVAS_SIZE);
          if (cancelled) return;
          const h = createInputEditorHistory(blank, INPUT_EDITOR_MAX_UNDO);
          setHistory(h);
          setCropRect(getDefaultSquareCrop(h.current.width, h.current.height));
        }
      } catch {
        if (!cancelled) {
          setLoadError('Could not load input image for editing.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [open, activeImageUrl, originalImageUrl]);

  // Bake active brightness/contrast into history before discrete destructive edits
  const bakeToneIfNeeded = useCallback(
    (state: InputEditorHistoryState): InputEditorHistoryState => {
      if (brightness === 0 && contrast === 0) return state;
      const adjusted = applyBrightnessContrast(
        state.current,
        brightness,
        contrast,
      );
      setBrightness(0);
      setContrast(0);
      return pushHistorySnapshot(state, adjusted);
    },
    [brightness, contrast],
  );

  // Render current buffer + live brightness/contrast preview + crop overlay onto display canvas
  const renderCanvas = useCallback(
    (
      baseBuf: ImageData | null,
      bVal: number,
      cVal: number,
      activeTool: EditorTool,
      rect: CropRect | null,
    ) => {
      const canvas = displayCanvasRef.current;
      if (!canvas || !baseBuf) return;

      const rendered =
        bVal !== 0 || cVal !== 0
          ? applyBrightnessContrast(baseBuf, bVal, cVal)
          : baseBuf;

      if (canvas.width !== rendered.width || canvas.height !== rendered.height) {
        canvas.width = rendered.width;
        canvas.height = rendered.height;
      }
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
      if (!ctx) return;

      ctx.clearRect(0, 0, rendered.width, rendered.height);
      ctx.putImageData(rendered, 0, 0);

      if (activeTool === 'crop' && rect) {
        ctx.save();
        ctx.fillStyle = 'rgba(20, 22, 28, 0.45)';
        ctx.beginPath();
        ctx.rect(0, 0, rendered.width, rendered.height);
        ctx.rect(rect.x, rect.y, rect.width, rect.height);
        ctx.fill('evenodd');

        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(2, Math.round(rendered.width / 220));
        ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);

        // Rule-of-thirds subtle guides
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.lineWidth = Math.max(1, Math.round(rendered.width / 420));
        ctx.beginPath();
        ctx.moveTo(rect.x + rect.width / 3, rect.y);
        ctx.lineTo(rect.x + rect.width / 3, rect.y + rect.height);
        ctx.moveTo(rect.x + (rect.width * 2) / 3, rect.y);
        ctx.lineTo(rect.x + (rect.width * 2) / 3, rect.y + rect.height);
        ctx.moveTo(rect.x, rect.y + rect.height / 3);
        ctx.lineTo(rect.x + rect.width, rect.y + rect.height / 3);
        ctx.moveTo(rect.x, rect.y + (rect.height * 2) / 3);
        ctx.lineTo(rect.x + rect.width, rect.y + (rect.height * 2) / 3);
        ctx.stroke();

        // Corner handles
        const handleSize = Math.max(12, Math.round(rendered.width / 36));
        ctx.fillStyle = '#C93B1E';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(2, Math.round(rendered.width / 260));
        const corners = [
          [rect.x, rect.y],
          [rect.x + rect.width, rect.y],
          [rect.x, rect.y + rect.height],
          [rect.x + rect.width, rect.y + rect.height],
        ];
        for (const [cx, cy] of corners) {
          ctx.fillRect(
            cx - handleSize / 2,
            cy - handleSize / 2,
            handleSize,
            handleSize,
          );
          ctx.strokeRect(
            cx - handleSize / 2,
            cy - handleSize / 2,
            handleSize,
            handleSize,
          );
        }
        ctx.restore();
      }
    },
    [],
  );

  useEffect(() => {
    if (!open || !history) return;
    renderCanvas(history.current, brightness, contrast, tool, cropRect);
  }, [open, history, brightness, contrast, tool, cropRect, renderCanvas]);

  const toCanvasCoords = (clientX: number, clientY: number) => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const box = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, box.width);
    const scaleY = canvas.height / Math.max(1, box.height);
    return {
      x: (clientX - box.left) * scaleX,
      y: (clientY - box.top) * scaleY,
    };
  };

  const hitTestCropHandle = (
    px: number,
    py: number,
    rect: CropRect,
    canvasW: number,
  ): CropDragMode => {
    const tol = Math.max(24, canvasW * 0.055);
    if (Math.hypot(px - rect.x, py - rect.y) <= tol) return 'nw';
    if (Math.hypot(px - (rect.x + rect.width), py - rect.y) <= tol) return 'ne';
    if (Math.hypot(px - rect.x, py - (rect.y + rect.height)) <= tol) return 'sw';
    if (
      Math.hypot(px - (rect.x + rect.width), py - (rect.y + rect.height)) <= tol
    ) {
      return 'se';
    }
    if (
      px >= rect.x &&
      px <= rect.x + rect.width &&
      py >= rect.y &&
      py <= rect.y + rect.height
    ) {
      return 'move';
    }
    return 'none';
  };

  const handlePointerDown = (e: {
    pointerId: number;
    clientX: number;
    clientY: number;
    preventDefault: () => void;
    currentTarget: HTMLCanvasElement;
  }) => {
    if (!history) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unavailable in synthetic tests
    }
    activePointerIdRef.current = e.pointerId;

    const pt = toCanvasCoords(e.clientX, e.clientY);

    if (tool === 'crop') {
      const activeRect =
        cropRect ??
        getDefaultSquareCrop(history.current.width, history.current.height);
      const mode = hitTestCropHandle(
        pt.x,
        pt.y,
        activeRect,
        history.current.width,
      );
      if (mode !== 'none') {
        cropDragRef.current = {
          mode,
          startX: pt.x,
          startY: pt.y,
          origRect: { ...activeRect },
        };
      }
      return;
    }

    // Brush or Eraser: bake pending brightness/contrast first, then draw onto offscreen work canvas
    const baseState = bakeToneIfNeeded(history);
    if (baseState !== history) {
      setHistory(baseState);
    }
    setDidResetOriginal(false);

    if (!workCanvasRef.current) {
      workCanvasRef.current = document.createElement('canvas');
    }
    const wc = workCanvasRef.current;
    wc.width = baseState.current.width;
    wc.height = baseState.current.height;
    const wCtx = wc.getContext('2d', { colorSpace: 'srgb', alpha: true });
    if (!wCtx) return;
    wCtx.putImageData(baseState.current, 0, 0);

    const radiusScale = Math.max(1, baseState.current.width / 512);
    const strokeW = Math.round(BRUSH_SIZES[brushSize].px * radiusScale);

    wCtx.save();
    wCtx.lineCap = 'round';
    wCtx.lineJoin = 'round';
    wCtx.lineWidth = strokeW;
    if (tool === 'eraser') {
      // Paint clean paper background on opaque doodles or erase alpha on transparent uploads
      wCtx.globalCompositeOperation = activeImageUrl
        ? 'destination-out'
        : 'source-over';
      wCtx.strokeStyle = activeImageUrl ? 'rgba(0,0,0,1)' : '#FFFDF9';
      wCtx.fillStyle = activeImageUrl ? 'rgba(0,0,0,1)' : '#FFFDF9';
    } else {
      wCtx.globalCompositeOperation = 'source-over';
      wCtx.strokeStyle = brushColor;
      wCtx.fillStyle = brushColor;
    }
    wCtx.beginPath();
    wCtx.arc(pt.x, pt.y, strokeW / 2, 0, Math.PI * 2);
    wCtx.fill();
    wCtx.restore();

    lastDrawPtRef.current = pt;
    strokeDirtyRef.current = true;

    const previewImg = wCtx.getImageData(0, 0, wc.width, wc.height);
    renderCanvas(previewImg, 0, 0, tool, null);
  };

  const handlePointerMove = (e: {
    pointerId: number;
    clientX: number;
    clientY: number;
    preventDefault: () => void;
  }) => {
    if (activePointerIdRef.current !== e.pointerId || !history) return;
    e.preventDefault();
    const pt = toCanvasCoords(e.clientX, e.clientY);

    if (tool === 'crop') {
      const drag = cropDragRef.current;
      if (drag.mode === 'none') return;
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      const imgW = history.current.width;
      const imgH = history.current.height;
      const minSide = Math.max(24, Math.round(Math.min(imgW, imgH) * 0.12));

      let { x, y, width, height } = drag.origRect;

      if (drag.mode === 'move') {
        x = Math.max(0, Math.min(imgW - width, Math.round(x + dx)));
        y = Math.max(0, Math.min(imgH - height, Math.round(y + dy)));
      } else {
        let left = x;
        let top = y;
        let right = x + width;
        let bottom = y + height;

        if (drag.mode === 'nw' || drag.mode === 'sw') {
          left = Math.max(0, Math.min(right - minSide, Math.round(left + dx)));
        }
        if (drag.mode === 'ne' || drag.mode === 'se') {
          right = Math.min(imgW, Math.max(left + minSide, Math.round(right + dx)));
        }
        if (drag.mode === 'nw' || drag.mode === 'ne') {
          top = Math.max(0, Math.min(bottom - minSide, Math.round(top + dy)));
        }
        if (drag.mode === 'sw' || drag.mode === 'se') {
          bottom = Math.min(imgH, Math.max(top + minSide, Math.round(bottom + dy)));
        }

        let nextW = right - left;
        let nextH = bottom - top;

        if (cropSquareLock) {
          const side = Math.max(minSide, Math.min(nextW, nextH));
          if (drag.mode === 'nw' || drag.mode === 'sw') {
            left = right - side;
          }
          if (drag.mode === 'nw' || drag.mode === 'ne') {
            top = bottom - side;
          }
          nextW = side;
          nextH = side;
        }

        x = Math.max(0, left);
        y = Math.max(0, top);
        width = Math.min(imgW - x, nextW);
        height = Math.min(imgH - y, nextH);
      }

      setCropRect({ x, y, width, height });
      return;
    }

    // Brush / Eraser stroke continuation
    const wc = workCanvasRef.current;
    const lastPt = lastDrawPtRef.current;
    if (!wc || !lastPt) return;
    const wCtx = wc.getContext('2d', { colorSpace: 'srgb', alpha: true });
    if (!wCtx) return;

    const radiusScale = Math.max(1, wc.width / 512);
    const strokeW = Math.round(BRUSH_SIZES[brushSize].px * radiusScale);

    wCtx.save();
    wCtx.lineCap = 'round';
    wCtx.lineJoin = 'round';
    wCtx.lineWidth = strokeW;
    if (tool === 'eraser') {
      wCtx.globalCompositeOperation = activeImageUrl
        ? 'destination-out'
        : 'source-over';
      wCtx.strokeStyle = activeImageUrl ? 'rgba(0,0,0,1)' : '#FFFDF9';
    } else {
      wCtx.globalCompositeOperation = 'source-over';
      wCtx.strokeStyle = brushColor;
    }
    wCtx.beginPath();
    wCtx.moveTo(lastPt.x, lastPt.y);
    wCtx.lineTo(pt.x, pt.y);
    wCtx.stroke();
    wCtx.restore();

    lastDrawPtRef.current = pt;
    strokeDirtyRef.current = true;

    const previewImg = wCtx.getImageData(0, 0, wc.width, wc.height);
    renderCanvas(previewImg, 0, 0, tool, null);
  };

  const finishPointerInteraction = (pointerId: number) => {
    if (activePointerIdRef.current !== pointerId) return;
    activePointerIdRef.current = null;
    cropDragRef.current.mode = 'none';
    lastDrawPtRef.current = null;

    if (strokeDirtyRef.current && workCanvasRef.current) {
      strokeDirtyRef.current = false;
      const wc = workCanvasRef.current;
      const wCtx = wc.getContext('2d', { colorSpace: 'srgb', alpha: true });
      if (wCtx) {
        const committed = wCtx.getImageData(0, 0, wc.width, wc.height);
        setHistory((prev) => (prev ? pushHistorySnapshot(prev, committed) : prev));
      }
    }
  };

  const handleApplyCrop = () => {
    if (!history || !cropRect) return;
    const base = bakeToneIfNeeded(history);
    const cropped = cropImageData(base.current, cropRect);
    const next = pushHistorySnapshot(base, cropped);
    setHistory(next);
    setCropRect(getDefaultSquareCrop(cropped.width, cropped.height));
    setDidResetOriginal(false);
  };

  const handleRotate = (dir: 'cw' | 'ccw') => {
    if (!history) return;
    const base = bakeToneIfNeeded(history);
    const rotated = rotateImageData90(base.current, dir);
    const next = pushHistorySnapshot(base, rotated);
    setHistory(next);
    setCropRect(getDefaultSquareCrop(rotated.width, rotated.height));
    setDidResetOriginal(false);
  };

  const handleFlipHorizontal = () => {
    if (!history) return;
    const base = bakeToneIfNeeded(history);
    const flipped = flipImageDataHorizontal(base.current);
    const next = pushHistorySnapshot(base, flipped);
    setHistory(next);
    setCropRect(getDefaultSquareCrop(flipped.width, flipped.height));
    setDidResetOriginal(false);
  };

  const handleUndo = () => {
    if (!history) return;
    if (brightness !== 0 || contrast !== 0) {
      setBrightness(0);
      setContrast(0);
      return;
    }
    if (history.undoStack.length === 0) return;
    const next = undoHistory(history);
    setHistory(next);
    setCropRect(getDefaultSquareCrop(next.current.width, next.current.height));
    setDidResetOriginal(false);
  };

  const handleResetToOriginal = () => {
    if (!history) return;
    setBrightness(0);
    setContrast(0);
    const next = resetHistoryToOriginal(history);
    setHistory(next);
    setCropRect(getDefaultSquareCrop(next.current.width, next.current.height));
    setDidResetOriginal(true);
  };

  const handleCommitApply = () => {
    if (!history) return;
    const finalBuf =
      brightness !== 0 || contrast !== 0
        ? applyBrightnessContrast(history.current, brightness, contrast)
        : history.current;
    const { dataUrl, base64 } = imageDataToPng(finalBuf);
    onApply({
      base64,
      mimeType: 'image/png',
      previewUrl: dataUrl,
      name: initialName || 'Edited Doodle',
      isResetToOriginal: didResetOriginal && brightness === 0 && contrast === 0,
    });
  };

  if (!open) return null;

  const canUndo =
    Boolean(history && history.undoStack.length > 0) ||
    brightness !== 0 ||
    contrast !== 0;

  return (
    <div
      className="modal-backdrop"
      ref={trapDialogFocus}
      tabIndex={-1}
      role="dialog"
      onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
      aria-modal="true"
      aria-labelledby="input-editor-title"
      onClick={(e: { target: EventTarget; currentTarget: HTMLDivElement }) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel input-editor-modal">
        <div className="modal-head">
          <div>
            <h2 id="input-editor-title" className="modal-title">
              {activeImageUrl ? 'Edit Character Input' : 'Doodle Character Input'}
            </h2>
            <p className="panel-meta">
              Crop, rotate, clean up, or boost sketch contrast before generating
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost input-editor-touch-btn"
            aria-label="Close input editor"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="input-editor-body">
          {/* Canvas Viewport */}
          <div className="input-editor-stage">
            {loading ? (
              <div className="input-editor-status">Loading canvas...</div>
            ) : loadError ? (
              <div className="input-editor-status notice-error">{loadError}</div>
            ) : (
              <canvas
                ref={displayCanvasRef}
                className="input-editor-canvas"
                style={{ touchAction: 'none' }}
                aria-label="Pre-pipeline character input editing canvas"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={(e: { pointerId: number }) =>
                  finishPointerInteraction(e.pointerId)
                }
                onPointerCancel={(e: { pointerId: number }) =>
                  finishPointerInteraction(e.pointerId)
                }
              />
            )}
          </div>

          {/* Tool Controls Sidebar / Stack */}
          <div className="input-editor-tools">
            {/* Primary Tool Switcher */}
            <div className="input-editor-section">
              <span className="pipe-label">Tool</span>
              <div
                className="segmented input-editor-tool-seg"
                role="group"
                aria-label="Editing tool"
              >
                {(
                  [
                    { id: 'crop', label: 'Crop' },
                    { id: 'brush', label: 'Brush' },
                    { id: 'eraser', label: 'Eraser' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`seg-btn input-editor-touch-seg ${tool === opt.id ? 'is-active' : ''}`}
                    aria-pressed={tool === opt.id}
                    onClick={() => {
                      setTool(opt.id);
                      if (opt.id === 'crop' && history && !cropRect) {
                        setCropRect(
                          getDefaultSquareCrop(
                            history.current.width,
                            history.current.height,
                          ),
                        );
                      }
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Crop Options */}
            {tool === 'crop' && (
              <div className="input-editor-section">
                <div className="pipe-field-row">
                  <span className="pipe-label">Crop Aspect</span>
                  <button
                    type="button"
                    className="btn btn-secondary input-editor-touch-btn"
                    onClick={() => {
                      const nextLock = !cropSquareLock;
                      setCropSquareLock(nextLock);
                      if (nextLock && history) {
                        setCropRect(
                          getDefaultSquareCrop(
                            history.current.width,
                            history.current.height,
                          ),
                        );
                      }
                    }}
                  >
                    {cropSquareLock ? '1:1 Square' : 'Free Aspect'}
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-primary input-editor-touch-btn input-editor-full-btn"
                  disabled={!history || !cropRect}
                  onClick={handleApplyCrop}
                >
                  Apply Crop
                </button>
              </div>
            )}

            {/* Brush / Eraser Options */}
            {(tool === 'brush' || tool === 'eraser') && (
              <div className="input-editor-section">
                <span className="pipe-label">Brush Size</span>
                <div
                  className="segmented input-editor-tool-seg"
                  role="group"
                  aria-label="Brush size"
                >
                  {(['s', 'm', 'l'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      className={`seg-btn input-editor-touch-seg ${brushSize === sz ? 'is-active' : ''}`}
                      aria-pressed={brushSize === sz}
                      onClick={() => setBrushSize(sz)}
                    >
                      {BRUSH_SIZES[sz].label}
                    </button>
                  ))}
                </div>

                {tool === 'brush' && (
                  <div className="input-editor-swatches" role="group" aria-label="Brush colors">
                    {PRESET_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        className={`input-editor-swatch ${brushColor.toUpperCase() === hex ? 'is-active' : ''}`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Brush color ${hex}`}
                        aria-pressed={brushColor.toUpperCase() === hex}
                        onClick={() => setBrushColor(hex)}
                      />
                    ))}
                    <label
                      className="input-editor-color-picker"
                      title="Custom brush color"
                    >
                      <span className="sr-only">Custom color</span>
                      <input
                        type="color"
                        value={brushColor}
                        onChange={(e: { target: HTMLInputElement }) =>
                          setBrushColor(e.target.value)
                        }
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Rotate & Flip */}
            <div className="input-editor-section">
              <span className="pipe-label">Rotate &amp; Flip</span>
              <div className="input-editor-transform-row">
                <button
                  type="button"
                  className="btn btn-secondary input-editor-touch-btn"
                  disabled={!history}
                  onClick={() => handleRotate('ccw')}
                >
                  ↺ 90°
                </button>
                <button
                  type="button"
                  className="btn btn-secondary input-editor-touch-btn"
                  disabled={!history}
                  onClick={() => handleRotate('cw')}
                >
                  ↻ 90°
                </button>
                <button
                  type="button"
                  className="btn btn-secondary input-editor-touch-btn"
                  disabled={!history}
                  onClick={handleFlipHorizontal}
                >
                  ⇄ Flip H
                </button>
              </div>
            </div>

            {/* Brightness & Contrast (pencil sketch booster) */}
            <div className="input-editor-section">
              <div className="pipe-field-row">
                <label className="pipe-label" htmlFor="input-editor-brightness">
                  Brightness
                </label>
                <span className="panel-meta">
                  {brightness > 0 ? `+${brightness}` : brightness}
                </span>
              </div>
              <input
                id="input-editor-brightness"
                type="range"
                min={-100}
                max={100}
                step={2}
                value={brightness}
                className="pipe-range input-editor-range"
                onChange={(e: { target: HTMLInputElement }) =>
                  setBrightness(Number(e.target.value))
                }
              />

              <div className="pipe-field-row">
                <label className="pipe-label" htmlFor="input-editor-contrast">
                  Contrast
                </label>
                <span className="panel-meta">
                  {contrast > 0 ? `+${contrast}` : contrast}
                </span>
              </div>
              <input
                id="input-editor-contrast"
                type="range"
                min={-100}
                max={100}
                step={2}
                value={contrast}
                className="pipe-range input-editor-range"
                onChange={(e: { target: HTMLInputElement }) =>
                  setContrast(Number(e.target.value))
                }
              />
            </div>

            {/* Undo & Reset to Original */}
            <div className="input-editor-history-row">
              <button
                type="button"
                className="btn btn-secondary input-editor-touch-btn"
                disabled={!canUndo}
                onClick={handleUndo}
              >
                Undo ({history?.undoStack.length ?? 0}/{INPUT_EDITOR_MAX_UNDO})
              </button>
              <button
                type="button"
                className="btn btn-secondary input-editor-touch-btn"
                disabled={!history}
                onClick={handleResetToOriginal}
              >
                Reset to Original
              </button>
            </div>
          </div>
        </div>

        <div className="modal-foot input-editor-foot">
          <button
            type="button"
            className="btn btn-secondary input-editor-touch-btn"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary input-editor-touch-btn"
            disabled={!history || loading}
            onClick={handleCommitApply}
          >
            Apply Input
          </button>
        </div>
      </div>
    </div>
  );
}
