import type {
  ActionMotionKind,
  GameView,
  SpriteFrameItem,
  SpriteFrameKey,
  SpriteSet,
  StageBackdrop,
  StageRenderMode,
} from '../types.ts';
import {
  clampFps,
  DEFAULT_FPS,
  getActiveFrameLayer,
  isLegacyFrameKey,
  resolveStagePlaybackFrames,
} from './frameStore.ts';
import { renderRelitFrameToCanvas } from './normalMap.ts';
import { classifyActionMotion } from './prompts.ts';

const FIXED_DT = 1 / 60;
const FOOT_PIVOT_GROUNDED = 240 / 256;
const FOOT_PIVOT_JUMP = 232 / 256;

const WALK_SEQUENCE: readonly SpriteFrameKey[] = [
  'walk1',
  'idle',
  'walk2',
  'idle',
];

export type StageOneShotKind = 'action' | 'jump-arc' | 'hurt' | 'victory';

export interface TestStageCallbacks {
  onActiveFrameChange?: (frame: string) => void;
  onAutoWalkChange?: (walking: boolean) => void;
  onSprintChange?: (sprinting: boolean) => void;
}

interface FloorMetrics {
  cx: number;
  cy: number;
  groundY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  isoHalfW: number;
  isoHalfH: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function createCheckerPatternCanvas(): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = 32;
  tile.height = 32;
  const ctx = tile.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return tile;
  ctx.fillStyle = '#F8F6F1';
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = '#E6E2D8';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillRect(16, 16, 16, 16);
  return tile;
}

