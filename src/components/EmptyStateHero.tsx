import { useEffect, useRef, useState } from 'react';
import { DEFAULT_EXAMPLE, PRELOADED_EXAMPLES } from '../data/examples.ts';
import {
  FRAME_ORDER,
  VIEW_LABELS,
  type ExamplePack,
  type SpriteFrameKey,
} from '../types.ts';
import { MediaUploadDisclaimer } from './MediaUploadDisclaimer.tsx';

interface EmptyStateHeroProps {
  onSelectFile: (file: File) => void;
  onOpenSketch: () => void;
  onOpenInputEditor: () => void;
  onSelectExample: (example: ExamplePack) => void;
  errorMessage?: string | null;
}

interface ChoreographyPose {
  frame: SpriteFrameKey;
  /** Normalized horizontal position in [-1, 1]. */
  xNorm: number;
  /** Normalized parabolic hop height in [0, 1]. */
  hop: number;
  /** Small grounded walk-cycle vertical bob in pixels. */
  stepBobPx: number;
  /** Facing direction: 1 = right (native orientation), -1 = left. */
  facing: 1 | -1;
  scaleX: number;
  scaleY: number;
  tiltDeg: number;
}

const WALK_SEQUENCE: readonly SpriteFrameKey[] = [
  'walk1',
  'idle',
  'walk2',
  'idle',
] as const;

const HALF_CYCLE_S = 3.2;
const FULL_CYCLE_S = HALF_CYCLE_S * 2;
const EDGE_NORM = 0.8;

function computeHeroChoreography(elapsedSec: number): ChoreographyPose {
  const t = ((elapsedSec % FULL_CYCLE_S) + FULL_CYCLE_S) % FULL_CYCLE_S;
  const goingRight = t < HALF_CYCLE_S;
  const local = goingRight ? t : t - HALF_CYCLE_S;
  const dir: 1 | -1 = goingRight ? 1 : -1;

  let p = -EDGE_NORM;
  let frame: SpriteFrameKey = 'idle';
  let hop = 0;
  let stepBobPx = 0;
  let facing: 1 | -1 = dir;
  let scaleX = 1;
  let scaleY = 1;
  let tiltDeg = 0;

  if (local < 0.25) {
    // Brief calm idle breathing bob
    const breath = Math.sin((local / 0.25) * Math.PI);
    scaleY = 1 + 0.018 * breath;
    scaleX = 1 - 0.014 * breath;
  } else if (local < 1.3) {
    // Unhurried trot toward mid-runway
    const elapsed = local - 0.25;
    const u = elapsed / 1.05;
    p = -EDGE_NORM + (EDGE_NORM + 0.02) * u;
    const stepDuration = 0.145;
    const stepIndex = Math.floor(elapsed / stepDuration) % WALK_SEQUENCE.length;
    frame = WALK_SEQUENCE[stepIndex];
    stepBobPx = 2.2 * Math.abs(Math.sin((elapsed / stepDuration) * Math.PI));
    tiltDeg = frame === 'walk1' ? 1.8 : frame === 'walk2' ? -1.2 : 0.4;
  } else if (local < 1.42) {
    // Subtle takeoff anticipation crouch
    const u = (local - 1.3) / 0.12;
    const crouch = Math.sin(u * Math.PI * 0.78);
    p = 0.02 + 0.04 * u;
    scaleX = 1 + 0.075 * crouch;
    scaleY = 1 - 0.085 * crouch;
    tiltDeg = 2.2 * crouch;
  } else if (local < 2.14) {
    // Crisp parabolic hop (apex at local = 1.78s)
    const u = (local - 1.42) / 0.72;
    p = 0.06 + 0.6 * u;
    hop = 4 * u * (1 - u);
    frame = 'jump';
    if (u < 0.22) {
      const s = 1 - u / 0.22;
      scaleX = 1 - 0.065 * s;
      scaleY = 1 + 0.075 * s;
    } else if (u > 0.8) {
      const s = (u - 0.8) / 0.2;
      scaleX = 1 - 0.045 * s;
      scaleY = 1 + 0.055 * s;
    } else {
      scaleX = 1 + 0.014 * hop;
      scaleY = 1 - 0.01 * hop;
    }
    tiltDeg = -4 * (1 - 2 * u);
  } else if (local < 2.32) {
    // Cushion landing squash-and-stretch
    const u = (local - 2.14) / 0.18;
    const squash = Math.sin(u * Math.PI) * (1 - 0.25 * u);
    p = 0.66 + 0.04 * u;
    scaleX = 1 + 0.095 * squash;
    scaleY = 1 - 0.105 * squash;
    tiltDeg = 1.4 * squash;
  } else if (local < 2.62) {
    // Short finishing step to runway turn mark
    const u = (local - 2.32) / 0.3;
    p = 0.7 + (EDGE_NORM - 0.7) * u;
    if (u < 0.55) {
      frame = 'walk1';
      stepBobPx = 1.8 * Math.sin((u / 0.55) * Math.PI);
      tiltDeg = 1.4;
    }
  } else {
    // Brief pause, then crisp turn to face the return trip
    p = EDGE_NORM;
    if (local < 3.04) {
      const breath = Math.sin(((local - 2.62) / 0.42) * Math.PI);
      scaleY = 1 + 0.016 * breath;
      scaleX = 1 - 0.012 * breath;
    } else {
      facing = (dir * -1) as 1 | -1;
      const u = (local - 3.04) / (HALF_CYCLE_S - 3.04);
      const settle = Math.sin(u * Math.PI);
      scaleX = 1 - 0.04 * settle;
      scaleY = 1 + 0.025 * settle;
    }
  }

  return {
    frame,
    xNorm: dir * p,
    hop,
    stepBobPx,
    facing,
    scaleX,
    scaleY,
    tiltDeg,
  };
}

