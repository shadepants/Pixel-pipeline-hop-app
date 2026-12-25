import {
  canDisableFrame,
  createEmptyFourFrameStore,
  getActiveFrameLayer,
  getFrameDisplayLabel,
  MAX_FPS,
  MIN_FPS,
} from '../lib/frameStore.ts';
import { formatCallCost } from '../lib/sheet2x2.ts';
import type {
  SpriteFrameItem,
  StageBackdrop,
  StageRenderMode,
} from '../types.ts';

interface FrameTimelineProps {
  frames: readonly SpriteFrameItem[];
  backdrop: StageBackdrop;
  renderMode: StageRenderMode;
  pipelineEnabled: boolean;
  actionLabel: string;
  pendingFrames: ReadonlySet<string>;
  isBusy: boolean;
  fps: number;
  onChangeFps: (fps: number) => void;
  onOpenDebugger: () => void;
  onToggleFrameEnabled: (frameId: string) => void;
  onPreviewFrame: (frameKey: string) => void;
  onRegenerateFrame: (frame: SpriteFrameItem) => void;
  onEditFrame: (frameId: string) => void;
  stripContainerRef: { current: HTMLDivElement | null };
}

export function FrameTimeline({
  frames,
  backdrop,
  renderMode,
  pipelineEnabled,
  actionLabel,
  pendingFrames,
  isBusy,
  fps,
  onChangeFps,
  onOpenDebugger,
  onToggleFrameEnabled,
  onPreviewFrame,
  onRegenerateFrame,
  onEditFrame,
  stripContainerRef,
}: FrameTimelineProps) {
  const displayItems =
    frames.length > 0 ? frames : createEmptyFourFrameStore(actionLabel);

  return (
    <section
      className="panel sprite-strip-panel"
      aria-label="Animation frames"
    >
      <div className="timeline-head">
        <h2 className="panel-title">Frames</h2>
        <div className="timeline-fps" role="group" aria-label="Playback speed">
          <button
            type="button"
            className="btn btn-ghost btn-compact"
            aria-label="Slower"
            disabled={fps <= MIN_FPS}
            onClick={() => onChangeFps(fps - 1)}
          >
            −
          </button>
          <span className="timeline-fps-value" aria-live="polite">
            {fps} FPS
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-compact"
            aria-label="Faster"
            disabled={fps >= MAX_FPS}
            onClick={() => onChangeFps(fps + 1)}
          >
            +
          </button>
        </div>
        {/* The stage picks frames from the character's motion, so frame-exact
            play/pause and stepping live in the Frame Debugger. */}
        <button
          type="button"
          className="btn btn-ghost btn-compact"
          onClick={onOpenDebugger}
        >
          Step frames
        </button>
      </div>

      <div
        ref={stripContainerRef}
        className="strip-grid"
        data-grid-count={displayItems.length}
      >
        {displayItems.map((item) => {
          const frameKey = String(item.key);
          const isPending = pendingFrames.has(frameKey);
          const label = getFrameDisplayLabel(item, actionLabel);
          const activeLayer = getActiveFrameLayer(item, true);
          const clickable =
            Boolean(activeLayer?.url) && !isPending && item.enabled;
          const displaySrc =
            renderMode === 'normals' && item.normal?.url
              ? item.normal.url
              : renderMode === 'alpha' && item.alpha?.url
                ? item.alpha.url
                : activeLayer?.url;
          const ox = item.offsetX ?? 0;
          const oy = item.offsetY ?? 0;
          const hasOffset = ox !== 0 || oy !== 0;

          return (
            <div
              key={item.id}
              className={`frame-cell ${clickable ? 'is-clickable' : ''} ${!item.enabled ? 'is-disabled-frame' : ''}`}
              data-frame={frameKey}
              data-active={
                item.role === 'idle' &&
                item.index === 0 &&
                activeLayer?.url &&
                item.enabled
                  ? 'true'
                  : 'false'
              }
              role={clickable ? 'button' : undefined}
              tabIndex={clickable ? 0 : undefined}
              aria-label={clickable ? `Preview ${label} pose` : undefined}
              onClick={(e: {
                target: EventTarget;
                currentTarget: HTMLDivElement;
              }) => {
                if (!clickable) return;
                if ((e.target as HTMLElement).closest('button')) return;
                e.currentTarget.blur();
                onPreviewFrame(frameKey);
              }}
              onKeyDown={(e: {
                key: string;
                target: EventTarget;
                currentTarget: HTMLDivElement;
                preventDefault: () => void;
              }) => {
                // Ignore keys pressed on the buttons inside this cel
                if (!clickable || e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPreviewFrame(frameKey);
                }
              }}
            >
              <div className={`frame-well backdrop-${backdrop}`}>
                {isPending ? (
                  <div
                    className="frame-shimmer"
                    aria-label={`Generating ${label}`}
                  />
                ) : displaySrc ? (
                  <img
                    src={displaySrc}
                    alt={`${label} transparent sprite frame`}
                    width={activeLayer?.width || 256}
                    height={activeLayer?.height || 256}
                    crossOrigin="anonymous"
                    className={`frame-img ${activeLayer?.isPixelArt ? 'is-pixel-art' : ''}`}
                  />
                ) : (
                  <div className="frame-placeholder" />
                )}

              </div>

              <div className="frame-meta">
                <span className="frame-label">{label}</span>
                {isPending ? (
                  <span className="frame-state">Drawing</span>
                ) : !item.enabled ? (
                  <span className="frame-state frame-state-off">Off</span>
                ) : hasOffset ? (
                  <span className="frame-res" title={`Offset X:${ox} Y:${oy}`}>
                    {ox >= 0 ? `+${ox}` : ox},{oy >= 0 ? `+${oy}` : oy}
                  </span>
                ) : activeLayer?.isPixelArt ? (
                  <span className="frame-res">
                    {activeLayer.width}×{activeLayer.height}
                  </span>
                ) : null}
              </div>

              {!isPending && activeLayer?.url && (
                <div className="cel-actions">
                  <button
                    type="button"
                    className="cel-btn"
                    aria-pressed={item.enabled}
                    aria-label={`Include ${label} in the animation`}
                    title={item.enabled ? `Turn off ${label}` : `Turn on ${label}`}
                    disabled={
                      isBusy || (item.enabled && !canDisableFrame(frames, item.id))
                    }
                    onClick={() => onToggleFrameEnabled(item.id)}
                  >
                    {item.enabled ? 'On' : 'Off'}
                  </button>
                  {pipelineEnabled && (
                    <button
                      type="button"
                      className="cel-btn"
                      aria-label={`Edit ${label} 1x pixels`}
                      title={`Edit ${label} 1× pixels`}
                      disabled={isBusy}
                      onClick={() => onEditFrame(item.id)}
                    >
                      <svg
                        width="12"
                        height="12"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M11.3 2.4L13.6 4.7L5.6 12.7L2.5 13.5L3.3 10.4L11.3 2.4Z"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  )}
                  <button
                    type="button"
                    className="cel-btn"
                    aria-label={`Regenerate ${label}, ${formatCallCost(1)}`}
                    title={`Regenerate ${label} (${formatCallCost(1)})`}
                    disabled={isBusy}
                    onClick={() => onRegenerateFrame(item)}
                  >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M13.2 8A5.2 5.2 0 1 1 11.7 4.3"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                        <path
                          d="M11.8 1.9V4.5H9.2"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