export class TestStageEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: TestStageCallbacks;
  private checkerPattern: CanvasPattern | null = null;

  private sprites: SpriteSet = {};
  private resolvedPlayback: ReturnType<typeof resolveStagePlaybackFrames> =
    resolveStagePlaybackFrames([]);
  private fps = DEFAULT_FPS;
  private pivotNormalize = true;
  private view: GameView = 'platformer';
  private backdrop: StageBackdrop = 'studio';
  private renderMode: StageRenderMode = 'sprite';
  private normalInvertY = false;
  private actionMotion: ActionMotionKind = 'jump';
  private lightScreenX = 0.35;
  private lightScreenY = 0.28;
  private relitCanvas: HTMLCanvasElement | null = null;
  private lastRelitAlbedo: HTMLImageElement | null = null;
  private lastRelitNormal: HTMLImageElement | null = null;
  private lastRelitLxQ = Number.NaN;
  private lastRelitLyQ = Number.NaN;
  private lastRelitInvertY = false;
  private studioBackdropGrad: CanvasGradient | null = null;
  private darkBackdropGrad: CanvasGradient | null = null;

  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastTime = 0;
  private accumulator = 0;
  private time = 0;

  private cssW = 760;
  private cssH = 440;
  private dpr = 1;

  // Normalized floor position:
  // platformer: nx in [-1, 1], ny = 0
  // isometric:  (nx, ny) in diamond u,v in [-0.84, 0.84]
  // top-down:   (nx, ny) in [-1, 1] x [-1, 1]
  private nx = 0;
  private ny = 0;
  private vx = 0;
  private vy = 0;
  private facing: 1 | -1 = 1;
  private walkPhase = 0;
  private idlePhase = 0;

  // One-shot animation state (action, 3-phase jump->fall->land, hurt, victory)
  private actionActive = false;
  private oneShotKind: StageOneShotKind = 'action';
  private actionElapsed = 0;
  private actionDuration = 0.54;
  private hopZ = 0;
  private spinAngle = 0;

  // Tactile spring scale
  private scaleY = 1;
  private scaleYVel = 0;

  // Auto-walk patrol, sprint toggle & preview pose hold
  private autoWalk = false;
  private sprintToggle = false;
  private autoWalkPhase = 0;
  private autoWalkDir: 1 | -1 = 1;
  private previewHold: { frame: string; timer: number } | null = null;
  private activeFrame: string = 'idle';

  // Pointer & keyboard input
  private keysHeld = new Set<string>();
  private pointerDown = false;
  private pointerTarget: {
    nx: number;
    ny: number;
    active: boolean;
    ringX: number;
    ringY: number;
    ringLife: number;
  } = {
    nx: 0,
    ny: 0,
    active: false,
    ringX: 0,
    ringY: 0,
    ringLife: 0,
  };

  constructor(canvas: HTMLCanvasElement, callbacks: TestStageCallbacks = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context.');
    }
    this.ctx = ctx;
    this.callbacks = callbacks;
    this.checkerPattern = ctx.createPattern(
      createCheckerPatternCanvas(),
      'repeat',
    );
  }

  start(): void {
    this.syncSize();
    this.attachEvents();
    this.lastTime = performance.now();
    this.notifyActiveFrame('idle', true);
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.accumulator += dt;
      while (this.accumulator >= FIXED_DT) {
        this.step(FIXED_DT);
        this.accumulator -= FIXED_DT;
      }
      this.render();
      this.rafId = window.requestAnimationFrame(loop);
    };
    this.rafId = window.requestAnimationFrame(loop);
  }

  destroy(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.detachEvents();
  }

  setSprites(sprites: SpriteSet): void {
    const hadIdle = Boolean(this.sprites.idle?.image);
    this.sprites = sprites;
    if (!hadIdle && sprites.idle?.image) {
      this.scaleY = 0.92;
      this.scaleYVel = 2.6;
    }
  }

  setFrames(frames: readonly SpriteFrameItem[]): void {
    const hadAny = this.resolvedPlayback.enabled.length > 0;
    this.resolvedPlayback = resolveStagePlaybackFrames(frames);
    const nowAny = this.resolvedPlayback.enabled.length > 0;
    if (!hadAny && nowAny) {
      this.scaleY = 0.92;
      this.scaleYVel = 2.6;
    }
    this.invalidateRelitCache();
  }

  private invalidateRelitCache(): void {
    this.lastRelitAlbedo = null;
    this.lastRelitNormal = null;
    this.lastRelitLxQ = Number.NaN;
    this.lastRelitLyQ = Number.NaN;
  }

  setFps(fps: number): void {
    this.fps = clampFps(fps);
  }

  setPivotNormalize(enabled: boolean): void {
    this.pivotNormalize = enabled;
  }

  setView(view: GameView): void {
    if (this.view === view) return;
    this.view = view;
    this.nx = 0;
    this.ny = 0;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.autoWalkPhase = 0;
    this.autoWalkDir = 1;
    this.pointerTarget.active = false;
    this.previewHold = null;
  }

  setBackdrop(backdrop: StageBackdrop): void {
    this.backdrop = backdrop;
  }

  setRenderMode(mode: StageRenderMode): void {
    this.renderMode = mode;
    this.invalidateRelitCache();
  }

  setNormalInvertY(invert: boolean): void {
    if (this.normalInvertY !== invert) {
      this.normalInvertY = invert;
      this.invalidateRelitCache();
    }
  }

  setActionLabel(actionLabel: string): void {
    this.actionMotion = classifyActionMotion(actionLabel);
  }

  setAutoWalk(enabled: boolean): void {
    if (this.autoWalk === enabled) return;
    this.autoWalk = enabled;
    if (enabled) {
      this.previewHold = null;
      this.pointerTarget.active = false;
      this.autoWalkPhase = Math.atan2(this.ny, this.nx || 0.001);
      this.autoWalkDir = this.facing;
    }
    this.callbacks.onAutoWalkChange?.(enabled);
  }

  setSprintMode(enabled: boolean): void {
    if (this.sprintToggle === enabled) return;
    this.sprintToggle = enabled;
    this.callbacks.onSprintChange?.(enabled);
  }

  private isSprinting(hasRunFrames: boolean): boolean {
    if (!hasRunFrames) return false;
    return (
      this.sprintToggle ||
      this.keysHeld.has('ShiftLeft') ||
      this.keysHeld.has('ShiftRight')
    );
  }

  triggerJump(): void {
    const resolved = this.resolvedPlayback;
    if (!resolved.hasJumpArc) {
      this.triggerAction();
      return;
    }
    this.previewHold = null;
    this.actionActive = true;
    this.oneShotKind = 'jump-arc';
    this.actionElapsed = 0;
    this.actionDuration = 0.72;
    this.scaleY = 0.86;
    this.scaleYVel = 5.0;
  }

  triggerHurt(): void {
    const resolved = this.resolvedPlayback;
    if (!resolved.hasHurtFrame) return;
    this.previewHold = null;
    this.actionActive = true;
    this.oneShotKind = 'hurt';
    this.actionElapsed = 0;
    this.actionDuration = 0.46;
    this.scaleY = 0.9;
    this.scaleYVel = 2.8;
  }

  triggerVictory(): void {
    const resolved = this.resolvedPlayback;
    if (!resolved.hasVictoryFrame) return;
    this.previewHold = null;
    this.actionActive = true;
    this.oneShotKind = 'victory';
    this.actionElapsed = 0;
    this.actionDuration = 0.76;
    this.scaleY = 1.1;
    this.scaleYVel = 2.2;
  }

  triggerAction(): void {
    this.previewHold = null;
    this.actionActive = true;
    this.oneShotKind = 'action';
    this.actionElapsed = 0;

    if (this.actionMotion === 'jump') {
      this.actionDuration = 0.54;
      this.scaleY = 0.88;
      this.scaleYVel = 4.6;
    } else if (this.actionMotion === 'spin') {
      this.actionDuration = 0.58;
      this.scaleY = 1.06;
      this.scaleYVel = 1.4;
    } else {
      this.actionDuration = 0.68;
      this.scaleY = 1.09;
      this.scaleYVel = 1.6;
    }
  }

  previewFrame(frame: string): void {
    const resolved = this.resolvedPlayback;
    if (frame === 'jump' && !resolved.hasJumpArc) {
      this.triggerAction();
      return;
    }
    if (frame === 'jump' && resolved.hasJumpArc) {
      this.triggerJump();
      return;
    }
    if (frame === 'hurt' && resolved.hasHurtFrame) {
      this.triggerHurt();
      return;
    }
    if (frame === 'victory' && resolved.hasVictoryFrame) {
      this.triggerVictory();
      return;
    }
    if (frame === 'action') {
      this.triggerAction();
      return;
    }
    this.setAutoWalk(false);
    this.pointerTarget.active = false;
    this.vx = 0;
    this.vy = 0;
    this.actionActive = false;
    this.hopZ = 0;
    this.spinAngle = 0;

    if (frame === 'idle' || frame === 'idle1') {
      this.previewHold = null;
      this.scaleY = 0.96;
      this.scaleYVel = 1.8;
      this.notifyActiveFrame(frame, true);
      return;
    }

    this.previewHold = { frame, timer: 1.8 };
    this.scaleY = 1.05;
    this.scaleYVel = 0.8;
    this.notifyActiveFrame(frame, true);
  }

  private getFloorMetrics(): FloorMetrics {
    const w = this.cssW;
    const h = this.cssH;
    const cx = w * 0.5;
    const groundY = Math.round(h * (h < 350 ? 0.73 : 0.75));
    const padX = Math.min(92, Math.max(48, w * 0.11));

    const isoHalfH = Math.min(h * 0.21, w * 0.175, 102);
    const isoHalfW = isoHalfH * 2;
    const cy = Math.round(h * 0.58);

    const minY = Math.round(h * 0.42);
    const maxY = Math.round(h * 0.77);

    return {
      cx,
      cy,
      groundY,
      minX: padX,
      maxX: Math.max(padX + 20, w - padX),
      minY,
      maxY: Math.max(minY + 20, maxY),
      isoHalfW,
      isoHalfH,
    };
  }

  private floorToScreen(
    nx: number,
    ny: number,
    m: FloorMetrics,
  ): { x: number; y: number } {
    if (this.view === 'platformer') {
      const halfSpan = (m.maxX - m.minX) * 0.5;
      return {
        x: m.cx + nx * halfSpan,
        y: m.groundY,
      };
    }
    if (this.view === 'isometric') {
      return {
        x: m.cx + (nx - ny) * (m.isoHalfW * 0.5),
        y: m.cy + (nx + ny) * (m.isoHalfH * 0.5),
      };
    }
    const halfW = (m.maxX - m.minX) * 0.5;
    const halfH = (m.maxY - m.minY) * 0.5;
    return {
      x: m.cx + nx * halfW,
      y: (m.minY + m.maxY) * 0.5 + ny * halfH,
    };
  }

  private screenToFloor(
    sx: number,
    sy: number,
    m: FloorMetrics,
  ): { nx: number; ny: number } {
    if (this.view === 'platformer') {
      const halfSpan = Math.max(1, (m.maxX - m.minX) * 0.5);
      return {
        nx: clamp((sx - m.cx) / halfSpan, -1, 1),
        ny: 0,
      };
    }
    if (this.view === 'isometric') {
      const dx = (sx - m.cx) / Math.max(1, m.isoHalfW * 0.5);
      const dy = (sy - m.cy) / Math.max(1, m.isoHalfH * 0.5);
      const u = clamp((dx + dy) * 0.5, -0.84, 0.84);
      const v = clamp((dy - dx) * 0.5, -0.84, 0.84);
      return { nx: u, ny: v };
    }
    const halfW = Math.max(1, (m.maxX - m.minX) * 0.5);
    const halfH = Math.max(1, (m.maxY - m.minY) * 0.5);
    const midY = (m.minY + m.maxY) * 0.5;
    return {
      nx: clamp((sx - m.cx) / halfW, -1, 1),
      ny: clamp((sy - midY) / halfH, -1, 1),
    };
  }

  private syncSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(200, Math.round(rect.width));
    const h = Math.max(200, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (w !== this.cssW || h !== this.cssH || dpr !== this.dpr) {
      this.cssW = w;
      this.cssH = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.studioBackdropGrad = null;
      this.darkBackdropGrad = null;
    }
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.defaultPrevented || isEditableElement(e.target)) return;
    // Preserve native keyboard activation and composite control navigation.
    if (
      e.target instanceof Element &&
      e.target.closest('button, a[href], summary, [role="button"], [role="tab"], [role="radio"], [role="slider"], [role="switch"]')
    ) return;
    if (document.querySelector('.modal-scrim, .drawer-root.is-open')) return;

    const code = e.code;
    const isMove =
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'KeyA' ||
      code === 'KeyD' ||
      code === 'KeyW' ||
      code === 'KeyS';

    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.keysHeld.add(code);
      return;
    }

    if (isMove) {
      e.preventDefault();
      this.keysHeld.add(code);
      this.previewHold = null;
      this.pointerTarget.active = false;
      if (this.autoWalk) this.setAutoWalk(false);
      return;
    }

    if (code === 'Space') {
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement || active instanceof HTMLAnchorElement) {
        return;
      }
      e.preventDefault();
      if (!e.repeat) {
        const resolved = this.resolvedPlayback;
        if (resolved.hasJumpArc) {
          this.triggerJump();
        } else {
          this.triggerAction();
        }
      }
      return;
    }

    if (!e.repeat && code === 'KeyE') {
      e.preventDefault();
      this.triggerAction();
      return;
    }
    if (!e.repeat && code === 'KeyH') {
      const resolved = this.resolvedPlayback;
      if (resolved.hasHurtFrame) {
        e.preventDefault();
        this.triggerHurt();
      }
      return;
    }
    if (!e.repeat && code === 'KeyV') {
      const resolved = this.resolvedPlayback;
      if (resolved.hasVictoryFrame) {
        e.preventDefault();
        this.triggerVictory();
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysHeld.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keysHeld.clear();
    this.pointerDown = false;
  };

  private setPointerWalkTarget(clientX: number, clientY: number, pulseRing: boolean): void {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const m = this.getFloorMetrics();
    const floorPt = this.screenToFloor(sx, sy, m);
    const snappedScreen = this.floorToScreen(floorPt.nx, floorPt.ny, m);

    this.previewHold = null;
    if (this.autoWalk) this.setAutoWalk(false);
    this.pointerTarget.nx = floorPt.nx;
    this.pointerTarget.ny = floorPt.ny;
    this.pointerTarget.active = true;
    if (pulseRing) {
      this.pointerTarget.ringX = snappedScreen.x;
      this.pointerTarget.ringY = snappedScreen.y;
      this.pointerTarget.ringLife = 1;
    }
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.pointerDown = true;
    this.canvas.setPointerCapture(e.pointerId);
    this.setPointerWalkTarget(e.clientX, e.clientY, true);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.lightScreenX = clamp((e.clientX - rect.left) / rect.width, 0.05, 0.95);
      this.lightScreenY = clamp((e.clientY - rect.top) / rect.height, 0.05, 0.95);
    }
    if (!this.pointerDown) return;
    this.setPointerWalkTarget(e.clientX, e.clientY, false);
  };

  private handlePointerUp = (): void => {
    this.pointerDown = false;
  };

  private attachEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncSize());
      this.resizeObserver.observe(this.canvas);
    }
  }

  private detachEvents(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerUp);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private step(dt: number): void {
    this.time += dt;

    if (this.pointerTarget.ringLife > 0) {
      this.pointerTarget.ringLife = Math.max(
        0,
        this.pointerTarget.ringLife - dt * 2.8,
      );
    }

    // Spring-damper for subtle tactile squash/stretch
    const springK = 190;
    const damping = 16;
    const accel = (1 - this.scaleY) * springK - this.scaleYVel * damping;
    this.scaleYVel += accel * dt;
    this.scaleY = clamp(this.scaleY + this.scaleYVel * dt, 0.82, 1.18);

    // Step active one-shot (3-phase jump arc, hurt recoil, victory hop, or action)
    if (this.actionActive) {
      this.actionElapsed += dt;
      const t = clamp(this.actionElapsed / this.actionDuration, 0, 1);

      if (this.oneShotKind === 'jump-arc') {
        const maxJump = Math.min(92, Math.max(58, this.cssH * 0.2));
        const airEnd = 0.82;
        if (t < airEnd) {
          const u = t / airEnd;
          this.hopZ = 4 * u * (1 - u) * maxJump;
        } else {
          // Grounded landing squash window showing `land` frame
          if (this.hopZ > 0) {
            this.scaleY = 0.87;
            this.scaleYVel = 2.6;
          }
          this.hopZ = 0;
        }
        this.spinAngle = 0;
        if (t >= 1) {
          this.actionActive = false;
          this.hopZ = 0;
        }
      } else if (this.oneShotKind === 'hurt') {
        this.spinAngle = 0;
        this.hopZ = Math.sin(t * Math.PI) * 14;
        if (t >= 1) {
          this.actionActive = false;
          this.hopZ = 0;
        }
      } else if (this.oneShotKind === 'victory') {
        this.spinAngle = 0;
        this.hopZ = Math.abs(Math.sin(t * Math.PI * 2)) * 22 * (1 - t * 0.35);
        if (t >= 1) {
          this.actionActive = false;
          this.hopZ = 0;
        }
      } else if (this.actionMotion === 'jump') {
        const maxJump = Math.min(84, Math.max(52, this.cssH * 0.18));
        this.hopZ = 4 * t * (1 - t) * maxJump;
        this.spinAngle = 0;
        if (t >= 1) {
          this.actionActive = false;
          this.hopZ = 0;
          this.scaleY = 0.9;
          this.scaleYVel = 2.4;
        }
      } else if (this.actionMotion === 'spin') {
        const eased = 0.5 - 0.5 * Math.cos(t * Math.PI);
        this.spinAngle = eased * Math.PI * 2;
        this.hopZ = Math.sin(t * Math.PI) * 18;
        if (t >= 1) {
          this.actionActive = false;
          this.hopZ = 0;
          this.spinAngle = 0;
          this.scaleY = 0.95;
          this.scaleYVel = 1.5;
        }
      } else {
        // Emote action: crisp initial pop + buoyant hold
        this.spinAngle = 0;
        this.hopZ = t < 0.28 ? Math.sin((t / 0.28) * Math.PI) * 7 : 0;
        if (t >= 1) {
          this.actionActive = false;
          this.hopZ = 0;
        }
      }
    } else {
      this.hopZ = 0;
      this.spinAngle = 0;
    }

    // Step preview hold countdown
    if (this.previewHold) {
      this.previewHold.timer -= dt;
      if (this.previewHold.timer <= 0) {
        this.previewHold = null;
      }
    }

    // Compute desired velocity in normalized floor coordinates
    const m = this.getFloorMetrics();
    let dirX = 0;
    let dirY = 0;

    const left =
      this.keysHeld.has('ArrowLeft') || this.keysHeld.has('KeyA');
    const right =
      this.keysHeld.has('ArrowRight') || this.keysHeld.has('KeyD');
    const up = this.keysHeld.has('ArrowUp') || this.keysHeld.has('KeyW');
    const down =
      this.keysHeld.has('ArrowDown') || this.keysHeld.has('KeyS');

    if (left) dirX -= 1;
    if (right) dirX += 1;
    if (up) dirY -= 1;
    if (down) dirY += 1;

    let moving = false;

    const resolvedForStep = this.resolvedPlayback;
    const sprinting = this.isSprinting(resolvedForStep.hasRunFrames);
    const speedMultiplier = sprinting ? 1.52 : 1;

    if (dirX !== 0 || dirY !== 0) {
      moving = true;
      const len = Math.hypot(dirX, dirY) || 1;
      const sx = dirX / len;
      const sy = dirY / len;
      const speedPx = 225 * speedMultiplier;

      if (this.view === 'platformer') {
        const halfSpan = Math.max(60, (m.maxX - m.minX) * 0.5);
        this.vx = (sx * speedPx) / halfSpan;
        this.vy = 0;
        if (sx !== 0) this.facing = sx > 0 ? 1 : -1;
      } else if (this.view === 'isometric') {
        // Map screen-space input direction cleanly into isometric (u, v) axes
        const du = sx / Math.max(40, m.isoHalfW * 0.5) + sy / Math.max(24, m.isoHalfH * 0.5);
        const dv = sy / Math.max(24, m.isoHalfH * 0.5) - sx / Math.max(40, m.isoHalfW * 0.5);
        this.vx = du * speedPx * 0.44;
        this.vy = dv * speedPx * 0.44;
        if (Math.abs(sx) > 0.05) this.facing = sx > 0 ? 1 : -1;
      } else {
        const halfW = Math.max(60, (m.maxX - m.minX) * 0.5);
        const halfH = Math.max(40, (m.maxY - m.minY) * 0.5);
        this.vx = (sx * speedPx) / halfW;
        this.vy = (sy * speedPx) / halfH;
        if (Math.abs(sx) > 0.05) this.facing = sx > 0 ? 1 : -1;
      }
    } else if (this.pointerTarget.active) {
      const curScreen = this.floorToScreen(this.nx, this.ny, m);
      const tgtScreen = this.floorToScreen(
        this.pointerTarget.nx,
        this.pointerTarget.ny,
        m,
      );
      const dxPx = tgtScreen.x - curScreen.x;
      const dyPx = tgtScreen.y - curScreen.y;
      const distPx = Math.hypot(dxPx, dyPx);

      if (distPx <= 5) {
        this.nx = this.pointerTarget.nx;
        this.ny = this.pointerTarget.ny;
        this.vx = 0;
        this.vy = 0;
        if (!this.pointerDown) {
          this.pointerTarget.active = false;
        }
      } else {
        moving = true;
        const speedPx = Math.min(240, Math.max(95, distPx * 3.4));
        const ratio = Math.min(1, (speedPx * dt) / distPx);
        const nextNx = this.nx + (this.pointerTarget.nx - this.nx) * ratio;
        const nextNy = this.ny + (this.pointerTarget.ny - this.ny) * ratio;
        this.vx = (nextNx - this.nx) / dt;
        this.vy = (nextNy - this.ny) / dt;
        if (Math.abs(dxPx) > 2) {
          this.facing = dxPx > 0 ? 1 : -1;
        }
      }
    } else if (this.autoWalk) {
      moving = true;
      if (this.view === 'platformer') {
        const halfSpan = Math.max(60, (m.maxX - m.minX) * 0.5);
        const speedNorm = 155 / halfSpan;
        this.vx = this.autoWalkDir * speedNorm;
        this.vy = 0;
        this.facing = this.autoWalkDir;
        if (this.nx > 0.68 && this.autoWalkDir === 1) {
          this.autoWalkDir = -1;
        } else if (this.nx < -0.68 && this.autoWalkDir === -1) {
          this.autoWalkDir = 1;
        }
      } else if (this.view === 'isometric') {
        this.autoWalkPhase += dt * 0.95;
        const targetNx = Math.cos(this.autoWalkPhase) * 0.52;
        const targetNy = Math.sin(this.autoWalkPhase) * 0.52;
        const curS = this.floorToScreen(this.nx, this.ny, m);
        const nextS = this.floorToScreen(targetNx, targetNy, m);
        this.vx = (targetNx - this.nx) * 4.5;
        this.vy = (targetNy - this.ny) * 4.5;
        if (Math.abs(nextS.x - curS.x) > 0.4) {
          this.facing = nextS.x >= curS.x ? 1 : -1;
        }
      } else {
        this.autoWalkPhase += dt * 0.92;
        const targetNx = Math.sin(this.autoWalkPhase) * 0.58;
        const targetNy = Math.sin(this.autoWalkPhase * 2) * 0.34;
        this.vx = (targetNx - this.nx) * 4.5;
        this.vy = (targetNy - this.ny) * 4.5;
        if (Math.abs(this.vx) > 0.02) {
          this.facing = this.vx >= 0 ? 1 : -1;
        }
      }
    } else {
      // Smooth settle to rest
      this.vx *= 0.72;
      this.vy *= 0.72;
      if (Math.abs(this.vx) < 0.01) this.vx = 0;
      if (Math.abs(this.vy) < 0.01) this.vy = 0;
    }

    // Integrate floor position
    const limit = this.view === 'isometric' ? 0.84 : 1;
    this.nx = clamp(this.nx + this.vx * dt, -limit, limit);
    this.ny =
      this.view === 'platformer'
        ? 0
        : clamp(this.ny + this.vy * dt, -limit, limit);

    // Advance walk/run & idle breathing cycles using live shared FPS
    if (moving) {
      this.walkPhase += dt * this.fps * (sprinting ? 1.25 : 1);
      this.idlePhase = 0;
    } else {
      this.walkPhase = 0;
      this.idlePhase += dt * Math.max(2, this.fps * 0.35);
    }

    // Resolve active sprite frame safely against enabled frames (2×2, 3×3, 4×4)
    const activeItem = this.resolveCurrentItem(resolvedForStep, moving, sprinting);
    let nextFrame: string = 'idle';
    if (activeItem) {
      nextFrame = String(activeItem.key);
    } else if (this.actionActive) {
      nextFrame = 'jump';
    } else if (this.previewHold) {
      nextFrame = this.previewHold.frame;
    } else if (moving) {
      const idx = Math.floor(this.walkPhase) % WALK_SEQUENCE.length;
      nextFrame = WALK_SEQUENCE[idx];
    }

    this.notifyActiveFrame(nextFrame, false);
  }

  private resolveCurrentItem(
    resolved: ReturnType<typeof resolveStagePlaybackFrames>,
    moving: boolean,
    sprinting: boolean,
  ): SpriteFrameItem | null {
    if (resolved.enabled.length === 0) return null;

    if (this.actionActive) {
      if (this.oneShotKind === 'jump-arc') {
        const t = clamp(this.actionElapsed / Math.max(0.01, this.actionDuration), 0, 1);
        if (t < 0.44) {
          return resolved.jumpFrame ?? resolved.actionFrame ?? resolved.idleFrame;
        }
        if (t < 0.82) {
          return (
            resolved.fallFrame ??
            resolved.jumpFrame ??
            resolved.actionFrame ??
            resolved.idleFrame
          );
        }
        return resolved.landFrame ?? resolved.idleFrame;
      }
      if (this.oneShotKind === 'hurt') {
        return resolved.hurtFrame ?? resolved.idleFrame;
      }
      if (this.oneShotKind === 'victory') {
        return resolved.victoryFrame ?? resolved.actionFrame ?? resolved.idleFrame;
      }
      return resolved.actionFrame ?? resolved.idleFrame;
    }

    if (this.previewHold) {
      const match = resolved.enabled.find(
        (f) => String(f.key) === this.previewHold!.frame,
      );
      return match ?? resolved.idleFrame;
    }

    if (moving) {
      const cycle =
        sprinting && resolved.hasRunFrames
          ? resolved.runCycle
          : resolved.walkCycle;
      if (cycle.length > 0) {
        const idx = Math.floor(this.walkPhase) % cycle.length;
        return cycle[idx] ?? resolved.idleFrame;
      }
    }

    if (resolved.idleCycle.length > 1) {
      const idx = Math.floor(this.idlePhase) % resolved.idleCycle.length;
      return resolved.idleCycle[idx] ?? resolved.idleFrame;
    }
    return resolved.idleFrame;
  }

  private notifyActiveFrame(frame: string, force: boolean): void {
    if (force || frame !== this.activeFrame) {
      this.activeFrame = frame;
      this.callbacks.onActiveFrameChange?.(frame);
    }
  }

  private renderBackdrop(ctx: CanvasRenderingContext2D): void {
    const w = this.cssW;
    const h = this.cssH;

    if (this.backdrop === 'checker') {
      if (this.checkerPattern) {
        ctx.fillStyle = this.checkerPattern;
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.fillStyle = '#F8F6F1';
        ctx.fillRect(0, 0, w, h);
      }
      return;
    }

    if (this.backdrop === 'dark') {
      ctx.fillStyle = '#1C1E24';
      ctx.fillRect(0, 0, w, h);
      // Whisper-subtle matte studio overhead falloff (cached per canvas size)
      if (!this.darkBackdropGrad) {
        const grad = ctx.createRadialGradient(
          w * 0.5,
          h * 0.36,
          12,
          w * 0.5,
          h * 0.48,
          Math.max(w, h) * 0.62,
        );
        grad.addColorStop(0, 'rgba(255, 253, 249, 0.035)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        this.darkBackdropGrad = grad;
      }
      ctx.fillStyle = this.darkBackdropGrad;
      ctx.fillRect(0, 0, w, h);
      return;
    }

    // Default: crisp warm studio paper (#FAF8F4)
    ctx.fillStyle = '#FAF8F4';
    ctx.fillRect(0, 0, w, h);
    if (!this.studioBackdropGrad) {
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.35,
        10,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.65,
      );
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
      grad.addColorStop(1, 'rgba(235, 229, 217, 0.14)');
      this.studioBackdropGrad = grad;
    }
    ctx.fillStyle = this.studioBackdropGrad;
    ctx.fillRect(0, 0, w, h);
  }

  private renderReferenceFloor(
    ctx: CanvasRenderingContext2D,
    m: FloorMetrics,
  ): void {
    const isDark = this.backdrop === 'dark';
    const isChecker = this.backdrop === 'checker';

    const ruleMajor = isDark
      ? 'rgba(255, 253, 249, 0.16)'
      : isChecker
        ? 'rgba(31, 32, 36, 0.22)'
        : 'rgba(31, 32, 36, 0.16)';
    const ruleMinor = isDark
      ? 'rgba(255, 253, 249, 0.075)'
      : isChecker
        ? 'rgba(31, 32, 36, 0.12)'
        : 'rgba(31, 32, 36, 0.085)';

    ctx.save();
    ctx.lineWidth = 1;

    if (this.view === 'platformer') {
      const y = Math.round(m.groundY) + 0.5;
      const left = Math.round(m.minX * 0.55);
      const right = Math.round(this.cssW - m.minX * 0.55);

      ctx.strokeStyle = ruleMajor;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();

      // Delicate architectural scale ticks below the baseline
      const step = 40;
      const center = Math.round(m.cx);
      ctx.strokeStyle = ruleMinor;
      ctx.beginPath();
      for (let i = -20; i <= 20; i += 1) {
        const tx = center + i * step + 0.5;
        if (tx < left + 8 || tx > right - 8) continue;
        const tickLen = i === 0 ? 9 : i % 3 === 0 ? 6 : 3.5;
        ctx.moveTo(tx, y + 0.5);
        ctx.lineTo(tx, y + 0.5 + tickLen);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (this.view === 'isometric') {
      const cells = 6;
      const halfW = m.isoHalfW;
      const halfH = m.isoHalfH;
      const project = (u: number, v: number) => ({
        x: m.cx + (u - v) * (halfW * 0.5),
        y: m.cy + (u + v) * (halfH * 0.5),
      });

      // Subtle interior 2:1 diamond grid
      ctx.strokeStyle = ruleMinor;
      ctx.beginPath();
      for (let i = 1; i < cells; i += 1) {
        const t = -1 + (2 * i) / cells;
        const a1 = project(t, -1);
        const a2 = project(t, 1);
        ctx.moveTo(a1.x, a1.y);
        ctx.lineTo(a2.x, a2.y);

        const b1 = project(-1, t);
        const b2 = project(1, t);
        ctx.moveTo(b1.x, b1.y);
        ctx.lineTo(b2.x, b2.y);
      }
      ctx.stroke();

      // Clean outer isometric diamond boundary
      const top = project(-1, -1);
      const right = project(1, -1);
      const bottom = project(1, 1);
      const left = project(-1, 1);
      ctx.strokeStyle = ruleMajor;
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(right.x, right.y);
      ctx.lineTo(bottom.x, bottom.y);
      ctx.lineTo(left.x, left.y);
      ctx.closePath();
      ctx.stroke();

      ctx.restore();
      return;
    }

    // Top-down: crisp architectural drafting plane with corner brackets & crosshair grid
    const left = Math.round(m.minX - 18) + 0.5;
    const right = Math.round(m.maxX + 18) + 0.5;
    const top = Math.max(54, Math.round(this.cssH * 0.13)) + 0.5;
    const bottom = Math.min(this.cssH - 60, Math.round(this.cssH * 0.82)) + 0.5;

    ctx.strokeStyle = ruleMinor;
    ctx.strokeRect(left, top, right - left, bottom - top);

    // Architectural L-shaped corner registration marks
    const corner = 12;
    ctx.strokeStyle = ruleMajor;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(left, top + corner);
    ctx.lineTo(left, top);
    ctx.lineTo(left + corner, top);
    // Top-right
    ctx.moveTo(right - corner, top);
    ctx.lineTo(right, top);
    ctx.lineTo(right, top + corner);
    // Bottom-right
    ctx.moveTo(right, bottom - corner);
    ctx.lineTo(right, bottom);
    ctx.lineTo(right - corner, bottom);
    // Bottom-left
    ctx.moveTo(left + corner, bottom);
    ctx.lineTo(left, bottom);
    ctx.lineTo(left, bottom - corner);
    ctx.stroke();

    const pitch = 48;
    const midX = Math.round(m.cx);
    const midY = Math.round((top + bottom) * 0.5);
    const arm = 3.5;

    ctx.strokeStyle = ruleMinor;
    ctx.beginPath();
    for (let gx = -12; gx <= 12; gx += 1) {
      const px = midX + gx * pitch + 0.5;
      if (px <= left + 16 || px >= right - 16) continue;
      for (let gy = -8; gy <= 8; gy += 1) {
        const py = midY + gy * pitch + 0.5;
        if (py <= top + 16 || py >= bottom - 16) continue;
        ctx.moveTo(px - arm, py);
        ctx.lineTo(px + arm, py);
        ctx.moveTo(px, py - arm);
        ctx.lineTo(px, py + arm);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  private renderPointerRing(ctx: CanvasRenderingContext2D): void {
    if (this.pointerTarget.ringLife <= 0) return;
    const t = 1 - this.pointerTarget.ringLife;
    const r = 6 + t * 18;
    const alpha = this.pointerTarget.ringLife * 0.45;
    const stroke =
      this.backdrop === 'dark'
        ? `rgba(255, 253, 249, ${alpha.toFixed(3)})`
        : `rgba(229, 77, 46, ${alpha.toFixed(3)})`;

    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (this.view === 'platformer') {
      ctx.ellipse(
        this.pointerTarget.ringX,
        this.pointerTarget.ringY,
        r,
        r * 0.34,
        0,
        0,
        Math.PI * 2,
      );
    } else if (this.view === 'isometric') {
      ctx.ellipse(
        this.pointerTarget.ringX,
        this.pointerTarget.ringY,
        r,
        r * 0.5,
        0,
        0,
        Math.PI * 2,
      );
    } else {
      ctx.arc(
        this.pointerTarget.ringX,
        this.pointerTarget.ringY,
        r * 0.8,
        0,
        Math.PI * 2,
      );
    }
    ctx.stroke();
    ctx.restore();
  }

  private renderSprite(ctx: CanvasRenderingContext2D, m: FloorMetrics): void {
    const resolved = this.resolvedPlayback;
    const isMovingNow = Math.hypot(this.vx, this.vy) > 0.04;
    const sprinting = this.isSprinting(resolved.hasRunFrames);
    const activeItem = this.resolveCurrentItem(resolved, isMovingNow, sprinting);

    const activeLayer = activeItem ? getActiveFrameLayer(activeItem, true) : null;
    const legacyKey: SpriteFrameKey = isLegacyFrameKey(this.activeFrame)
      ? this.activeFrame
      : 'idle';
    const legacyAsset = !activeItem
      ? this.sprites[legacyKey] ?? this.sprites.idle
      : undefined;

    const img = activeLayer?.image ?? legacyAsset?.image;
    const normalImage = activeItem
      ? activeItem.normal?.image ?? null
      : legacyAsset?.normalImage ?? null;
    const alphaMaskImage = activeItem
      ? activeItem.alpha?.image ?? null
      : legacyAsset?.alphaMaskImage ?? null;
    const isPixelArt = activeLayer
      ? Boolean(activeLayer.isPixelArt)
      : Boolean(legacyAsset?.isPixelArt);

    if (!img || !img.complete || img.naturalWidth === 0) return;

    const foot = this.floorToScreen(this.nx, this.ny, m);
    const spriteSize = Math.round(
      clamp(this.cssH * 0.43, 118, 196),
    );

    // Subtle soft elliptical contact shadow directly under the feet
    const liftFactor = 1 / (1 + this.hopZ * 0.0085);
    const shadowRx = spriteSize * 0.24 * liftFactor;
    const shadowRy = spriteSize * 0.068 * liftFactor;
    const baseShadowAlpha = this.backdrop === 'dark' ? 0.42 : 0.17;
    const shadowAlpha = baseShadowAlpha * (1 / (1 + this.hopZ * 0.014));

    ctx.save();
    ctx.translate(foot.x, foot.y + 1);
    ctx.scale(1, shadowRy / Math.max(1, shadowRx));
    const shadowGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, shadowRx);
    if (this.backdrop === 'dark') {
      shadowGrad.addColorStop(0, `rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`);
      shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    } else {
      shadowGrad.addColorStop(
        0,
        `rgba(31, 32, 36, ${shadowAlpha.toFixed(3)})`,
      );
      shadowGrad.addColorStop(1, 'rgba(31, 32, 36, 0)');
    }
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.arc(0, 0, shadowRx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle calm idle breath when stationary
    const isMoving = Math.hypot(this.vx, this.vy) > 0.04;
    const breathScale =
      !isMoving && !this.actionActive && !this.previewHold
        ? 1 + Math.sin(this.time * 2.8) * 0.012
        : 1;

    // Subtle walk bounce when no distinct walk frames are enabled
    const missingWalkFrames =
      resolved.enabled.length > 0
        ? !resolved.hasDistinctWalkFrames
        : !this.sprites.walk1 && !this.sprites.walk2;
    const fallbackWalkBob =
      isMoving && missingWalkFrames && !this.actionActive
        ? Math.abs(Math.sin(this.walkPhase * Math.PI * 0.5)) * 5
        : 0;

    const effectiveScaleY = this.scaleY * breathScale;
    const effectiveScaleX = 1 / Math.sqrt(Math.max(0.75, effectiveScaleY));
    const spinScaleX =
      this.actionActive && this.actionMotion === 'spin'
        ? Math.cos(this.spinAngle)
        : 1;
    const clampedSpinX =
      Math.abs(spinScaleX) < 0.08
        ? spinScaleX >= 0
          ? 0.08
          : -0.08
        : spinScaleX;

    const isJumpFrame = activeItem
      ? activeItem.role === 'jump' ||
        activeItem.role === 'fall' ||
        (activeItem.role === 'action' && this.actionMotion === 'jump')
      : this.activeFrame === 'jump' && this.actionMotion === 'jump';
    const footPivot = this.pivotNormalize
      ? isJumpFrame
        ? FOOT_PIVOT_JUMP
        : FOOT_PIVOT_GROUNDED
      : 0.85;

    let drawSource: HTMLImageElement | HTMLCanvasElement = img;
    if (this.renderMode === 'normals' && normalImage) {
      drawSource = normalImage;
    } else if (this.renderMode === 'alpha' && alphaMaskImage) {
      drawSource = alphaMaskImage;
    } else if (this.renderMode === 'lit' && normalImage) {
      if (!this.relitCanvas) {
        this.relitCanvas = document.createElement('canvas');
      }
      const lxPx = this.lightScreenX * this.cssW;
      const lyPx = this.lightScreenY * this.cssH;
      const spriteCenterY = foot.y - this.hopZ - spriteSize * 0.45;
      const lx = ((lxPx - foot.x) / Math.max(80, spriteSize)) * this.facing;
      const ly = -((lyPx - spriteCenterY) / Math.max(80, spriteSize));
      const lz = 0.85;
      const lxQ = Math.round(lx * 100);
      const lyQ = Math.round(ly * 100);
      if (
        img !== this.lastRelitAlbedo ||
        normalImage !== this.lastRelitNormal ||
        lxQ !== this.lastRelitLxQ ||
        lyQ !== this.lastRelitLyQ ||
        this.normalInvertY !== this.lastRelitInvertY
      ) {
        renderRelitFrameToCanvas(
          img,
          normalImage,
          this.relitCanvas,
          { x: lx, y: ly, z: lz },
          this.normalInvertY,
        );
        this.lastRelitAlbedo = img;
        this.lastRelitNormal = normalImage;
        this.lastRelitLxQ = lxQ;
        this.lastRelitLyQ = lyQ;
        this.lastRelitInvertY = this.normalInvertY;
      }
      drawSource = this.relitCanvas;
    }

    const crisp = isPixelArt;
    ctx.save();
    ctx.imageSmoothingEnabled = !crisp;
    if (!crisp) {
      ctx.imageSmoothingQuality = 'high';
    }
    ctx.translate(foot.x, foot.y - this.hopZ - fallbackWalkBob);
    ctx.scale(
      this.facing * effectiveScaleX * clampedSpinX,
      effectiveScaleY,
    );

    const drawX = -spriteSize * 0.5;
    const drawY = -spriteSize * footPivot;
    ctx.drawImage(drawSource, drawX, drawY, spriteSize, spriteSize);
    ctx.restore();

    if (this.renderMode === 'lit') {
      const lxPx = this.lightScreenX * this.cssW;
      const lyPx = this.lightScreenY * this.cssH;
      ctx.save();
      const glow = ctx.createRadialGradient(lxPx, lyPx, 2, lxPx, lyPx, 24);
      glow.addColorStop(0, 'rgba(255, 226, 138, 0.92)');
      glow.addColorStop(0.4, 'rgba(255, 198, 92, 0.34)');
      glow.addColorStop(1, 'rgba(255, 198, 92, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lxPx, lyPx, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.arc(lxPx, lyPx, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.renderBackdrop(ctx);
    const m = this.getFloorMetrics();
    this.renderReferenceFloor(ctx, m);
    this.renderPointerRing(ctx);
    this.renderSprite(ctx, m);

    ctx.restore();
  }
}