function EmptySpritePreview() {
  const runwayRef = useRef<HTMLDivElement | null>(null);
  const spriteRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const activeFrameRef = useRef<SpriteFrameKey>('idle');
  const [activeFrame, setActiveFrame] = useState<SpriteFrameKey>('idle');

  const paths = DEFAULT_EXAMPLE.paths;

  useEffect(() => {
    const runway = runwayRef.current;
    const sprite = spriteRef.current;
    const shadow = shadowRef.current;
    if (!runway || !sprite || !shadow) return;

    let metrics = {
      width: runway.clientWidth || 274,
      height: runway.clientHeight || 112,
      spriteSize: sprite.clientWidth || 74,
    };

    const measure = () => {
      metrics = {
        width: runway.clientWidth || 274,
        height: runway.clientHeight || 112,
        spriteSize: sprite.clientWidth || 74,
      };
    };

    const applyPose = (pose: ChoreographyPose) => {
      const sidePad = metrics.width < 220 ? 10 : 14;
      const maxOffset = Math.max(0, (metrics.width - metrics.spriteSize) / 2 - sidePad);
      const xPx = pose.xNorm * maxOffset;
      const maxHopPx = Math.round(metrics.height * 0.21);
      const yPx = -(pose.hop * maxHopPx + pose.stepBobPx);

      sprite.style.transform = `translate3d(${xPx.toFixed(2)}px, ${yPx.toFixed(2)}px, 0) scaleX(${pose.facing}) rotate(${pose.tiltDeg.toFixed(2)}deg) scale(${pose.scaleX.toFixed(4)}, ${pose.scaleY.toFixed(4)})`;

      const shadowScaleX = (1 - 0.36 * pose.hop) * (1 + (pose.scaleX - 1) * 0.45);
      const shadowScaleY = 1 - 0.24 * pose.hop;
      const shadowOpacity = 1 - 0.52 * pose.hop;
      shadow.style.transform = `translate3d(${xPx.toFixed(2)}px, 0, 0) scale(${shadowScaleX.toFixed(4)}, ${shadowScaleY.toFixed(4)})`;
      shadow.style.opacity = shadowOpacity.toFixed(3);

      if (pose.frame !== activeFrameRef.current) {
        activeFrameRef.current = pose.frame;
        setActiveFrame(pose.frame);
      }
    };

    const staticPose: ChoreographyPose = {
      frame: 'idle',
      xNorm: 0,
      hop: 0,
      stepBobPx: 0,
      facing: 1,
      scaleX: 1,
      scaleY: 1,
      tiltDeg: 0,
    };

    const motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let rafId = 0;
    let lastTime = 0;
    let elapsedSec = 0;

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = (now: number) => {
      if (lastTime > 0) {
        const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
        elapsedSec = (elapsedSec + dt) % FULL_CYCLE_S;
      }
      lastTime = now;
      applyPose(computeHeroChoreography(elapsedSec));
      rafId = requestAnimationFrame(tick);
    };

    const startOrSettle = () => {
      stopLoop();
      measure();
      if (motionQuery?.matches) {
        applyPose(staticPose);
        return;
      }
      lastTime = 0;
      applyPose(computeHeroChoreography(elapsedSec));
      rafId = requestAnimationFrame(tick);
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        measure();
        applyPose(
          motionQuery?.matches ? staticPose : computeHeroChoreography(elapsedSec),
        );
      });
      resizeObserver.observe(runway);
    }

    const onMotionChange = () => startOrSettle();
    motionQuery?.addEventListener?.('change', onMotionChange);

    startOrSettle();

    return () => {
      stopLoop();
      resizeObserver?.disconnect();
      motionQuery?.removeEventListener?.('change', onMotionChange);
    };
  }, []);

  return (
    <div
      className="empty-preview"
      aria-hidden="true"
      data-active-frame={activeFrame}
    >
      <div className="empty-preview-source">
        <img
          src={paths.source}
          alt=""
          width={88}
          height={88}
          loading="eager"
          decoding="async"
          crossOrigin="anonymous"
          draggable={false}
          className="empty-preview-source-img"
        />
      </div>

      <svg
        className="empty-preview-arrow"
        viewBox="0 0 26 14"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M1 7H24M19 2L24 7L19 12"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      <div ref={runwayRef} className="empty-preview-runway">
        <div ref={shadowRef} className="empty-preview-shadow" />
        <div ref={spriteRef} className="empty-preview-sprite">
          {FRAME_ORDER.map((key) => (
            <img
              key={key}
              src={paths[key]}
              alt=""
              width={74}
              height={74}
              loading="eager"
              decoding="async"
              crossOrigin="anonymous"
              draggable={false}
              className={`empty-preview-sprite-img ${activeFrame === key ? 'is-active' : ''}`}
            />
          ))}
        </div>
      </div>

      <div className="empty-preview-cels">
        {FRAME_ORDER.map((key) => (
          <div
            key={key}
            className="empty-preview-cel"
            data-frame={key}
            data-active={activeFrame === key ? 'true' : 'false'}
          >
            <img
              src={paths[key]}
              alt=""
              width={32}
              height={32}
              loading="eager"
              decoding="async"
              crossOrigin="anonymous"
              draggable={false}
              className="empty-preview-cel-img"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyStateHero({
  onSelectFile,
  onOpenSketch,
  onOpenInputEditor,
  onSelectExample,
  errorMessage,
}: EmptyStateHeroProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = Array.from(files).find((f) => f.type.startsWith('image/'));
    if (file) {
      onSelectFile(file);
    }
  };

  return (
    <main className="empty-shell">
      <div className="empty-hero">
        <h1 className="empty-headline">
          Turn any photo or doodle into an animated sprite
        </h1>
        <p className="empty-subhead">
          Upload a character, pick a view and action, and generate transparent sprite sheets with{' '}
          <span className="nowrap">Nano Banana 3</span>.
        </p>

        <div
          className={`empty-dropcard ${dragging ? 'is-dragging' : ''}`}
          onDragOver={(e: { preventDefault: () => void }) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e: {
            currentTarget: HTMLDivElement;
            relatedTarget: EventTarget | null;
          }) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragging(false);
            }
          }}
          onDrop={(e: {
            preventDefault: () => void;
            dataTransfer: DataTransfer;
          }) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            aria-label="Upload source image"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(e: { target: HTMLInputElement }) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div
            className="empty-dropzone-inner"
            role="button"
            tabIndex={0}
            aria-label="Upload a character photo or doodle"
            onClick={(e: { target: EventTarget; currentTarget: HTMLDivElement }) => {
              if ((e.target as HTMLElement).closest('button')) return;
              e.currentTarget.blur();
              inputRef.current?.click();
            }}
            onKeyDown={(e: {
              key: string;
              target: EventTarget;
              preventDefault: () => void;
            }) => {
              if ((e.target as HTMLElement).closest('button')) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
          >
            <EmptySpritePreview />

            <div className="empty-actions">
              <button
                type="button"
                className="btn btn-primary btn-hero"
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  inputRef.current?.click();
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M8 10.5V3M8 3L5 6M8 3L11 6"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M2.75 10.75V12.25C2.75 12.8 3.2 13.25 3.75 13.25H12.25C12.8 13.25 13.25 12.8 13.25 12.25V10.75"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
                <span>Upload photo or doodle</span>
              </button>

              <button
                type="button"
                className="btn btn-secondary btn-hero"
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  onOpenInputEditor();
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M11.3 2.4L13.6 4.7L5.6 12.7L2.5 13.5L3.3 10.4L11.3 2.4Z"
                    stroke="currentColor"
                    strokeWidth="1.45"
                    strokeLinejoin="round"
                  />
                </svg>
                <span>Doodle / Input Editor</span>
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-hero"
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  onOpenSketch();
                }}
              >
                <span>Quick Sketch</span>
              </button>
            </div>
          </div>
        </div>

        {errorMessage && (
          <div className="inline-notice notice-error empty-error" role="alert">
            <p>{errorMessage}</p>
          </div>
        )}

        <div className="empty-foot">
          <section className="starter-packs" aria-labelledby="starter-title">
            <h2 id="starter-title" className="starter-title">
              Or start with a ready-made character
            </h2>
            <div className="starter-grid">
              {PRELOADED_EXAMPLES.map((example) => (
                <button
                  key={example.id}
                  type="button"
                  className="starter-card"
                  onClick={() => onSelectExample(example)}
                >
                  <img
                    src={example.paths.idle}
                    alt=""
                    width={72}
                    height={72}
                    decoding="async"
                    crossOrigin="anonymous"
                    className="starter-thumb"
                  />
                  <span className="starter-name">{example.name}</span>
                  <span className="starter-view">
                    {VIEW_LABELS[example.view]}
                  </span>
                </button>
              ))}
            </div>
          </section>
          <MediaUploadDisclaimer variant="hero" />
        </div>
      </div>
    </main>
  );
}
