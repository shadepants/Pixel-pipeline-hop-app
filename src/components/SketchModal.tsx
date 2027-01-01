import { trapDialogFocus } from './trapDialogFocus';
import { useEffect, useRef, useState } from 'react';

interface SketchModalProps {
  open: boolean;
  onClose: () => void;
  onApplySketch: (dataUrl: string) => void;
}

const SWATCHES = [
  { hex: '#1F2024', label: 'Ink' },
  { hex: '#E54D2E', label: 'Coral' },
  { hex: '#2B6B7F', label: 'Teal' },
  { hex: '#548253', label: 'Sage' },
  { hex: '#DF9728', label: 'Ochre' },
  { hex: '#B44A68', label: 'Berry' },
] as const;

const PEN_SIZES = [
  { label: 'Thin', width: 4 },
  { label: 'Medium', width: 9 },
  { label: 'Bold', width: 16 },
] as const;

const CANVAS_SIZE = 512;

export function SketchModal({
  open,
  onClose,
  onApplySketch,
}: SketchModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const [color, setColor] = useState<string>(SWATCHES[0].hex);
  const [penSize, setPenSize] = useState<number>(PEN_SIZES[1].width);
  const [eraser, setEraser] = useState(false);
  const [hasStrokes, setHasStrokes] = useState(false);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true, alpha: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    historyRef.current = [ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE)];
    setHasStrokes(false);
    setEraser(false);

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

  const getCanvasPoint = (e: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * CANVAS_SIZE,
      y: ((e.clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
  };

  const handlePointerDown = (e: {
    clientX: number;
    clientY: number;
    pointerId: number;
  }) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!canvas || !ctx) return;

    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;

    ctx.save();
    ctx.globalCompositeOperation = eraser ? 'destination-out' : 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = eraser ? penSize * 2 : penSize;

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, (eraser ? penSize * 2 : penSize) * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    setHasStrokes(true);
  };

  const handlePointerMove = (e: { clientX: number; clientY: number }) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { colorSpace: 'srgb' });
    if (!canvas || !ctx || !lastPtRef.current) return;

    const pt = getCanvasPoint(e);
    ctx.save();
    ctx.globalCompositeOperation = eraser ? 'destination-out' : 'source-over';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = eraser ? penSize * 2 : penSize;

    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();
    lastPtRef.current = pt;
  };

  const finishStroke = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPtRef.current = null;

    const ctx = canvasRef.current?.getContext('2d', {
      colorSpace: 'srgb',
      willReadFrequently: true,
    });
    if (!ctx) return;
    historyRef.current.push(ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE));
    if (historyRef.current.length > 26) {
      historyRef.current.shift();
    }
  };

  const handleUndo = () => {
    const ctx = canvasRef.current?.getContext('2d', {
      colorSpace: 'srgb',
      willReadFrequently: true,
    });
    if (!ctx || historyRef.current.length <= 1) return;
    historyRef.current.pop();
    const prev = historyRef.current[historyRef.current.length - 1];
    ctx.putImageData(prev, 0, 0);
    setHasStrokes(historyRef.current.length > 1);
  };

  const handleClear = () => {
    const ctx = canvasRef.current?.getContext('2d', {
      colorSpace: 'srgb',
      willReadFrequently: true,
    });
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    historyRef.current = [ctx.getImageData(0, 0, CANVAS_SIZE, CANVAS_SIZE)];
    setHasStrokes(false);
  };

  const handleApply = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    onApplySketch(canvas.toDataURL('image/png'));
    onClose();
  };

  return (
    <div
      className="modal-scrim"
      ref={trapDialogFocus}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Sketch character"
      onClick={(e: { target: EventTarget; currentTarget: EventTarget }) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card sketch-modal">
        <div className="modal-head">
          <h2 className="modal-title">Sketch character</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close sketch pad"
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

        <div className="sketch-toolbar">
          <div className="swatch-row" role="group" aria-label="Ink color">
            {SWATCHES.map((s) => (
              <button
                key={s.hex}
                type="button"
                aria-label={s.label}
                aria-pressed={!eraser && color === s.hex}
                className={`color-swatch ${!eraser && color === s.hex ? 'is-active' : ''}`}
                style={{ backgroundColor: s.hex }}
                onClick={() => {
                  setColor(s.hex);
                  setEraser(false);
                }}
              />
            ))}
          </div>

          <div className="sketch-tools-right">
            <div className="segmented segmented-mini" role="group" aria-label="Pen size">
              {PEN_SIZES.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`seg-btn ${!eraser && penSize === p.width ? 'is-active' : ''}`}
                  onClick={() => {
                    setPenSize(p.width);
                    setEraser(false);
                  }}
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                className={`seg-btn ${eraser ? 'is-active' : ''}`}
                onClick={() => setEraser((prev) => !prev)}
              >
                Eraser
              </button>
            </div>
          </div>
        </div>

        <div className="sketch-canvas-wrap">
          <canvas
            ref={canvasRef}
            width={CANVAS_SIZE}
            height={CANVAS_SIZE}
            className="sketch-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
          />
        </div>

        <div className="modal-foot">
          <div className="modal-foot-left">
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={handleUndo}
              disabled={!hasStrokes}
            >
              Undo
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={handleClear}
              disabled={!hasStrokes}
            >
              Clear
            </button>
          </div>
          <div className="modal-foot-right">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-compact"
              disabled={!hasStrokes}
              onClick={handleApply}
            >
              Use sketch
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
