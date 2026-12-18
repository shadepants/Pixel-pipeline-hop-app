import {
  type AtlasFrameEntry,
  type GameView,
  type SpriteAtlasMetadata,
  type SpriteFrameItem,
  type SpriteFrameKey,
  type SpriteFrameRole,
} from '../types.ts';
import {
  clampFps,
  createEmptyFourFrameStore,
  DEFAULT_FPS,
  resolveExportPlan,
} from './frameStore.ts';
import {
  classifyActionMotion,
  formatActionDisplay,
} from './prompts.ts';

export const IMAGE_MODEL = 'gemini-nano-banana-3';
export const FRAME_SIZE = 256;
export const FOOT_BASELINE_GROUNDED = 240;
export const FOOT_BASELINE_JUMP = 232;

export function getFrameBaselineY(
  frame: SpriteFrameKey | SpriteFrameRole | string,
  actionLabel?: string,
): number {
  if (frame === 'fall') return FOOT_BASELINE_JUMP;
  if (frame !== 'jump' && frame !== 'action') return FOOT_BASELINE_GROUNDED;
  return frame === 'jump' && !actionLabel
    ? FOOT_BASELINE_JUMP
    : classifyActionMotion(actionLabel) === 'jump'
      ? FOOT_BASELINE_JUMP
      : FOOT_BASELINE_GROUNDED;
}

export function packAtlasMetadata(options: {
  character: string;
  view: GameView;
  actionLabel?: string;
  frameSize?: number;
  imageName?: string;
  frames?: readonly SpriteFrameItem[];
  fps?: number;
  pivotNormalize?: boolean;
}): SpriteAtlasMetadata {
  const frameSize = options.frameSize ?? FRAME_SIZE;
  const imageName = options.imageName ?? 'sheet.png';
  const action = formatActionDisplay(options.actionLabel);
  const frameRate = clampFps(options.fps ?? DEFAULT_FPS);
  const pivotNormalize = options.pivotNormalize ?? true;

  const sourceItems =
    options.frames && options.frames.length > 0
      ? options.frames
      : createEmptyFourFrameStore(options.actionLabel);

  const plan = resolveExportPlan(sourceItems, options.actionLabel);
  const frames: Record<string, AtlasFrameEntry> = {};

  for (const desc of plan.enabledFrames) {
    // Measured pivot (audit P1-10): foot line from the actual frame buffer
    // when available; baseline constant only as a no-buffer fallback.
    const buf =
      desc.item.processed?.imageData ??
      desc.item.normalized?.imageData ??
      desc.item.raw?.imageData ??
      null;
    let measuredPivotY: number | null = null;
    if (buf && buf.height > 0) {
      let maxY = -1;
      for (let y = buf.height - 1; y >= 0 && maxY < 0; y -= 1) {
        for (let x = 0; x < buf.width; x += 1) {
          if (buf.data[(y * buf.width + x) * 4 + 3] > 0) {
            maxY = y;
            break;
          }
        }
      }
      if (maxY >= 0) measuredPivotY = Number(((maxY + 1) / buf.height).toFixed(4));
    }
    const baseline = getFrameBaselineY(desc.item.role, options.actionLabel);
    // pivotNormalize OFF keeps the explicit centre pivot; ON uses the
    // measured foot line, baseline constant only as no-buffer fallback.
    const pivotY = !pivotNormalize
      ? 0.5
      : (measuredPivotY ?? Number((baseline / FRAME_SIZE).toFixed(4)));
    frames[desc.exportKey] = {
      frame: {
        x: desc.exportIndex * frameSize,
        y: 0,
        w: frameSize,
        h: frameSize,
      },
      rotated: false,
      trimmed: false,
      spriteSourceSize: {
        x: 0,
        y: 0,
        w: frameSize,
        h: frameSize,
      },
      sourceSize: {
        w: frameSize,
        h: frameSize,
      },
      anchor: {
        x: 0.5,
        y: pivotY,
      },
      pivot: {
        x: 0.5,
        y: pivotY,
      },
    };
  }

  const animations: Record<string, string[]> = {};
  for (const anim of plan.animations) {
    if (anim.frames.length > 0) {
      animations[anim.name] = anim.frames.map((d) => d.exportKey);
    }
  }

  return {
    meta: {
      app: 'Sprite Hop',
      version: '1.0',
      model: IMAGE_MODEL,
      view: options.view,
      character: options.character,
      action,
      image: imageName,
      format: 'RGBA8888',
      size: {
        w: frameSize * plan.enabledFrames.length,
        h: frameSize,
      },
      frameSize: {
        w: frameSize,
        h: frameSize,
      },
      scale: '1',
      frameRate,
    },
    frames,
    animations,
  };
}
