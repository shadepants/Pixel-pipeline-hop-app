import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  getEnabledLoadedFrames,
  resolveStagePlaybackFrames,
} from '../lib/frameStore.ts';
import { classifyActionMotion } from '../lib/prompts.ts';
import { TestStageEngine } from '../lib/testStageEngine.ts';
import type {
  GameView,
  SourceInput,
  SpriteFrameItem,
  SpriteSet,
  StageBackdrop,
  StageRenderMode,
} from '../types.ts';

export interface TestStageHandle {
  previewFrame: (frame: string) => void;
  triggerAction: () => void;
  triggerJump: () => void;
  triggerHurt: () => void;
  triggerVictory: () => void;
}

interface TestStageProps {
  source: SourceInput;
  sprites: SpriteSet;
  frames: readonly SpriteFrameItem[];
  fps: number;
  pivotNormalize: boolean;
  view: GameView;
  backdrop: StageBackdrop;
  renderMode: StageRenderMode;
  normalInvertY: boolean;
  canGenerateNormals?: boolean;
  actionLabel: string;
  isBusy: boolean;
  phaseLabel: string;
  onChangeBackdrop: (backdrop: StageBackdrop) => void;
  onChangeRenderMode: (mode: StageRenderMode) => void;
  onGenerate: () => void;
  onPixelizeDirect: () => void;
  onActiveFrameChange?: (frame: string) => void;
  stageHandleRef?: { current: TestStageHandle | null };
}

const BACKDROP_OPTIONS: readonly { id: StageBackdrop; label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'checker', label: 'Checker' },
  { id: 'dark', label: 'Dark' },
];

const RENDER_MODE_OPTIONS: readonly { id: StageRenderMode; label: string }[] = [
  { id: 'sprite', label: 'Sprite' },
  { id: 'lit', label: '2.5D Lit' },
  { id: 'normals', label: 'Normals' },
  { id: 'alpha', label: 'Alpha' },
];

