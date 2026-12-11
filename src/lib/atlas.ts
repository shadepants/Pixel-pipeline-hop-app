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
    const baseline = getFrameBaselineY(desc.item.role, options.actionLabel);
    const pivotY = pivotNormalize
      ? Number((baseline / FRAME_SIZE).toFixed(4))
      : 0.5;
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
