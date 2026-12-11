import { useCallback, useEffect, useRef, useState } from 'react';
import { hexToRgb, rgbToHex } from '../lib/oklab.ts';
import {
  FRAME_LABELS,
  FRAME_ORDER,
  type SpriteFrameKey,
  type SpriteSet,
} from '../types.ts';

type EditorTool = 'pencil' | 'eraser' | 'fill' | 'pick';

interface PixelEditorModalProps {
  open: boolean;
  initialFrame: SpriteFrameKey;
  sprites: SpriteSet;
  actionLabel: string;
  paletteHex: readonly string[];
  onClose: () => void;
  onSaveFrame: (frame: SpriteFrameKey, imageData: ImageData) => void;
  onResetFrame: (frame: SpriteFrameKey) => void;
}

function cloneImageData(img: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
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

export function PixelEditorModal({
  open,
  initialFrame,
  sprites,
  actionLabel,
  paletteHex,
  onClose,
  onSaveFrame,
  onResetFrame,
}: PixelEditorModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const workingRef = useRef<ImageData | null>(null);
  const onionRef = useRef<ImageData | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const drawingRef = useRef(false);

  const [activeFrame, setActiveFrame] = useState<SpriteFrameKey>(initialFrame);
  const [tool, setTool] = useState<EditorTool>('pencil');
  const [color, setColor] = useState<string>(paletteHex[0] || '#1F2024');
  const [showGrid, setShowGrid] = useState(true);
  const [mirrorX, setMirrorX] = useState(false);
  const [onionSkin, setOnionSkin] = useState(true);
  const [gridSize, setGridSize] = useState(32);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (open) {
      setActiveFrame(initialFrame);
      if (paletteHex.length > 0 && !paletteHex.includes(color)) {
        setColor(paletteHex[0]);
      }
    }
  }, [open, initialFrame, paletteHex]);

  const redrawCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = workingRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cw = canvas.width;
    const ch = canvas.height;
    const w = img.width;
    const h = img.height;
    const pxW = cw / w;
    const pxH = ch / h;

    // Transparency checker backdrop
    const checkerStep = Math.max(8, Math.round(pxW * 0.5));
    for (let y = 0; y < ch; y += checkerStep) {
      for (let x = 0; x < cw; x += checkerStep) {
        const alt =
          ((Math.floor(x / checkerStep) + Math.floor(y / checkerStep)) & 1) ===
          0;
        ctx.fillStyle = alt ? '#F8F6F1' : '#E6E2D8';
        ctx.fillRect(x, y, checkerStep, checkerStep);
      }
    }

    // Optional onion skin (idle ghost) when editing walk/action frames
    const onion = onionRef.current;
    if (onionSkin && onion && activeFrame !== 'idle') {
      const tmp = document.createElement('canvas');
      tmp.width = onion.width;
      tmp.height = onion.height;
      const tCtx = tmp.getContext('2d');
      if (tCtx) {
        tCtx.putImageData(onion, 0, 0);
        ctx.save();
        ctx.globalAlpha = 0.24;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, 0, 0, cw, ch);
        ctx.restore();
      }
    }

    // Draw working 1x sprite nearest-neighbor
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tCtx = tmp.getContext('2d');
    if (tCtx) {
      tCtx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tmp, 0, 0, cw, ch);
    }

    // Crisp pixel grid lines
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
  }, [activeFrame, mirrorX, onionSkin, showGrid]);

  // Decode selected frame + idle onion skin whenever modal opens or frame switches
  useEffect(() => {
    if (!open) return;
    const asset = sprites[activeFrame] ?? sprites.idle;
    if (!asset?.image) return;

    const decodeToImageData = (imgEl: HTMLImageElement): ImageData => {
      const w = imgEl.naturalWidth || 32;
      const h = imgEl.naturalHeight || 32;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const cCtx = c.getContext('2d', { willReadFrequently: true });
      if (!cCtx) throw new Error('Canvas unavailable');
      cCtx.imageSmoothingEnabled = false;
      cCtx.drawImage(imgEl, 0, 0, w, h);
      return cCtx.getImageData(0, 0, w, h);
    };

    const data = decodeToImageData(asset.image);
    workingRef.current = cloneImageData(data);
    onionRef.current = sprites.idle?.image
      ? decodeToImageData(sprites.idle.image)
      : null;

    historyRef.current = [cloneImageData(data)];
    historyIdxRef.current = 0;
    setGridSize(data.width);
    setCanUndo(false);
    setCanRedo(false);
    setDirty(false);
    redrawCanvas();
  }, [open, activeFrame, sprites, redrawCanvas]);

  useEffect(() => {
    if (open) redrawCanvas();
  }, [open, showGrid, mirrorX, onionSkin, redrawCanvas]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const pushHistory = () => {
    const cur = workingRef.current;
    if (!cur) return;
    const sliced = historyRef.current.slice(0, historyIdxRef.current + 1);
    sliced.push(cloneImageData(cur));
    if (sliced.length > 32) sliced.shift();
    historyRef.current = sliced;
    historyIdxRef.current = sliced.length - 1;
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(false);
    setDirty(true);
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

  const handleUndo = () => {
    if (historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    workingRef.current = cloneImageData(
      historyRef.current[historyIdxRef.current],
    );
    setCanUndo(historyIdxRef.current > 0);
    setCanRedo(historyIdxRef.current < historyRef.current.length - 1);
    setDirty(true);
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
    setDirty(true);
    redrawCanvas();
  };

  const handleApplyFrame = () => {
    if (!workingRef.current) return;
    onSaveFrame(activeFrame, cloneImageData(workingRef.current));
    setDirty(false);
  };

  const handleApplyAndClose = () => {
    if (workingRef.current && dirty) {
      onSaveFrame(activeFrame, cloneImageData(workingRef.current));
    }
    onClose();
  };

  return (
    <div
      className="modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-label="1x Pixel Canvas Editor"
      onClick={(e: { target: EventTarget; currentTarget: EventTarget }) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card pixel-editor-modal">
        <div className="modal-head">
          <div>
            <h2 className="modal-title">
              1× Pixel Canvas ({gridSize}×{gridSize})
            </h2>
          </div>
          <div className="segmented segmented-mini" role="tablist" aria-label="Edit frame">
            {FRAME_ORDER.map((k) => {
              const label = k === 'jump' ? actionLabel : FRAME_LABELS[k];
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={activeFrame === k}
                  disabled={!sprites[k]?.url}
                  className={`seg-btn ${activeFrame === k ? 'is-active' : ''}`}
                  onClick={() => {
                    if (dirty && workingRef.current) {
                      onSaveFrame(activeFrame, cloneImageData(workingRef.current));
                    }
                    setActiveFrame(k);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close pixel editor"
            onClick={onClose}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="sketch-toolbar pixel-editor-toolbar">
          <div className="segmented segmented-mini" role="group" aria-label="Pixel tool">
            {(
              [
                ['pencil', 'Pencil'],
                ['eraser', 'Erase'],
                ['fill', 'Fill'],
                ['pick', 'Pick'],
              ] as const
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                className={`seg-btn ${tool === t ? 'is-active' : ''}`}
                onClick={() => setTool(t)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="pixel-editor-toggles">
            <button
              type="button"
              className={`btn btn-xs ${showGrid ? 'btn-secondary' : 'btn-ghost'}`}
              aria-pressed={showGrid}
              onClick={() => setShowGrid((v) => !v)}
            >
              Grid
            </button>
            <button
              type="button"
              className={`btn btn-xs ${mirrorX ? 'btn-secondary' : 'btn-ghost'}`}
              aria-pressed={mirrorX}
              onClick={() => setMirrorX((v) => !v)}
            >
              Mirror X
            </button>
            {activeFrame !== 'idle' && (
              <button
                type="button"
                className={`btn btn-xs ${onionSkin ? 'btn-secondary' : 'btn-ghost'}`}
                aria-pressed={onionSkin}
                onClick={() => setOnionSkin((v) => !v)}
              >
                Onion
              </button>
            )}
          </div>
        </div>

        <div className="pixel-editor-main">
          <div className="pixel-editor-canvas-wrap">
            <canvas
              ref={canvasRef}
              width={448}
              height={448}
              className="pixel-editor-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
          </div>

          <div className="pixel-editor-palette-col">
            <div className="pipe-field-row">
              <span className="pipe-label">Active Color</span>
              <div className="chroma-picker-cluster">
                <input
                  type="color"
                  value={color}
                  aria-label="Custom pixel paint color"
                  className="chroma-color-input"
                  onChange={(e: { target: HTMLInputElement }) => {
                    setColor(e.target.value.toUpperCase());
                    if (tool === 'eraser') setTool('pencil');
                  }}
                />
                <span className="panel-meta">{color}</span>
              </div>
            </div>
            <div className="editor-swatch-grid" role="group" aria-label="Sprite palette colors">
              {paletteHex.slice(0, 48).map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={hex}
                  aria-label={`Select color ${hex}`}
                  className={`editor-swatch ${color.toUpperCase() === hex.toUpperCase() ? 'is-active' : ''}`}
                  style={{ backgroundColor: hex }}
                  onClick={() => {
                    setColor(hex.toUpperCase());
                    if (tool === 'eraser') setTool('pencil');
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="modal-foot">
          <div className="modal-foot-left">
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
              onClick={() => onResetFrame(activeFrame)}
            >
              Reset frame
            </button>
          </div>

          <div className="modal-foot-right">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              disabled={!dirty}
              onClick={handleApplyFrame}
            >
              Apply
            </button>
            <button
              type="button"
              className="btn btn-primary btn-compact"
              onClick={handleApplyAndClose}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