export function TestStage({
  source,
  sprites,
  frames,
  fps,
  pivotNormalize,
  view,
  backdrop,
  renderMode,
  normalInvertY,
  canGenerateNormals,
  actionLabel,
  isBusy,
  phaseLabel,
  onChangeBackdrop,
  onChangeRenderMode,
  onGenerate,
  onPixelizeDirect,
  onActiveFrameChange,
  stageHandleRef,
}: TestStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<TestStageEngine | null>(null);
  const frameCallbackRef = useRef<((frame: string) => void) | undefined>(
    onActiveFrameChange,
  );
  frameCallbackRef.current = onActiveFrameChange;

  const [autoWalk, setAutoWalk] = useState(false);
  const [sprintOn, setSprintOn] = useState(false);

  const enabledLoaded = useMemo(() => getEnabledLoadedFrames(frames), [frames]);
  const stageCapabilities = useMemo(
    () => resolveStagePlaybackFrames(frames),
    [frames],
  );
  const hasAnySprite = enabledLoaded.length > 0 || Boolean(sprites.idle?.url);
  const hasNormals =
    enabledLoaded.some((f) => Boolean(f.normal?.url)) ||
    Boolean(sprites.idle?.normalUrl) ||
    Boolean(canGenerateNormals);

  useImperativeHandle(
    stageHandleRef,
    () => ({
      previewFrame: (frame: string) => {
        engineRef.current?.previewFrame(frame);
      },
      triggerAction: () => {
        engineRef.current?.triggerAction();
      },
      triggerJump: () => {
        engineRef.current?.triggerJump();
      },
      triggerHurt: () => {
        engineRef.current?.triggerHurt();
      },
      triggerVictory: () => {
        engineRef.current?.triggerVictory();
      },
    }),
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new TestStageEngine(canvas, {
      onActiveFrameChange: (frame) => frameCallbackRef.current?.(frame),
      onAutoWalkChange: (walking) => setAutoWalk(walking),
      onSprintChange: (sprinting) => setSprintOn(sprinting),
    });
    engineRef.current = engine;
    engine.setSprites(sprites);
    engine.setFrames(frames);
    engine.setFps(fps);
    engine.setPivotNormalize(pivotNormalize);
    engine.setView(view);
    engine.setBackdrop(backdrop);
    engine.setRenderMode(renderMode);
    engine.setNormalInvertY(normalInvertY);
    engine.setActionLabel(actionLabel);
    engine.start();

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // Mount once for stable 60fps canvas loop; props sync via dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setSprites(sprites);
  }, [sprites]);

  useEffect(() => {
    engineRef.current?.setFrames(frames);
  }, [frames]);

  useEffect(() => {
    engineRef.current?.setFps(fps);
  }, [fps]);

  useEffect(() => {
    engineRef.current?.setPivotNormalize(pivotNormalize);
  }, [pivotNormalize]);

  useEffect(() => {
    engineRef.current?.setView(view);
  }, [view]);

  useEffect(() => {
    engineRef.current?.setBackdrop(backdrop);
  }, [backdrop]);

  useEffect(() => {
    engineRef.current?.setRenderMode(renderMode);
  }, [renderMode]);

  useEffect(() => {
    engineRef.current?.setNormalInvertY(normalInvertY);
  }, [normalInvertY]);

  useEffect(() => {
    engineRef.current?.setActionLabel(actionLabel);
  }, [actionLabel]);

  const handleToggleWalk = () => {
    const next = !autoWalk;
    setAutoWalk(next);
    engineRef.current?.setAutoWalk(next);
  };

  const handleToggleSprint = () => {
    const next = !sprintOn;
    setSprintOn(next);
    engineRef.current?.setSprintMode(next);
    if (next && !autoWalk) {
      setAutoWalk(true);
      engineRef.current?.setAutoWalk(true);
    }
  };

  const handleTriggerAction = () => {
    engineRef.current?.triggerAction();
  };

  const handleTriggerJump = () => {
    engineRef.current?.triggerJump();
  };

  const handleTriggerHurt = () => {
    engineRef.current?.triggerHurt();
  };

  const handleTriggerVictory = () => {
    engineRef.current?.triggerVictory();
  };

  const isDark = backdrop === 'dark';
  const actionMotion = useMemo(
    () => classifyActionMotion(actionLabel),
    [actionLabel],
  );

  return (
    <section
      className={`stage-shell ${isDark ? 'is-dark-stage' : ''}`}
      aria-label="Interactive sprite test stage"
    >
      <canvas
        ref={canvasRef}
        className="stage-canvas"
        aria-label="Interactive transparent sprite preview"
      />

      {/* Top-left render pass inspector (Sprite | 2.5D Lit | Normals | Alpha) */}
      {hasAnySprite && (
        <div className="stage-top-left">
          <div
            className={`segmented segmented-mini stage-backdrop-switch ${isDark ? 'is-dark' : ''}`}
            role="group"
            aria-label="Stage render pass"
          >
            {RENDER_MODE_OPTIONS.map((opt) => {
              const needsNormals = opt.id === 'lit' || opt.id === 'normals';
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={needsNormals && !hasNormals}
                  className={`seg-btn ${renderMode === opt.id ? 'is-active' : ''}`}
                  aria-pressed={renderMode === opt.id}
                  onClick={(e: { currentTarget: HTMLButtonElement }) => {
                    e.currentTarget.blur();
                    onChangeRenderMode(opt.id);
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          {renderMode === 'lit' && (
            <span className={`stage-mode-hint ${isDark ? 'is-dark' : ''}`}>
              Move cursor to relight
            </span>
          )}
          {renderMode === 'alpha' && (
            <span className={`stage-mode-hint ${isDark ? 'is-dark' : ''}`}>
              Magenta = alpha fringe
            </span>
          )}
        </div>
      )}

      {/* Unified Studio | Checker | Dark backdrop switcher for stage + sprite strip */}
      <div className="stage-top-right">
        <div
          className={`segmented segmented-mini stage-backdrop-switch ${isDark ? 'is-dark' : ''}`}
          role="group"
          aria-label="Studio backdrop"
        >
          {BACKDROP_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`seg-btn ${backdrop === opt.id ? 'is-active' : ''}`}
              aria-pressed={backdrop === opt.id}
              onClick={(e: { currentTarget: HTMLButtonElement }) => {
                e.currentTarget.blur();
                onChangeBackdrop(opt.id);
              }}
            >
              <span
                className={`backdrop-swatch backdrop-${opt.id}`}
                aria-hidden="true"
              />
              <span className="backdrop-label">{opt.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Serene pre-generation overlay when source is uploaded/sketched but sprites not yet generated */}
      {!hasAnySprite && (
        <div className="stage-ready-overlay">
          <div className="stage-ready-card">
            <img
              src={source.previewUrl}
              alt={source.name}
              width={132}
              height={132}
              crossOrigin="anonymous"
              className="stage-ready-thumb"
            />
            {isBusy ? (
              <div className="stage-ready-status">
                <span className="spinner spinner-ink" aria-hidden="true" />
                <span>{phaseLabel || 'Generating idle frame...'}</span>
              </div>
            ) : (
              <div className="stage-ready-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={(e: { currentTarget: HTMLButtonElement }) => {
                    e.currentTarget.blur();
                    onGenerate();
                  }}
                >
                  Generate 4-frame sheet
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={(e: { currentTarget: HTMLButtonElement }) => {
                    e.currentTarget.blur();
                    onPixelizeDirect();
                  }}
                >
                  Pixelize directly (CPU $0)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Minimal tactile bottom-center stage bar: Walk toggle + dynamic Action button */}
      {hasAnySprite && (
        <div className="stage-controls" role="group" aria-label="Test controls">
          <button
            type="button"
            className={`stage-ctrl-btn ${autoWalk ? 'is-active' : ''}`}
            aria-pressed={autoWalk}
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              handleToggleWalk();
            }}
          >
            {autoWalk ? (
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <rect x="3.5" y="3" width="3.2" height="10" rx="0.8" fill="currentColor" />
                <rect x="9.3" y="3" width="3.2" height="10" rx="0.8" fill="currentColor" />
              </svg>
            ) : (
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M4.5 3.2L12.5 8L4.5 12.8V3.2Z"
                  fill="currentColor"
                />
              </svg>
            )}
            <span>Walk</span>
          </button>

          {stageCapabilities.hasRunFrames && (
            <button
              type="button"
              className={`stage-ctrl-btn ${sprintOn ? 'is-active' : ''}`}
              aria-pressed={sprintOn}
              title="Sprint / Run cycle (or hold Shift while moving)"
              onClick={(e: { currentTarget: HTMLButtonElement }) => {
                e.currentTarget.blur();
                handleToggleSprint();
              }}
            >
              <span>Run</span>
            </button>
          )}

          {stageCapabilities.hasJumpArc && (
            <button
              type="button"
              className="stage-ctrl-btn"
              title="3-phase Jump → Fall → Land arc (Space)"
              onClick={(e: { currentTarget: HTMLButtonElement }) => {
                e.currentTarget.blur();
                handleTriggerJump();
              }}
            >
              <span>Jump Arc</span>
            </button>
          )}

          <button
            type="button"
            className="stage-ctrl-btn stage-ctrl-action"
            title={stageCapabilities.hasJumpArc ? 'Trigger Action (E)' : 'Trigger Action (Space)'}
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              handleTriggerAction();
            }}
          >
            {actionMotion === 'jump' ? (
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M8 12.5V3.5M8 3.5L4.5 7M8 3.5L11.5 7"
                  stroke="currentColor"
                  strokeWidth="1.65"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : actionMotion === 'spin' ? (
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M12.8 8A4.8 4.8 0 1 1 11.4 4.6"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <path
                  d="M11.6 2.2V4.8H9"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M8 2.2L9.4 6.6L13.8 8L9.4 9.4L8 13.8L6.6 9.4L2.2 8L6.6 6.6L8 2.2Z"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinejoin="round"
                />
              </svg>
            )}
            <span>{actionLabel}</span>
          </button>

          {stageCapabilities.hasHurtFrame && (
            <button
              type="button"
              className="stage-ctrl-btn"
              title="Trigger Hurt pose (H)"
              onClick={(e: { currentTarget: HTMLButtonElement }) => {
                e.currentTarget.blur();
                handleTriggerHurt();
              }}
            >
              <span>Hurt</span>
            </button>
          )}

          {stageCapabilities.hasVictoryFrame && (
            <button
              type="button"
              className="stage-ctrl-btn"
              title="Trigger Victory pose (V)"
              onClick={(e: { currentTarget: HTMLButtonElement }) => {
                e.currentTarget.blur();
                handleTriggerVictory();
              }}
            >
              <span>Victory</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
