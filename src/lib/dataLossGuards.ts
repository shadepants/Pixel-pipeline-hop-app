/**
 * Pure decision logic for the 2026-12-26 P1 data-loss fixes.
 *
 * Kept free of React/canvas/IndexedDB so the rules that protect unsaved
 * work can be unit-tested in Node; components and hooks only wire these
 * decisions to state. Data-preserving default throughout: keep or commit
 * pending work, never silently discard it.
 */

// ---------------------------------------------------------------------------
// P1-2: editor dirty state is a pixel comparison against a baseline, not a
// flag toggled by history position (which lied after Apply-then-Undo and
// after the history cap rolled the baseline out of the retained entries).
// ---------------------------------------------------------------------------

export interface PixelBufferLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export function pixelBuffersEqual(
  a: PixelBufferLike | null | undefined,
  b: PixelBufferLike | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a.width !== b.width || a.height !== b.height) return false;
  if (a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i += 1) {
    if (a.data[i] !== b.data[i]) return false;
  }
  return true;
}

/**
 * Dirty means the working pixels differ from the baseline (the pixels last
 * loaded from, or committed to, the frame store). The baseline is reset on
 * Apply, so undoing past an Apply is dirty again and the revert can commit.
 */
export function isEditorDirty(
  working: PixelBufferLike | null | undefined,
  baseline: PixelBufferLike | null | undefined,
): boolean {
  if (!working || !baseline) return false;
  return !pixelBuffersEqual(working, baseline);
}

export const EDITOR_HISTORY_CAP = 32;

/** Push a snapshot, truncating any redo tail and rolling over the cap. */
export function pushEditorHistory<T>(
  history: readonly T[],
  index: number,
  snapshot: T,
  cap: number = EDITOR_HISTORY_CAP,
): { history: T[]; index: number } {
  const next = history.slice(0, index + 1);
  next.push(snapshot);
  while (next.length > cap) next.shift();
  return { history: next, index: next.length - 1 };
}

// ---------------------------------------------------------------------------
// P1-1: one guard decision for every displayFrames change that reaches the
// Pixel Studio load effect. Identity-only changes (new array/object refs
// with the same frame signature — Action-label typing, first Alpha/Lit/
// Normals layer fill) keep the working buffer untouched. A sprite replaced
// under dirty strokes keeps the strokes and flags them orphaned instead of
// wiping them; explicit discard paths confirm first (see App) and revert
// the editor before the frames change, so they arrive here clean.
// ---------------------------------------------------------------------------

export type EditorFrameLoadDecision =
  | 'load'
  | 'keep'
  | 'keep-orphaned'
  | 'commit-then-load';

export interface EditorFrameLoadInput {
  hasWorking: boolean;
  loadedFrameId: string | null;
  incomingFrameId: string;
  loadedSig: string | null;
  incomingSig: string;
  dirty: boolean;
  /** Incoming pixels already equal the working buffer (own-commit echo). */
  incomingEqualsWorking: boolean;
}

export function decideEditorFrameLoad(
  input: EditorFrameLoadInput,
): EditorFrameLoadDecision {
  if (!input.hasWorking || input.loadedFrameId === null) return 'load';
  if (input.incomingFrameId !== input.loadedFrameId) {
    // Stepping to another frame: preserve pending strokes by committing
    // them to the frame they belong to before loading the next one.
    return input.dirty ? 'commit-then-load' : 'load';
  }
  if (input.incomingSig === input.loadedSig) return 'keep';
  if (input.incomingEqualsWorking) return 'keep';
  if (input.dirty) return 'keep-orphaned';
  return 'load';
}

/**
 * Pipeline rerun debounce: slider-style config changes and Action-label
 * typing (label-only changes rerun the whole pipeline per keystroke) are
 * debounced; frame changes run immediately.
 */
