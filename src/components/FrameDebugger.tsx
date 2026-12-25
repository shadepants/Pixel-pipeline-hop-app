import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getFrameBaselineY, FRAME_SIZE } from '../lib/atlas.ts';
import {
  clampFps,
  fpsToDurationMs,
  getActiveFrameLayer,
  getEnabledLoadedFrames,
  getFrameDisplayLabel,
  isFrameLastEnabled,
  MAX_FPS,
  MIN_FPS,
  resolveExportPlan,
} from '../lib/frameStore.ts';
import {
  CELL_REGEN_CALL_COUNT,
  formatCallCost,
  getManifestCellByKeyForGrid,
  getManifestCellForGrid,
} from '../lib/sheet2x2.ts';
import type {
  GridSize,
  OnionSkinMode,
  PendingCellRegen,
  PixelPipelineConfig,
  SpriteFrameItem,
  StageBackdrop,
  StageRenderMode,
} from '../types.ts';

interface FrameDebuggerProps {
  frames: readonly SpriteFrameItem[];
  gridSize: GridSize;
  actionLabel: string;
  fps: number;
  backdrop: StageBackdrop;
  renderMode: StageRenderMode;
  onionSkinMode: OnionSkinMode;
  pipelineConfig: PixelPipelineConfig;
  isBusy: boolean;
  retryCountdownSec: number;
  pendingCellRegen: PendingCellRegen | null;
  isRegeneratingCell: boolean;
  onChangeFps: (fps: number) => void;
  onChangeBackdrop: (backdrop: StageBackdrop) => void;
  onChangeOnionSkinMode: (mode: OnionSkinMode) => void;
  onToggleFrameEnabled: (frameId: string) => void;
  onToggleAlphaCleanup: (enabled: boolean) => void;
  onTogglePivotNormalize: (enabled: boolean) => void;
  onRegenerateCell: (cellIndex: number, frameId: string) => void;
  onAcceptPendingCell: () => void;
  onRejectPendingCell: () => void;
  onNudgeFrame: (frameId: string, dx: number, dy: number) => void;
  onResetFrameOffset: (frameId: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenPixelEditorForFrame?: (frameId: string) => void;
}

const BACKDROP_OPTIONS: readonly { id: StageBackdrop; label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'checker', label: 'Checker' },
  { id: 'dark', label: 'Dark' },
];

const ONION_OPTIONS: readonly { id: OnionSkinMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'prev', label: 'Prev' },
  { id: 'prev-next', label: 'Prev + Next' },
];

function createCheckerPattern(
  ctx: CanvasRenderingContext2D,
): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 32;
  tile.height = 32;
  const tileCtx = tile.getContext('2d', { colorSpace: 'srgb' });
  if (!tileCtx) return null;
  tileCtx.fillStyle = '#F8F6F1';
  tileCtx.fillRect(0, 0, 32, 32);
  tileCtx.fillStyle = '#E6E2D8';
  tileCtx.fillRect(16, 0, 16, 16);
  tileCtx.fillRect(0, 16, 16, 16);
  return ctx.createPattern(tile, 'repeat');
}

function drawBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  backdrop: StageBackdrop,
  checkerPattern: CanvasPattern | null,
): void {
  if (backdrop === 'dark') {
    ctx.fillStyle = '#1C1E24';
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (backdrop === 'checker') {
    ctx.fillStyle = checkerPattern ?? '#F8F6F1';
    ctx.fillRect(0, 0, w, h);
    return;
  }
  ctx.fillStyle = '#FAF8F4';
  ctx.fillRect(0, 0, w, h);
}

function getFrameImageSource(
  frame: SpriteFrameItem,
  renderMode: StageRenderMode,
): { img: HTMLImageElement | null; isPixelArt: boolean } {
  const activeLayer = getActiveFrameLayer(frame, true);
  const isPixelArt = Boolean(activeLayer?.isPixelArt);
  if (renderMode === 'normals' && frame.normal?.image) {
    return { img: frame.normal.image, isPixelArt };
  }
  if (renderMode === 'alpha' && frame.alpha?.image) {
    return { img: frame.alpha.image, isPixelArt };
  }
  return { img: activeLayer?.image ?? null, isPixelArt };
}

function drawTintedGhost(
  ctx: CanvasRenderingContext2D,
  tintCanvas: HTMLCanvasElement,
  img: HTMLImageElement,
  tintHex: string,
  drawX: number,
  drawY: number,
  drawSize: number,
  crisp: boolean,
): void {
  const srcW = Math.max(1, img.naturalWidth || 32);
  const srcH = Math.max(1, img.naturalHeight || 32);
  if (tintCanvas.width !== srcW || tintCanvas.height !== srcH) {
    tintCanvas.width = srcW;
    tintCanvas.height = srcH;
  }
  const tCtx = tintCanvas.getContext('2d', { colorSpace: 'srgb' });
  if (!tCtx) return;

  tCtx.clearRect(0, 0, srcW, srcH);
  tCtx.globalCompositeOperation = 'source-over';
  tCtx.imageSmoothingEnabled = !crisp;
  tCtx.drawImage(img, 0, 0, srcW, srcH);

  // Subtle color tint strictly masked to the sprite silhouette alpha
  tCtx.globalCompositeOperation = 'source-atop';
  tCtx.fillStyle = tintHex;
  tCtx.globalAlpha = 0.62;
  tCtx.fillRect(0, 0, srcW, srcH);
  tCtx.globalAlpha = 1;
  tCtx.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.imageSmoothingEnabled = !crisp;
  ctx.drawImage(tintCanvas, drawX, drawY, drawSize, drawSize);
  ctx.restore();
}

export function FrameDebugger({
  frames,
  gridSize,
  actionLabel,
  fps,
  backdrop,
  renderMode,
  onionSkinMode,
  pipelineConfig,
  isBusy,
  retryCountdownSec,
  pendingCellRegen,
  isRegeneratingCell,
  onChangeFps,
  onChangeBackdrop,
  onChangeOnionSkinMode,
  onToggleFrameEnabled,
  onToggleAlphaCleanup,
  onTogglePivotNormalize,
  onRegenerateCell,
  onAcceptPendingCell,
  onRejectPendingCell,
  onNudgeFrame,
  onResetFrameOffset,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenPixelEditorForFrame,
}: FrameDebuggerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const checkerPatternRef = useRef<CanvasPattern | null>(null);
  const cursorRef = useRef(0);

  const [isPlaying, setIsPlaying] = useState(true);
  const [activeTag, setActiveTag] = useState<string>('all');
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [playbackCursor, setPlaybackCursor] = useState(0);

  const enabledFrames = useMemo(() => getEnabledLoadedFrames(frames), [frames]);
  const exportPlan = useMemo(
    () => resolveExportPlan(frames, actionLabel),
    [frames, actionLabel],
  );

  const availableTags = useMemo(
    () =>
      exportPlan.animations.map((anim) => ({
        name: anim.name,
        loop: anim.loop,
        count: anim.frames.length,
        frameIds: new Set(anim.frames.map((d) => d.item.id)),
        frames: anim.frames
          .map((d) => enabledFrames.find((f) => f.id === d.item.id))
          .filter((f): f is SpriteFrameItem => Boolean(f)),
      })),
    [exportPlan, enabledFrames],
  );

  // Reset tag filter back to 'all' if the active tag no longer has frames
  useEffect(() => {
    if (
      activeTag !== 'all' &&
      !availableTags.some((t) => t.name === activeTag && t.frames.length > 0)
    ) {
      setActiveTag('all');
    }
  }, [activeTag, availableTags]);

  const activeTagEntry = useMemo(
    () =>
      activeTag === 'all'
        ? null
        : availableTags.find((t) => t.name === activeTag) ?? null,
    [activeTag, availableTags],
  );

  const playbackSequence = useMemo(
    () =>
      activeTagEntry && activeTagEntry.frames.length > 0
        ? activeTagEntry.frames
        : enabledFrames,
    [activeTagEntry, enabledFrames],
  );

  // Keep cursor/selectedFrameId aligned to playbackSequence
  const activeSeqIdx = useMemo(() => {
    if (playbackSequence.length === 0) return -1;
    if (
      playbackCursor >= 0 &&
      playbackCursor < playbackSequence.length &&
      (!selectedFrameId ||
        playbackSequence[playbackCursor].id === selectedFrameId)
    ) {
      return playbackCursor;
    }
    if (selectedFrameId) {
      const found = playbackSequence.findIndex((f) => f.id === selectedFrameId);
      if (found !== -1) return found;
    }
    return 0;
  }, [playbackSequence, playbackCursor, selectedFrameId]);

  const activeFrame =
    activeSeqIdx >= 0 ? playbackSequence[activeSeqIdx] : null;

  useEffect(() => {
    if (activeFrame && activeFrame.id !== selectedFrameId) {
      setSelectedFrameId(activeFrame.id);
    }
    if (activeSeqIdx >= 0 && activeSeqIdx !== playbackCursor) {
      setPlaybackCursor(activeSeqIdx);
    }
  }, [activeFrame, activeSeqIdx, playbackCursor, selectedFrameId]);

  // Pause playback automatically whenever a pending candidate arrives so the user can inspect it
  useEffect(() => {
    if (pendingCellRegen) {
      setIsPlaying(false);
      setActiveTag('all');
      setSelectedFrameId(pendingCellRegen.frameId);
    }
  }, [pendingCellRegen]);

  const clampedFps = clampFps(fps);
  const durationMs = fpsToDurationMs(clampedFps);

  useEffect(() => {
    if (activeSeqIdx >= 0) {
      cursorRef.current = activeSeqIdx;
    }
  }, [activeSeqIdx]);

  // Playback loop driven by shared live FPS (4–24) across active tag sequence or all enabled frames
  useEffect(() => {
    if (!isPlaying || playbackSequence.length <= 1 || pendingCellRegen) return;
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    const stepMs = 1000 / clampedFps;

    const tick = (now: number) => {
      const dt = Math.min(250, Math.max(0, now - lastTime));
      lastTime = now;
      elapsed += dt;
      if (elapsed >= stepMs) {
        const steps = Math.floor(elapsed / stepMs);
        elapsed -= steps * stepMs;
        const nextIdx = (cursorRef.current + steps) % playbackSequence.length;
        cursorRef.current = nextIdx;
        setPlaybackCursor(nextIdx);
        const nextFrame = playbackSequence[nextIdx];
        if (nextFrame) {
          setSelectedFrameId(nextFrame.id);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, playbackSequence, clampedFps, pendingCellRegen]);

  const selectFrameById = useCallback(
    (nextId: string) => {
      if (pendingCellRegen && pendingCellRegen.frameId !== nextId) {
        onRejectPendingCell();
      }
      setIsPlaying(false);
      const inSeq = playbackSequence.findIndex((f) => f.id === nextId);
      if (inSeq !== -1) {
        setPlaybackCursor(inSeq);
      } else {
        setActiveTag('all');
        const allIdx = enabledFrames.findIndex((f) => f.id === nextId);
        if (allIdx !== -1) setPlaybackCursor(allIdx);
      }
      setSelectedFrameId(nextId);
    },
    [enabledFrames, onRejectPendingCell, pendingCellRegen, playbackSequence],
  );

  const handleStep = useCallback(
    (delta: -1 | 1) => {
      if (playbackSequence.length === 0) return;
      const base = activeSeqIdx >= 0 ? activeSeqIdx : 0;
      const nextIdx =
        (base + delta + playbackSequence.length) % playbackSequence.length;
      setIsPlaying(false);
      setPlaybackCursor(nextIdx);
      setSelectedFrameId(playbackSequence[nextIdx].id);
    },
    [activeSeqIdx, playbackSequence],
  );

  const isViewingPending = Boolean(
    pendingCellRegen && activeFrame && pendingCellRegen.frameId === activeFrame.id,
  );

  // Render active frame (or pending regen preview) + 25% cyan/magenta onion skin ghosts + pivot crosshair
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(200, Math.round(rect.width || 480));
    const cssH = Math.max(200, Math.round(rect.height || 300));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (
      canvas.width !== Math.round(cssW * dpr) ||
      canvas.height !== Math.round(cssH * dpr)
    ) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (backdrop === 'checker' && !checkerPatternRef.current) {
      checkerPatternRef.current = createCheckerPattern(ctx);
    }
    drawBackdrop(ctx, cssW, cssH, backdrop, checkerPatternRef.current);

    const isDark = backdrop === 'dark';

    if (activeFrame) {
      const spriteSize = Math.round(Math.min(cssW, cssH) * 0.72);
      const drawX = Math.round((cssW - spriteSize) * 0.5);
      const drawY = Math.round((cssH - spriteSize) * 0.5);

      // Draw subtle drafting frame boundary
      ctx.strokeStyle = isViewingPending
        ? '#C93B1E'
        : isDark
          ? 'rgba(255, 253, 249, 0.14)'
          : 'rgba(31, 32, 36, 0.12)';
      ctx.lineWidth = isViewingPending ? 1.5 : 1;
      ctx.strokeRect(drawX + 0.5, drawY + 0.5, spriteSize, spriteSize);

      // Onion skin ghosts (Frame Debugger canvas only; never baked into Test Stage or exports)
      // When reviewing a pending candidate, also show previous/current ghost if onionSkinMode is active
      const effectiveOnionMode: OnionSkinMode =
        isViewingPending && onionSkinMode === 'off' ? 'prev' : onionSkinMode;

      if (effectiveOnionMode !== 'off' && playbackSequence.length > 1) {
        if (!tintCanvasRef.current) {
          tintCanvasRef.current = document.createElement('canvas');
        }
        const prevIdx =
          (activeSeqIdx - 1 + playbackSequence.length) %
          playbackSequence.length;
        const prevFrame = playbackSequence[prevIdx];
        const prevSrc = getFrameImageSource(prevFrame, renderMode);
        if (prevSrc.img && prevSrc.img.complete && prevSrc.img.naturalWidth > 0) {
          drawTintedGhost(
            ctx,
            tintCanvasRef.current,
            prevSrc.img,
            '#0EA5E9',
            drawX,
            drawY,
            spriteSize,
            prevSrc.isPixelArt,
          );
        }

        if (effectiveOnionMode === 'prev-next') {
          const nextIdx = (activeSeqIdx + 1) % playbackSequence.length;
          if (nextIdx !== prevIdx) {
            const nextFrame = playbackSequence[nextIdx];
            const nextSrc = getFrameImageSource(nextFrame, renderMode);
            if (
              nextSrc.img &&
              nextSrc.img.complete &&
              nextSrc.img.naturalWidth > 0
            ) {
              drawTintedGhost(
                ctx,
                tintCanvasRef.current,
                nextSrc.img,
                '#E11D48',
                drawX,
                drawY,
                spriteSize,
                nextSrc.isPixelArt,
              );
            }
          }
        }
      }

      // Draw pending candidate preview OR committed active frame
      const curSrc =
        isViewingPending && pendingCellRegen
          ? {
              img: pendingCellRegen.previewImage,
              isPixelArt: pendingCellRegen.isPixelArt,
            }
          : getFrameImageSource(activeFrame, renderMode);

      if (curSrc.img && curSrc.img.complete && curSrc.img.naturalWidth > 0) {
        ctx.save();
        ctx.imageSmoothingEnabled = !curSrc.isPixelArt;
        if (!curSrc.isPixelArt) {
          ctx.imageSmoothingQuality = 'high';
        }
        ctx.drawImage(curSrc.img, drawX, drawY, spriteSize, spriteSize);
        ctx.restore();
      }

      // Pivot baseline guide (bottom-center when pivotNormalize ON; raw center when OFF)
      const baselineY = getFrameBaselineY(activeFrame.role, actionLabel);
      const pivotRatioY = pipelineConfig.pivotNormalize
        ? baselineY / FRAME_SIZE
        : 0.5;
      const py = Math.round(drawY + spriteSize * pivotRatioY) + 0.5;
      const px = Math.round(drawX + spriteSize * 0.5) + 0.5;

      ctx.save();
      ctx.strokeStyle = pipelineConfig.pivotNormalize
        ? isDark
          ? 'rgba(255, 205, 117, 0.55)'
          : 'rgba(201, 59, 30, 0.45)'
        : isDark
          ? 'rgba(255, 253, 249, 0.25)'
          : 'rgba(31, 32, 36, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(drawX, py);
      ctx.lineTo(drawX + spriteSize, py);
      ctx.stroke();
      ctx.setLineDash([]);

      // Small pivot crosshair marker
      ctx.beginPath();
      ctx.moveTo(px - 6, py);
      ctx.lineTo(px + 6, py);
      ctx.moveTo(px, py - 6);
      ctx.lineTo(px, py + 6);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }, [
    actionLabel,
    activeSeqIdx,
    activeFrame,
    backdrop,
    playbackSequence,
    isViewingPending,
    onionSkinMode,
    pendingCellRegen,
    pipelineConfig.pivotNormalize,
    renderMode,
  ]);

  const alphaCleanupChecked = pipelineConfig.enabled && pipelineConfig.binaryAlpha;
  const isDark = backdrop === 'dark';
  const activeLabel = activeFrame
    ? getFrameDisplayLabel(activeFrame, actionLabel)
    : 'No frame';
  const activeGridSize: GridSize =
    activeFrame?.gridSize ??
    (frames.length === 16 ? 4 : frames.length === 9 ? 3 : gridSize);
  const activeManifest = activeFrame
    ? (getManifestCellByKeyForGrid(activeGridSize, String(activeFrame.key)) ??
      getManifestCellForGrid(activeGridSize, activeFrame.index))
    : undefined;
  const canRegenSelectedCell = Boolean(
    activeFrame && activeManifest && !isBusy && !isRegeneratingCell && retryCountdownSec === 0,
  );

  return (
    <section
      className="panel debugger-shell"
      aria-label="Sprite Frame Debugger"
    >
      {/* Top debugger viewport with shared backdrop switcher & live telemetry badge */}
      <div className={`debugger-viewport ${isDark ? 'is-dark-stage' : ''}`}>
        <canvas
          ref={canvasRef}
          className="debugger-canvas"
          aria-label="Frame debugger preview canvas"
        />

        <div className="debugger-top-left">
          <span className={`debugger-pill ${isDark ? 'is-dark' : ''}`}>
            {playbackSequence.length > 0
              ? `${activeSeqIdx + 1} / ${playbackSequence.length} · ${activeLabel}${activeTag !== 'all' ? ` [${activeTag}]` : ''}${isViewingPending ? ' (Pending)' : ''}`
              : 'No active frames'}
          </span>
          {(onionSkinMode !== 'off' || isViewingPending) && playbackSequence.length > 1 && (
            <span className={`debugger-onion-legend ${isDark ? 'is-dark' : ''}`}>
              <span className="onion-dot onion-dot-prev" aria-hidden="true" />
              Prev
              {onionSkinMode === 'prev-next' && (
                <>
                  <span className="onion-dot onion-dot-next" aria-hidden="true" />
                  Next
                </>
              )}
            </span>
          )}
        </div>

        <div className="debugger-top-right">
          <div
            className={`segmented segmented-mini stage-backdrop-switch ${isDark ? 'is-dark' : ''}`}
            role="group"
            aria-label="Debugger backdrop"
          >
            {BACKDROP_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`seg-btn debugger-touch-seg ${backdrop === opt.id ? 'is-active' : ''}`}
                aria-pressed={backdrop === opt.id}
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  onChangeBackdrop(opt.id);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Pending Cell Regeneration Review Bar (never mutates Test Stage or exports until Accept) */}
      {pendingCellRegen && (
        <div
          className="debugger-pending-card"
          role="region"
          aria-label="Pending cell regeneration review"
        >
          <div className="debugger-pending-head">
            <div className="debugger-pending-copy">
              <strong>
                Pending cell preview · {activeLabel} (stage &amp; exports unchanged)
              </strong>
              <small>
                Height {pendingCellRegen.scaleCheck.candidateHeightPx}px vs. sheet median{' '}
                {Math.round(pendingCellRegen.scaleCheck.sheetMedianHeightPx)}px (
                {pendingCellRegen.scaleCheck.deltaPct > 0 ? '+' : ''}
                {pendingCellRegen.scaleCheck.deltaPct}%)
                {pipelineConfig.enabled ? ' · locked sheet palette' : ''}
              </small>
            </div>

            <div className="debugger-pending-actions">
              <button
                type="button"
                className="btn btn-primary debugger-touch-btn"
                onClick={onAcceptPendingCell}
              >
                Accept
              </button>
              <button
                type="button"
                className="btn btn-secondary debugger-touch-btn"
                onClick={onRejectPendingCell}
              >
                Reject
              </button>
            </div>
          </div>

          {pendingCellRegen.scaleCheck.warning && (
            <div className="debugger-scale-warn" role="status">
              {pendingCellRegen.scaleCheck.warning}
            </div>
          )}
        </div>
      )}

      {/* Animation Tag Filter + Undo/Redo Bar */}
      <div className="debugger-tag-bar">
        <div
          className="debugger-tag-pills"
          role="group"
          aria-label="Filter playback by animation tag"
        >
          <button
            type="button"
            className={`debugger-tag-pill ${activeTag === 'all' ? 'is-active' : ''}`}
            aria-pressed={activeTag === 'all'}
            onClick={() => {
              setActiveTag('all');
              setPlaybackCursor(0);
            }}
          >
            All ({enabledFrames.length})
          </button>
          {availableTags.map((tag) => (
            <button
              key={tag.name}
              type="button"
              className={`debugger-tag-pill ${activeTag === tag.name ? 'is-active' : ''}`}
              aria-pressed={activeTag === tag.name}
              onClick={() => {
                setActiveTag(tag.name);
                setPlaybackCursor(0);
                if (tag.frames[0]) {
                  setSelectedFrameId(tag.frames[0].id);
                }
              }}
            >
              {tag.name} ({tag.count})
            </button>
          ))}
        </div>

        <div className="debugger-history-actions" role="group" aria-label="Edit history">
          <button
            type="button"
            className="btn btn-ghost debugger-touch-btn debugger-history-btn"
            disabled={!canUndo || isBusy}
            title="Undo frame toggle, nudge, or pixel edit (Ctrl/Cmd+Z)"
            onClick={onUndo}
          >
            ↶ Undo
          </button>
          <button
            type="button"
            className="btn btn-ghost debugger-touch-btn debugger-history-btn"
            disabled={!canRedo || isBusy}
            title="Redo frame edit (Ctrl/Cmd+Shift+Z)"
            onClick={onRedo}
          >
            ↷ Redo
          </button>
        </div>
      </div>

      {/* Transport + FPS + Onion Skin Controls */}
      <div className="debugger-controls-grid">
        <div className="debugger-transport-row" role="group" aria-label="Playback transport">
          <button
            type="button"
            className="btn btn-secondary debugger-touch-btn"
            disabled={playbackSequence.length <= 1}
            aria-label="Previous frame"
            onClick={() => handleStep(-1)}
          >
            ‹ Prev
          </button>
          <button
            type="button"
            className={`btn debugger-touch-btn ${isPlaying ? 'btn-primary' : 'btn-secondary'}`}
            disabled={playbackSequence.length <= 1 || Boolean(pendingCellRegen)}
            aria-pressed={isPlaying}
            aria-label={isPlaying ? 'Pause playback' : 'Play animation'}
            onClick={() => setIsPlaying((p) => !p)}
          >
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            className="btn btn-secondary debugger-touch-btn"
            disabled={playbackSequence.length <= 1}
            aria-label="Next frame"
            onClick={() => handleStep(1)}
          >
            Next ›
          </button>
        </div>

        <div className="debugger-fps-box">
          <div className="pipe-field-row">
            <label className="pipe-label" htmlFor="debugger-fps-range">
              Playback &amp; Export FPS
            </label>
            <span className="panel-meta">
              {clampedFps} FPS · {durationMs} ms
            </span>
          </div>
          <input
            id="debugger-fps-range"
            type="range"
            min={MIN_FPS}
            max={MAX_FPS}
            step={1}
            value={clampedFps}
            className="pipe-range debugger-fps-range"
            aria-label="Playback and export frames per second"
            onChange={(e: { target: HTMLInputElement }) =>
              onChangeFps(Number(e.target.value))
            }
          />
        </div>

        <div className="debugger-onion-box">
          <span className="pipe-label">Onion Skin (25%)</span>
          <div
            className="segmented segmented-mini debugger-onion-seg"
            role="group"
            aria-label="Onion skin ghost mode"
          >
            {ONION_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`seg-btn debugger-touch-seg ${onionSkinMode === opt.id ? 'is-active' : ''}`}
                aria-pressed={onionSkinMode === opt.id}
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  onChangeOnionSkinMode(opt.id);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dual-Reference Single Cell Regen + Per-Frame Alignment Nudge Bar */}
      {activeFrame && activeManifest && (
        <div className="debugger-regen-row">
          <div className="debugger-regen-meta">
            <strong>Cell ({activeManifest.col},{activeManifest.row}) · {activeLabel}</strong>
            <small>
              Dual-reference regen passes your character input + current sheet for an isolated 1:1 cell
            </small>
          </div>
          <div className="debugger-regen-actions">
            {onOpenPixelEditorForFrame && (
              <button
                type="button"
                className="btn btn-secondary debugger-touch-btn"
                disabled={isBusy}
                onClick={() => onOpenPixelEditorForFrame(activeFrame.id)}
              >
                Edit Pixels
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary debugger-touch-btn debugger-regen-btn"
              disabled={!canRegenSelectedCell}
              onClick={() => {
                if (pendingCellRegen) {
                  onRejectPendingCell();
                }
                onRegenerateCell(activeManifest.cellIndex, activeFrame.id);
              }}
            >
              {isRegeneratingCell ? (
                <>
                  <span className="spinner spinner-dark" aria-hidden="true" />
                  <span>Regenerating cell...</span>
                </>
              ) : retryCountdownSec > 0 ? (
                <span>Retry in {retryCountdownSec}s</span>
              ) : (
                <span>
                  Regenerate {activeLabel} ({formatCallCost(CELL_REGEN_CALL_COUNT)})
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {activeFrame && (
        <div className="debugger-nudge-row" role="group" aria-label="Per-frame alignment nudge">
          <div className="debugger-nudge-meta">
            <strong>Frame Nudge · {activeLabel}</strong>
            <small>
              Offset X: {(activeFrame.offsetX ?? 0) >= 0 ? `+${activeFrame.offsetX ?? 0}` : activeFrame.offsetX}px · Y:{' '}
              {(activeFrame.offsetY ?? 0) >= 0 ? `+${activeFrame.offsetY ?? 0}` : activeFrame.offsetY}px (applies live to stage &amp; exports)
            </small>
          </div>
          <div className="debugger-nudge-controls">
            <button
              type="button"
              className="btn btn-secondary debugger-nudge-btn"
              disabled={isBusy}
              aria-label={`Nudge ${activeLabel} left 1 pixel`}
              onClick={() => onNudgeFrame(activeFrame.id, -1, 0)}
            >
              ←
            </button>
            <button
              type="button"
              className="btn btn-secondary debugger-nudge-btn"
              disabled={isBusy}
              aria-label={`Nudge ${activeLabel} up 1 pixel`}
              onClick={() => onNudgeFrame(activeFrame.id, 0, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="btn btn-secondary debugger-nudge-btn"
              disabled={isBusy}
              aria-label={`Nudge ${activeLabel} down 1 pixel`}
              onClick={() => onNudgeFrame(activeFrame.id, 0, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="btn btn-secondary debugger-nudge-btn"
              disabled={isBusy}
              aria-label={`Nudge ${activeLabel} right 1 pixel`}
              onClick={() => onNudgeFrame(activeFrame.id, 1, 0)}
            >
              →
            </button>
            <button
              type="button"
              className="btn btn-ghost debugger-touch-btn"
              disabled={
                isBusy ||
                ((activeFrame.offsetX ?? 0) === 0 &&
                  (activeFrame.offsetY ?? 0) === 0)
              }
              onClick={() => onResetFrameOffset(activeFrame.id)}
            >
              Reset
            </button>
          </div>
        </div>
      )}

      {/* Live Pipeline Toggles (shared binary alpha path & bottom-center pivot normalization) */}
      <div className="debugger-toggles-row">
        <label className="debugger-toggle-card">
          <span className="debugger-toggle-copy">
            <strong>Alpha Halo Cleanup</strong>
            <small>
              Binary 1-bit alpha · threshold {pipelineConfig.alphaThreshold}/255
            </small>
          </span>
          <input
            type="checkbox"
            className="debugger-checkbox"
            checked={alphaCleanupChecked}
            disabled={isBusy}
            onChange={(e: { target: HTMLInputElement }) =>
              onToggleAlphaCleanup(e.target.checked)
            }
          />
        </label>

        <label className="debugger-toggle-card">
          <span className="debugger-toggle-copy">
            <strong>Bottom-Center Pivot</strong>
            <small>
              {pipelineConfig.pivotNormalize
                ? 'Foot-aligned baseline (QA active)'
                : 'Bypassed · raw unshifted placement'}
            </small>
          </span>
          <input
            type="checkbox"
            className="debugger-checkbox"
            checked={pipelineConfig.pivotNormalize}
            disabled={isBusy}
            onChange={(e: { target: HTMLInputElement }) =>
              onTogglePivotNormalize(e.target.checked)
            }
          />
        </label>
      </div>

      {/* Per-frame thumbnail strip with >=44px enable/disable toggles & last-enabled guard */}
      <div className="debugger-strip-wrap">
        <div className="pipe-field-row debugger-strip-head">
          <span className="pipe-label">
            Frame Sequence ({enabledFrames.length}/{frames.length} enabled)
          </span>
          <span className="panel-meta">Disabled frames excluded from stage &amp; export</span>
        </div>

        <div className="debugger-frame-grid" role="list" aria-label="Debugger frames">
          {frames.map((frame) => {
            const label = getFrameDisplayLabel(frame, actionLabel);
            const activeLayer = getActiveFrameLayer(frame, true);
            const hasPendingForCard = pendingCellRegen?.frameId === frame.id;
            const thumbSrc = hasPendingForCard
              ? pendingCellRegen.previewUrl
              : renderMode === 'normals' && frame.normal?.url
                ? frame.normal.url
                : renderMode === 'alpha' && frame.alpha?.url
                  ? frame.alpha.url
                  : activeLayer?.url;
            const isSelected = activeFrame?.id === frame.id;
            const isLastEnabled = isFrameLastEnabled(frames, frame.id);
            const inActiveTag =
              !activeTagEntry || activeTagEntry.frameIds.has(frame.id);
            const hasOffset =
              (frame.offsetX ?? 0) !== 0 || (frame.offsetY ?? 0) !== 0;

            return (
              <div
                key={frame.id}
                role="listitem"
                className={`debugger-frame-card ${isSelected ? 'is-selected' : ''} ${!frame.enabled ? 'is-disabled' : ''} ${!inActiveTag && frame.enabled ? 'is-outside-tag' : ''} ${hasPendingForCard ? 'is-pending-regen' : ''}`}
              >
                <button
                  type="button"
                  className={`debugger-frame-thumb backdrop-${backdrop}`}
                  disabled={!frame.enabled || !thumbSrc}
                  aria-label={`Inspect ${label}`}
                  onClick={() => {
                    if (!frame.enabled) return;
                    selectFrameById(frame.id);
                  }}
                >
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={`${label} frame thumbnail`}
                      width={activeLayer?.width || 256}
                      height={activeLayer?.height || 256}
                      crossOrigin="anonymous"
                      className={`frame-img ${activeLayer?.isPixelArt ? 'is-pixel-art' : ''}`}
                    />
                  ) : (
                    <div className="frame-placeholder" />
                  )}
                </button>

                <div className="debugger-frame-footer">
                  <div className="debugger-frame-title">
                    <span className="debugger-frame-idx">
                      #{frame.index + 1}
                      {hasPendingForCard ? ' · New' : ''}
                      {hasOffset
                        ? ` · ${frame.offsetX ?? 0},${frame.offsetY ?? 0}`
                        : ''}
                    </span>
                    <span className="frame-label">{label}</span>
                  </div>
                  <button
                    type="button"
                    className={`debugger-enable-btn ${frame.enabled ? 'is-on' : 'is-off'}`}
                    disabled={isLastEnabled}
                    aria-pressed={frame.enabled}
                    aria-label={
                      isLastEnabled
                        ? `${label} is the last enabled frame and cannot be disabled`
                        : frame.enabled
                          ? `Disable ${label}`
                          : `Enable ${label}`
                    }
                    title={
                      isLastEnabled
                        ? 'At least one frame must stay enabled'
                        : frame.enabled
                          ? `Disable ${label}`
                          : `Enable ${label}`
                    }
                    onClick={() => onToggleFrameEnabled(frame.id)}
                  >
                    {isLastEnabled ? 'Locked' : frame.enabled ? 'On' : 'Off'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
