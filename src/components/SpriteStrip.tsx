import {
  createEmptyFourFrameStore,
  getActiveFrameLayer,
  getFrameDisplayLabel,
  isLegacyFrameKey,
} from '../lib/frameStore.ts';
import type {
  SpriteFrameItem,
  SpriteFrameKey,
  StageBackdrop,
  StageRenderMode,
} from '../types.ts';

interface SpriteStripProps {
  frames: readonly SpriteFrameItem[];
  backdrop: StageBackdrop;
  renderMode: StageRenderMode;
  pipelineEnabled: boolean;
  actionLabel: string;
  pendingFrames: ReadonlySet<string>;
  isBusy: boolean;
  onPreviewFrame: (frame: SpriteFrameKey) => void;
  onRegenerateFrame: (frame: SpriteFrameKey) => void;
  onEditFrame: (frame: SpriteFrameKey) => void;
  stripContainerRef: { current: HTMLDivElement | null };
}

export function SpriteStrip({
  frames,
  backdrop,
  renderMode,
  pipelineEnabled,
  actionLabel,
  pendingFrames,
  isBusy,
  onPreviewFrame,
  onRegenerateFrame,
  onEditFrame,
  stripContainerRef,
}: SpriteStripProps) {
  const displayItems =
    frames.length > 0 ? frames : createEmptyFourFrameStore(actionLabel);

  return (
    <section
      className="panel sprite-strip-panel"
      aria-label="Transparent sprite frames"
    >
      <div
        ref={stripContainerRef}
        className="strip-grid"
        data-grid-count={displayItems.length}
      >
        {displayItems.map((item) => {
          const legacyKey = isLegacyFrameKey(String(item.key))
            ? (item.key as SpriteFrameKey)
            : null;
          const isPending = pendingFrames.has(String(item.key));
          const label = getFrameDisplayLabel(item, actionLabel);
          const activeLayer = getActiveFrameLayer(item, true);
          const clickable =
            Boolean(activeLayer?.url) &&
            !isPending &&
            item.enabled &&
            Boolean(legacyKey);
          const displaySrc =
            renderMode === 'normals' && item.normal?.url
              ? item.normal.url
              : renderMode === 'alpha' && item.alpha?.url
                ? item.alpha.url
                : activeLayer?.url;

          return (
            <div
              key={item.id}
              className={`frame-cell ${clickable ? 'is-clickable' : ''} ${!item.enabled ? 'is-disabled-frame' : ''}`}
              data-frame={item.key}
              data-active={
                item.role === 'idle' && activeLayer?.url && item.enabled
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
                if (!clickable || !legacyKey) return;
                if ((e.target as HTMLElement).closest('.frame-action-btn'))
                  return;
                e.currentTarget.blur();
                onPreviewFrame(legacyKey);
              }}
              onKeyDown={(e: { key: string; preventDefault: () => void }) => {
                if (!clickable || !legacyKey) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onPreviewFrame(legacyKey);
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

                {!isPending && activeLayer?.url && legacyKey && (
                  <div className="frame-overlay-actions">
                    {pipelineEnabled && (
                      <button
                        type="button"
                        className="frame-action-btn frame-edit-btn"
                        aria-label={`Edit ${label} 1x pixels`}
                        title={`Edit ${label} 1× pixels`}
                        disabled={isBusy}
                        onClick={(e: {
                          stopPropagation: () => void;
                          currentTarget: HTMLButtonElement;
                        }) => {
                          e.stopPropagation();
                          e.currentTarget.blur();
                          onEditFrame(legacyKey);
                        }}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 16 16"
                          fill="none"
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
                      className="frame-action-btn frame-reroll-btn"
                      aria-label={`Regenerate ${label}`}
                      title={`Regenerate ${label}`}
                      disabled={isBusy}
                      onClick={(e: {
                        stopPropagation: () => void;
                        currentTarget: HTMLButtonElement;
                      }) => {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        onRegenerateFrame(legacyKey);
                      }}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 16 16"
                        fill="none"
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

              <div className="frame-meta">
                <span className="frame-label">{label}</span>
                {isPending ? (
                  <span className="frame-state">Drawing</span>
                ) : !item.enabled ? (
                  <span className="frame-state frame-state-off">Off</span>
                ) : activeLayer?.isPixelArt ? (
                  <span className="frame-res">
                    {activeLayer.width}×{activeLayer.height}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