export function debounceMsForPipelineChange(change: {
  baseFramesChanged: boolean;
  debouncedConfigChanged: boolean;
  actionLabelChanged: boolean;
}): number {
  if (change.baseFramesChanged) return 0;
  if (change.actionLabelChanged) return 250;
  if (change.debouncedConfigChanged) return 100;
  return 0;
}

// ---------------------------------------------------------------------------
// P1-3: settled save/export queue. Each action is bound to the workspace
// identity captured at enqueue time; if the sprite identity changes before
// it runs (character switch, generation, pixelize, input apply) the action
// is dropped and reported instead of running against the new sprite.
// Identical pending intents dedupe, so a double-click cannot mint two
// projects.
// ---------------------------------------------------------------------------

export interface SettledActionItem<Name extends string = string> {
  name: Name;
  arg?: string;
  identity: number;
}

export function enqueueSettledAction<Name extends string>(
  queue: readonly SettledActionItem<Name>[],
  item: SettledActionItem<Name>,
): SettledActionItem<Name>[] {
  const duplicate = queue.some(
    (queued) =>
      queued.name === item.name &&
      queued.arg === item.arg &&
      queued.identity === item.identity,
  );
  return duplicate ? [...queue] : [...queue, item];
}

export function partitionSettledActions<Name extends string>(
  queue: readonly SettledActionItem<Name>[],
  identity: number,
): {
  ready: SettledActionItem<Name>[];
  dropped: SettledActionItem<Name>[];
} {
  const ready: SettledActionItem<Name>[] = [];
  const dropped: SettledActionItem<Name>[] = [];
  for (const item of queue) {
    (item.identity === identity ? ready : dropped).push(item);
  }
  return { ready, dropped };
}

// ---------------------------------------------------------------------------
// P1-4: pre-run restore + attempt accounting. Cancel and failure share one
// restore rule: put the pre-run sprite back when it had an image; when it
// had none, keep whatever was already drawn (and paid for). Cancelled
// in-flight calls may still bill upstream, so they are recorded in the
// "Last run" accounting at cancel time, exactly once.
// ---------------------------------------------------------------------------

export function preRunRestoreTarget<T extends { frames: readonly F[] }, F>(
  preRun: T | null,
  hasImage: (frame: F) => boolean,
): T | null {
  if (!preRun) return null;
  return preRun.frames.some(hasImage) ? preRun : null;
}

export interface GenerationCostSummary {
  logicalCalls: number;
  upstreamAttempts: number;
  cancelledAttempts: number;
}

export class AttemptLedger {
  private logicalCalls = 0;
  private upstreamAttempts = 0;
  private cancelledAttempts = 0;
  private nextCallId = 1;
  private readonly inFlight = new Set<number>();

  begin(logicalCalls: number): void {
    this.logicalCalls = logicalCalls;
    this.upstreamAttempts = 0;
    this.cancelledAttempts = 0;
    this.inFlight.clear();
  }

  startCall(): number {
    const id = this.nextCallId;
    this.nextCallId += 1;
    this.inFlight.add(id);
    return id;
  }

  /**
   * Settle a call with its server-reported billed attempts. A call already
   * counted by cancelInFlight is ignored, so late abort rejections cannot
   * double-count.
   */
  settleCall(id: number, attempts: number | undefined): void {
    if (!this.inFlight.delete(id)) return;
    if (attempts && attempts > 0) this.upstreamAttempts += attempts;
  }

  /**
   * Record every in-flight call as one possibly-billed cancelled attempt.
   * Returns how many were recorded.
   */
  cancelInFlight(): number {
    const count = this.inFlight.size;
    if (count === 0) return 0;
    this.inFlight.clear();
    this.upstreamAttempts += count;
    this.cancelledAttempts += count;
    return count;
  }

  summary(): GenerationCostSummary {
    return {
      logicalCalls: this.logicalCalls,
      upstreamAttempts: this.upstreamAttempts,
      cancelledAttempts: this.cancelledAttempts,
    };
  }
}
