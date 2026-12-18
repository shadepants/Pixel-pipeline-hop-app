import {
  FRAME_LABELS,
  FRAME_ORDER,
  type GridSize,
  type SpriteFrameAsset,
  type SpriteFrameImageLayer,
  type SpriteFrameItem,
  type SpriteFrameKey,
  type SpriteFrameRawData,
  type SpriteFrameRole,
  type SpriteSet,
} from '../types.ts';
import { formatActionDisplay, slugifyActionKey } from './prompts.ts';

export const DEFAULT_FPS = 8;
export const MIN_FPS = 4;
export const MAX_FPS = 24;

export function clampFps(fps: number): number {
  if (!Number.isFinite(fps)) return DEFAULT_FPS;
  return Math.max(MIN_FPS, Math.min(MAX_FPS, Math.round(fps)));
}

export function fpsToDurationMs(fps: number): number {
  return Math.round(1000 / clampFps(fps));
}

export function isAirborneRole(role: SpriteFrameRole): boolean {
  return role === 'action' || role === 'jump' || role === 'fall';
}

export function frameKeyToRole(key: SpriteFrameKey | string): SpriteFrameRole {
  if (key === 'idle' || key === 'idle1' || key === 'idle2') return 'idle';
  if (key === 'walk1') return 'walk1';
  if (key === 'walk2') return 'walk2';
  if (key === 'walk3' || key === 'walk4') return 'walk';
  if (key === 'run1' || key === 'run2' || key === 'run3' || key === 'run4')
    return 'run';
  if (key === 'fall') return 'fall';
  if (key === 'land') return 'land';
  if (key === 'hurt') return 'hurt';
  if (key === 'victory') return 'victory';
  if (key === 'jump' || key === 'action') return 'action';
  return 'custom';
}

export function roleToLegacyKey(role: SpriteFrameRole): SpriteFrameKey | null {
  if (role === 'idle') return 'idle';
  if (role === 'walk1') return 'walk1';
  if (role === 'walk2') return 'walk2';
  if (role === 'action') return 'jump';
  return null;
}

export function isLegacyFrameKey(key: string): key is SpriteFrameKey {
  return (
    key === 'idle' || key === 'walk1' || key === 'walk2' || key === 'jump'
  );
}

export function getFrameDisplayLabel(
  frame: Pick<SpriteFrameItem, 'role' | 'label' | 'index'>,
  actionLabel?: string,
): string {
  if (frame.role === 'action') {
    return formatActionDisplay(actionLabel);
  }
  if (frame.label.trim()) {
    return frame.label;
  }
  if (frame.role === 'idle') return FRAME_LABELS.idle;
  if (frame.role === 'walk1') return FRAME_LABELS.walk1;
  if (frame.role === 'walk2') return FRAME_LABELS.walk2;
  return `Frame ${frame.index + 1}`;
}

export function getActiveFrameLayer(
  frame: SpriteFrameItem,
  preferProcessed = true,
): SpriteFrameImageLayer | null {
  if (preferProcessed) {
    return frame.processed ?? frame.normalized ?? null;
  }
  return frame.normalized ?? frame.processed ?? null;
}

export function hasFrameImage(frame: SpriteFrameItem): boolean {
  const layer = getActiveFrameLayer(frame, true);
  return Boolean(layer?.url || layer?.imageData);
}

export function createEmptyFourFrameStore(actionLabel?: string): SpriteFrameItem[] {
  const actionTitle = formatActionDisplay(actionLabel);
  return FRAME_ORDER.map((key, index) => ({
    id: key,
    index,
    key,
    role: frameKeyToRole(key),
    label: key === 'jump' ? actionTitle : FRAME_LABELS[key],
    enabled: true,
    raw: null,
    normalized: null,
    processed: null,
    normal: null,
    alpha: null,
    bounds: undefined,
    manualEdit: null,
  }));
}

export function createFrameItemsFromSpriteSet(
  sprites: SpriteSet,
  options?: {
    actionLabel?: string;
    existing?: readonly SpriteFrameItem[];
    rawFrames?: Partial<Record<SpriteFrameKey, SpriteFrameRawData>>;
    manualEdits?: Partial<Record<SpriteFrameKey, ImageData>>;
    preserveEmptySlots?: boolean;
  },
): SpriteFrameItem[] {
  const actionTitle = formatActionDisplay(options?.actionLabel);
  const existingByKey = new Map<string, SpriteFrameItem>();
  if (options?.existing) {
    for (const item of options.existing) {
      existingByKey.set(String(item.key), item);
    }
  }

  const keysToInclude = options?.preserveEmptySlots
    ? [...FRAME_ORDER]
    : FRAME_ORDER.filter(
        (k) => Boolean(sprites[k]?.url || options?.rawFrames?.[k]),
      );

  const items: SpriteFrameItem[] = keysToInclude.map((key, index) => {
    const asset = sprites[key];
    const prev = existingByKey.get(key);
    const raw =
      options?.rawFrames?.[key] ??
      (asset?.rawBase64
        ? {
            base64: asset.rawBase64,
            mimeType: asset.rawMimeType ?? 'image/png',
          }
        : prev?.raw ?? null);

    const normalized: SpriteFrameImageLayer | null = asset
      ? {
          url: asset.url,
          width: asset.width,
          height: asset.height,
          image: asset.image ?? null,
          isPixelArt: Boolean(asset.isPixelArt),
        }
      : null;

    const normal: SpriteFrameImageLayer | null = asset?.normalUrl
      ? {
          url: asset.normalUrl,
          width: asset.width,
          height: asset.height,
          image: asset.normalImage ?? null,
          isPixelArt: Boolean(asset.isPixelArt),
        }
      : null;

    const alpha: SpriteFrameImageLayer | null = asset?.alphaMaskUrl
      ? {
          url: asset.alphaMaskUrl,
          width: asset.width,
          height: asset.height,
          image: asset.alphaMaskImage ?? null,
          isPixelArt: Boolean(asset.isPixelArt),
        }
      : null;

    const manualEdit =
      options?.manualEdits && key in options.manualEdits
        ? options.manualEdits[key] ?? null
        : prev?.manualEdit ?? null;

    return {
      id: prev?.id ?? key,
      index,
      key,
      role: frameKeyToRole(key),
      label: key === 'jump' ? actionTitle : FRAME_LABELS[key],
      enabled: prev?.enabled ?? true,
      raw,
      normalized,
      processed: null,
      normal,
      alpha,
      bounds: asset?.bounds ?? prev?.bounds,
      manualEdit,
      offsetX: prev?.offsetX ?? 0,
      offsetY: prev?.offsetY ?? 0,
    };
  });

  // Ensure at least one present frame remains enabled
  if (items.length > 0 && !items.some((f) => f.enabled)) {
    items[0] = { ...items[0], enabled: true };
  }

  return items;
}

export interface BufferFrameInput {
  id?: string;
  key?: string;
  role?: SpriteFrameRole;
  label?: string;
  enabled?: boolean;
  gridSize?: GridSize;
  grounded?: boolean;
  imageData: ImageData;
  manualEdit?: ImageData | null;
}

export interface ManifestFrameAssetInput {
  key: string;
  role: SpriteFrameRole;
  label: string;
  grounded: boolean;
  url: string;
  rawBase64?: string;
  rawMimeType?: string;
  width: number;
  height: number;
  bounds?: SpriteFrameItem['bounds'];
  image?: HTMLImageElement | null;
}

/**
 * Creates a dynamic SpriteFrameItem[] store for any N×N manifest (`2 | 3 | 4`),
 * preserving enabled toggles and manual edits across re-normalizations.
 */
export function createFrameItemsFromManifestAssets(
  manifest: ReadonlyArray<{
    cellIndex: number;
    key: string;
    role: SpriteFrameRole;
    grounded: boolean;
    defaultLabel: string;
  }>,
  assetsByKey: Record<string, ManifestFrameAssetInput | undefined>,
  options: {
    gridSize: GridSize;
    actionLabel?: string;
    existing?: readonly SpriteFrameItem[];
    rawFrames?: Record<string, SpriteFrameRawData | undefined>;
    preserveEmptySlots?: boolean;
  },
): SpriteFrameItem[] {
  const actionTitle = formatActionDisplay(options.actionLabel);
  const existingByKey = new Map<string, SpriteFrameItem>();
  if (options.existing) {
    for (const item of options.existing) {
      existingByKey.set(String(item.key), item);
    }
  }

  const cellsToInclude = options.preserveEmptySlots
    ? [...manifest]
    : manifest.filter((c) =>
        Boolean(assetsByKey[c.key]?.url || options.rawFrames?.[c.key]),
      );

  const items: SpriteFrameItem[] = cellsToInclude.map((cell, index) => {
    const asset = assetsByKey[cell.key];
    const prev = existingByKey.get(cell.key);
    const raw =
      options.rawFrames?.[cell.key] ??
      (asset?.rawBase64
        ? {
            base64: asset.rawBase64,
            mimeType: asset.rawMimeType ?? 'image/png',
          }
        : prev?.raw ?? null);

    const normalized: SpriteFrameImageLayer | null = asset
      ? {
          url: asset.url,
          width: asset.width,
          height: asset.height,
          image: asset.image ?? null,
          isPixelArt: false,
        }
      : null;

    return {
      id: prev?.id ?? cell.key,
      index,
      key: cell.key,
      role: cell.role,
      label: cell.role === 'action' ? actionTitle : cell.defaultLabel,
      enabled: prev?.enabled ?? true,
      gridSize: options.gridSize,
      grounded: cell.grounded,
      raw,
      normalized,
      processed: null,
      normal: null,
      alpha: null,
      bounds: asset?.bounds ?? prev?.bounds,
      manualEdit: prev?.manualEdit ?? null,
      offsetX: prev?.offsetX ?? 0,
      offsetY: prev?.offsetY ?? 0,
    };
  });

  if (items.length > 0 && !items.some((f) => f.enabled)) {
    items[0] = { ...items[0], enabled: true };
  }

  return items;
}

/**
 * Constructs a dynamic SpriteFrameItem[] store from either a legacy 4-frame
 * buffer map or an arbitrary N-frame array of buffers (for Phase 2+ tests and N-frame sheets).
 */
export function createFrameItemsFromBuffers(
  input:
    | Partial<Record<SpriteFrameKey, ImageData>>
    | readonly BufferFrameInput[],
  actionLabel?: string,
): SpriteFrameItem[] {
  const actionTitle = formatActionDisplay(actionLabel);

  if (Array.isArray(input)) {
    const items: SpriteFrameItem[] = input.map((entry, index) => {
      const key = entry.key ?? entry.id ?? `frame_${index}`;
      const role = entry.role ?? frameKeyToRole(key);
      const defaultLabel =
        role === 'action'
          ? actionTitle
          : isLegacyFrameKey(key)
            ? FRAME_LABELS[key]
            : `Frame ${index + 1}`;
      return {
        id: entry.id ?? key,
        index,
        key,
        role,
        label: entry.label ?? defaultLabel,
        enabled: entry.enabled ?? true,
        gridSize: entry.gridSize,
        grounded: entry.grounded,
        raw: {
          base64: '',
          mimeType: 'image/png',
          width: entry.imageData.width,
          height: entry.imageData.height,
          imageData: entry.imageData,
        },
        normalized: {
          url: '',
          width: entry.imageData.width,
          height: entry.imageData.height,
          imageData: entry.imageData,
          isPixelArt: false,
        },
        processed: null,
        normal: null,
        alpha: null,
        manualEdit: entry.manualEdit ?? null,
      };
    });
    if (items.length > 0 && !items.some((f) => f.enabled)) {
      items[0] = { ...items[0], enabled: true };
    }
    return items;
  }

  const mapInput = input as Partial<Record<SpriteFrameKey, ImageData>>;
  const keys = FRAME_ORDER.filter((k) => Boolean(mapInput[k]));
  return keys.map((key, index) => {
    const img = mapInput[key]!;
    return {
      id: key,
      index,
      key,
      role: frameKeyToRole(key),
      label: key === 'jump' ? actionTitle : FRAME_LABELS[key],
      enabled: true,
      raw: {
        base64: '',
        mimeType: 'image/png',
        width: img.width,
        height: img.height,
        imageData: img,
      },
      normalized: {
        url: '',
        width: img.width,
        height: img.height,
        imageData: img,
        isPixelArt: false,
      },
      processed: null,
      normal: null,
      alpha: null,
      manualEdit: null,
    };
  });
}

export function getEnabledFrames(
  frames: readonly SpriteFrameItem[],
): SpriteFrameItem[] {
  return frames.filter((f) => f.enabled);
}

export function getLoadedFrames(
  frames: readonly SpriteFrameItem[],
): SpriteFrameItem[] {
  return frames.filter((f) => hasFrameImage(f));
}

export function getEnabledLoadedFrames(
  frames: readonly SpriteFrameItem[],
): SpriteFrameItem[] {
  return frames.filter((f) => f.enabled && hasFrameImage(f));
}

function matchesFrameTarget(
  frame: SpriteFrameItem,
  target: number | string,
): boolean {
  if (typeof target === 'number') {
    return frame.index === target;
  }
  return frame.id === target || frame.key === target;
}

export function isFrameLastEnabled(
  frames: readonly SpriteFrameItem[],
  target: number | string,
): boolean {
  const enabled = frames.filter((f) => f.enabled);
  if (enabled.length !== 1) return false;
  return matchesFrameTarget(enabled[0], target);
}

/** A slot actually carrying an image (vs an enabled-but-empty slot). */
export function isFrameLoaded(frame: SpriteFrameItem): boolean {
  return Boolean(
    frame.raw?.base64 ||
      frame.normalized?.imageData ||
      frame.normalized?.url ||
      frame.processed?.imageData ||
      frame.processed?.url ||
      frame.manualEdit,
  );
}

export function canDisableFrame(
  frames: readonly SpriteFrameItem[],
  target: number | string,
): boolean {
  const found = frames.find((f) => matchesFrameTarget(f, target));
  if (!found) return false;
  if (!found.enabled) return true;
  if (frames.filter((f) => f.enabled).length <= 1) return false;
  // Never disable the only enabled+loaded frame (audit P1-1): enabled-empty
  // slots export blank, so they don't count as a remaining frame.
  if (
    isFrameLoaded(found) &&
    frames.filter((f) => f.enabled && isFrameLoaded(f)).length <= 1
  ) {
    return false;
  }
  return true;
}

export function setFrameEnabled(
  frames: readonly SpriteFrameItem[],
  target: number | string,
  enabled: boolean,
): SpriteFrameItem[] {
  const idx = frames.findIndex((f) => matchesFrameTarget(f, target));
  if (idx === -1) return [...frames];
  const current = frames[idx];
  if (current.enabled === enabled) return [...frames];

  // Guard: never disable the last enabled frame, nor the only
  // enabled+loaded frame when the rest are enabled-but-empty (P1-1).
  if (!enabled && !canDisableFrame(frames, target)) {
    return [...frames];
  }

  return frames.map((f, i) => (i === idx ? { ...f, enabled } : f));
}

export function toggleFrameEnabled(
  frames: readonly SpriteFrameItem[],
  target: number | string,
): SpriteFrameItem[] {
  const found = frames.find((f) => matchesFrameTarget(f, target));
  if (!found) return [...frames];
  return setFrameEnabled(frames, target, !found.enabled);
}

export function updateFrameManualEdit(
  frames: readonly SpriteFrameItem[],
  target: number | string,
  imageData: ImageData | null,
): SpriteFrameItem[] {
  const idx = frames.findIndex((f) => matchesFrameTarget(f, target));
  if (idx === -1) return [...frames];
  return frames.map((f, i) =>
    i === idx ? { ...f, manualEdit: imageData } : f,
  );
}

export function clearAllManualEdits(
  frames: readonly SpriteFrameItem[],
): SpriteFrameItem[] {
  if (!frames.some((f) => f.manualEdit)) return [...frames];
  return frames.map((f) => (f.manualEdit ? { ...f, manualEdit: null } : f));
}

export function reindexFrames(
  frames: readonly SpriteFrameItem[],
): SpriteFrameItem[] {
  return frames.map((f, index) => (f.index === index ? f : { ...f, index }));
}

export function spriteSetFromFrameItems(
  frames: readonly SpriteFrameItem[],
  options?: { enabledOnly?: boolean; preferProcessed?: boolean },
): SpriteSet {
  const enabledOnly = options?.enabledOnly ?? false;
  const preferProcessed = options?.preferProcessed ?? true;
  const out: SpriteSet = {};

  for (const frame of frames) {
    if (enabledOnly && !frame.enabled) continue;
    const legacyKey = isLegacyFrameKey(String(frame.key))
      ? (frame.key as SpriteFrameKey)
      : roleToLegacyKey(frame.role);
    if (!legacyKey || out[legacyKey]) continue;

    const layer = getActiveFrameLayer(frame, preferProcessed);
    if (!layer?.url) continue;

    const asset: SpriteFrameAsset = {
      key: legacyKey,
      url: layer.url,
      rawBase64: frame.raw?.base64 || undefined,
      rawMimeType: frame.raw?.mimeType || undefined,
      width: layer.width,
      height: layer.height,
      bounds: frame.bounds,
      image: layer.image ?? null,
      normalUrl: frame.normal?.url,
      normalImage: frame.normal?.image ?? null,
      alphaMaskUrl: frame.alpha?.url,
      alphaMaskImage: frame.alpha?.image ?? null,
      isPixelArt: Boolean(layer.isPixelArt),
    };
    out[legacyKey] = asset;
  }

  return out;
}

export interface ExportFrameDescriptor {
  item: SpriteFrameItem;
  exportIndex: number;
  exportKey: string;
  godotSubId: string;
}

export interface ExportAnimationEntry {
  name: string;
  loop: boolean;
  frames: ExportFrameDescriptor[];
}

export interface ExportAnimationPlan {
  enabledFrames: ExportFrameDescriptor[];
  animations: ExportAnimationEntry[];
}

function detectExtendedGridSize(
  frames: readonly SpriteFrameItem[],
): 3 | 4 | null {
  for (const f of frames) {
    if (f.gridSize === 4) return 4;
    if (f.gridSize === 3) return 3;
  }
  const keys = new Set(frames.map((f) => String(f.key)));
  if (
    keys.has('run1') ||
    keys.has('hurt') ||
    keys.has('victory') ||
    keys.has('idle2')
  ) {
    return 4;
  }
  if (keys.has('walk3') || keys.has('fall') || keys.has('land')) {
    return 3;
  }
  return null;
}

function getBaseExportKey(
  frame: SpriteFrameItem,
  actionKey: string,
  extendedGrid: 3 | 4 | null,
): string {
  if (extendedGrid) {
    const rawSlug = String(frame.key || frame.label || `frame_${frame.index}`)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return rawSlug || `frame_${frame.index}`;
  }
  if (frame.role === 'idle') return 'idle';
  if (frame.role === 'walk1') return 'walk1';
  if (frame.role === 'walk2') return 'walk2';
  if (frame.role === 'action') return actionKey;
  const rawSlug = String(frame.key || frame.label || `frame_${frame.index}`)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return rawSlug || `frame_${frame.index}`;
}

function getGodotSubId(
  frame: SpriteFrameItem,
  usedIds: Set<string>,
  extendedGrid: 3 | 4 | null,
): string {
  let base: string;
  if (extendedGrid) {
    const safeKey = String(frame.key || `frame_${frame.index}`)
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_');
    base = `AtlasTexture_${safeKey}`;
  } else {
    base =
      frame.role === 'idle'
        ? 'AtlasTexture_idle'
        : frame.role === 'walk1'
          ? 'AtlasTexture_walk1'
          : frame.role === 'walk2'
            ? 'AtlasTexture_walk2'
            : frame.role === 'action'
              ? 'AtlasTexture_action'
              : `AtlasTexture_frame_${frame.index}`;
  }
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }
  let suffix = 2;
  while (usedIds.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  const unique = `${base}_${suffix}`;
  usedIds.add(unique);
  return unique;
}

/**
 * Single source of truth for sheet cell order and animation/tag remapping across
 * Sheet PNG, Godot 4 `.tres`, Aseprite JSON, and PixiJS Atlas JSON.
 *
 * - Excludes disabled frames completely and remaps exportIndex to `0..M-1`.
 * - For 2×2 (default), preserves exact Phase 1–3 walk sequence `walk1 -> idle -> walk2 -> idle`.
 * - For 3×3 (9 frames), emits exact tags: `idle` loop (0..0), `walk` loop (1..4),
 *   `jump` one-shot (5..7), `action` one-shot (8..8).
 * - For 4×4 (16 frames), emits exact tags: `idle` loop (0..1), `walk` loop (2..5),
 *   `run` loop (6..9), `jump` one-shot (10..12), `hurt` one-shot (13..13),
 *   `action` one-shot (14..14), `victory` one-shot (15..15).
 * - Cleanly omits any animation/tag whose contributing frames are all disabled
 *   (never emitting empty arrays or inverted `from > to` ranges).
 */
export function resolveExportPlan(
  frames: readonly SpriteFrameItem[],
  actionLabel?: string,
): ExportAnimationPlan {
  const extendedGrid = detectExtendedGridSize(frames);
  const actionKey = slugifyActionKey(actionLabel);
  const enabledRaw = frames.filter((f) => f.enabled);
  const usedKeys = new Set<string>();
  const usedSubIds = new Set<string>();

  const enabledFrames: ExportFrameDescriptor[] = enabledRaw.map(
    (item, exportIndex) => {
      const baseKey = getBaseExportKey(item, actionKey, extendedGrid);
      let exportKey = baseKey;
      if (usedKeys.has(exportKey)) {
        let suffix = 2;
        while (usedKeys.has(`${baseKey}_${suffix}`)) suffix += 1;
        exportKey = `${baseKey}_${suffix}`;
      }
      usedKeys.add(exportKey);

      return {
        item,
        exportIndex,
        exportKey,
        godotSubId: getGodotSubId(item, usedSubIds, extendedGrid),
      };
    },
  );

  if (extendedGrid === 3 || extendedGrid === 4) {
    const animations: ExportAnimationEntry[] = [];
    const pushIfNonEmpty = (
      name: string,
      loop: boolean,
      matched: ExportFrameDescriptor[],
    ) => {
      if (matched.length > 0) {
        animations.push({ name, loop, frames: matched });
      }
    };

    const idleFrames = enabledFrames.filter((d) => d.item.role === 'idle');
    const walkFrames = enabledFrames.filter(
      (d) =>
        d.item.role === 'walk' ||
        d.item.role === 'walk1' ||
        d.item.role === 'walk2',
    );
    const runFrames = enabledFrames.filter((d) => d.item.role === 'run');
    const jumpFrames = enabledFrames.filter(
      (d) =>
        d.item.role === 'jump' ||
        d.item.role === 'fall' ||
        d.item.role === 'land',
    );
    const hurtFrames = enabledFrames.filter((d) => d.item.role === 'hurt');
    const actionFrames = enabledFrames.filter((d) => d.item.role === 'action');
    const victoryFrames = enabledFrames.filter(
      (d) => d.item.role === 'victory',
    );

    pushIfNonEmpty('idle', true, idleFrames);
    pushIfNonEmpty('walk', true, walkFrames);
    if (extendedGrid === 4) {
      pushIfNonEmpty('run', true, runFrames);
    }
    pushIfNonEmpty('jump', false, jumpFrames);
    if (extendedGrid === 4) {
      pushIfNonEmpty('hurt', false, hurtFrames);
    }
    pushIfNonEmpty('action', false, actionFrames);
    if (extendedGrid === 4) {
      pushIfNonEmpty('victory', false, victoryFrames);
    }

    return {
      enabledFrames,
      animations,
    };
  }

  const byRole = (role: SpriteFrameRole) =>
    enabledFrames.filter((d) => d.item.role === role);

  const idleList = byRole('idle');
  const walk1List = byRole('walk1');
  const walk2List = byRole('walk2');
  const actionList = byRole('action');
  const customList = byRole('custom');

  const animations: ExportAnimationEntry[] = [];

  if (idleList.length > 0) {
    animations.push({
      name: 'idle',
      loop: true,
      frames: idleList,
    });
  }

  // Walk cycle: requires at least one walk frame (`walk1` or `walk2`) to exist.
  // If both walk1 and walk2 are disabled, omit the `walk` tag cleanly.
  const idleRef = idleList[0] ?? null;
  const walk1Ref = walk1List[0] ?? null;
  const walk2Ref = walk2List[0] ?? null;
  const walkSeq: ExportFrameDescriptor[] = [];

  if (walk1Ref && walk2Ref) {
    if (idleRef) {
      walkSeq.push(walk1Ref, idleRef, walk2Ref, idleRef);
    } else {
      walkSeq.push(walk1Ref, walk2Ref);
    }
  } else if (walk1Ref) {
    walkSeq.push(walk1Ref);
    if (idleRef) walkSeq.push(idleRef);
  } else if (walk2Ref) {
    walkSeq.push(walk2Ref);
    if (idleRef) walkSeq.push(idleRef);
  }

  // Include any additional multi-frame walk1/walk2 entries for N-frame future stores
  for (const extra of [...walk1List.slice(1), ...walk2List.slice(1)]) {
    walkSeq.push(extra);
  }

  if (walkSeq.length > 0) {
    animations.push({
      name: 'walk',
      loop: true,
      frames: walkSeq,
    });
  }

  if (actionList.length > 0) {
    animations.push({
      name: actionKey,
      loop: false,
      frames: actionList,
    });
  }

  if (customList.length > 0) {
    animations.push({
      name: 'custom',
      loop: true,
      frames: customList,
    });
  }

  return {
    enabledFrames,
    animations,
  };
}

/**
 * Resolves rich playback sequences for TestStageEngine across 2×2, 3×3, and 4×4 grids
 * using only enabled loaded frames, with safe fallbacks when frames are disabled.
 */
export function resolveStagePlaybackFrames(
  frames: readonly SpriteFrameItem[],
): {
  enabled: SpriteFrameItem[];
  idleFrame: SpriteFrameItem | null;
  idleCycle: SpriteFrameItem[];
  actionFrame: SpriteFrameItem | null;
  walkCycle: SpriteFrameItem[];
  runCycle: SpriteFrameItem[];
  jumpFrame: SpriteFrameItem | null;
  fallFrame: SpriteFrameItem | null;
  landFrame: SpriteFrameItem | null;
  hurtFrame: SpriteFrameItem | null;
  victoryFrame: SpriteFrameItem | null;
  hasDistinctWalkFrames: boolean;
  hasRunFrames: boolean;
  hasJumpArc: boolean;
  hasHurtFrame: boolean;
  hasVictoryFrame: boolean;
} {
  const enabled = getEnabledLoadedFrames(frames);
  if (enabled.length === 0) {
    return {
      enabled: [],
      idleFrame: null,
      idleCycle: [],
      actionFrame: null,
      walkCycle: [],
      runCycle: [],
      jumpFrame: null,
      fallFrame: null,
      landFrame: null,
      hurtFrame: null,
      victoryFrame: null,
      hasDistinctWalkFrames: false,
      hasRunFrames: false,
      hasJumpArc: false,
      hasHurtFrame: false,
      hasVictoryFrame: false,
    };
  }

  const idleMatches = enabled.filter((f) => f.role === 'idle');
  const idleMatch = idleMatches[0] ?? null;
  const extendedWalkMatches = enabled.filter((f) => f.role === 'walk');
  const walk1Match = enabled.find((f) => f.role === 'walk1') ?? null;
  const walk2Match = enabled.find((f) => f.role === 'walk2') ?? null;
  const runMatches = enabled.filter((f) => f.role === 'run');
  const jumpMatch = enabled.find((f) => f.role === 'jump') ?? null;
  const fallMatch = enabled.find((f) => f.role === 'fall') ?? null;
  const landMatch = enabled.find((f) => f.role === 'land') ?? null;
  const hurtMatch = enabled.find((f) => f.role === 'hurt') ?? null;
  const victoryMatch = enabled.find((f) => f.role === 'victory') ?? null;
  const actionMatch = enabled.find((f) => f.role === 'action') ?? null;

  const idleFrame = idleMatch ?? enabled[0];
  const idleCycle = idleMatches.length > 0 ? idleMatches : [idleFrame];
  const actionFrame = actionMatch ?? jumpMatch ?? idleFrame;

  const walkCycle: SpriteFrameItem[] = [];
  if (extendedWalkMatches.length > 0) {
    walkCycle.push(...extendedWalkMatches);
  } else if (walk1Match && walk2Match) {
    if (idleMatch) {
      walkCycle.push(walk1Match, idleMatch, walk2Match, idleMatch);
    } else {
      walkCycle.push(walk1Match, walk2Match);
    }
  } else if (walk1Match) {
    walkCycle.push(walk1Match);
    if (idleMatch) walkCycle.push(idleMatch);
  } else if (walk2Match) {
    walkCycle.push(walk2Match);
    if (idleMatch) walkCycle.push(idleMatch);
  } else {
    walkCycle.push(idleFrame);
  }

  // Append any additional enabled custom frames for N-frame future stores
  const customFrames = enabled.filter((f) => f.role === 'custom');
  if (
    customFrames.length > 0 &&
    extendedWalkMatches.length === 0 &&
    !walk1Match &&
    !walk2Match
  ) {
    walkCycle.length = 0;
    walkCycle.push(...enabled);
  }

  const runCycle = runMatches.length > 0 ? runMatches : walkCycle;

  return {
    enabled,
    idleFrame,
    idleCycle,
    actionFrame,
    walkCycle,
    runCycle,
    jumpFrame: jumpMatch,
    fallFrame: fallMatch,
    landFrame: landMatch,
    hurtFrame: hurtMatch,
    victoryFrame: victoryMatch,
    hasDistinctWalkFrames: Boolean(
      extendedWalkMatches.length > 0 ||
        walk1Match ||
        walk2Match ||
        customFrames.length > 0,
    ),
    hasRunFrames: runMatches.length > 0,
    hasJumpArc: Boolean(jumpMatch || fallMatch || landMatch),
    hasHurtFrame: Boolean(hurtMatch),
    hasVictoryFrame: Boolean(victoryMatch),
  };
}

export const MAX_FRAME_OFFSET_PX = 32;
export const MAX_FRAME_HISTORY_STEPS = 30;

export function clampFrameOffset(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(
    -MAX_FRAME_OFFSET_PX,
    Math.min(MAX_FRAME_OFFSET_PX, Math.round(value)),
  );
}

/**
 * Nudges a single frame's integer alignment offset by (dx, dy) pixels.
 */
export function nudgeFrameOffset(
  frames: readonly SpriteFrameItem[],
  frameId: string,
  dx: number,
  dy: number,
): SpriteFrameItem[] {
  return frames.map((item) => {
    if (item.id !== frameId) return item;
    const nextX = clampFrameOffset((item.offsetX ?? 0) + dx);
    const nextY = clampFrameOffset((item.offsetY ?? 0) + dy);
    if (nextX === (item.offsetX ?? 0) && nextY === (item.offsetY ?? 0)) {
      return item;
    }
    return {
      ...item,
      offsetX: nextX,
      offsetY: nextY,
    };
  });
}

/**
 * Resets a single frame's alignment offset back to (0, 0).
 */
export function resetFrameOffset(
  frames: readonly SpriteFrameItem[],
  frameId: string,
): SpriteFrameItem[] {
  return frames.map((item) => {
    if (item.id !== frameId) return item;
    if ((item.offsetX ?? 0) === 0 && (item.offsetY ?? 0) === 0) return item;
    return {
      ...item,
      offsetX: 0,
      offsetY: 0,
    };
  });
}

export interface FrameEditSnapshot {
  enabledById: Record<string, boolean>;
  offsetsById: Record<string, { x: number; y: number }>;
  manualEditsById: Record<string, ImageData | null>;
}

export interface FrameHistoryState {
  past: FrameEditSnapshot[];
  future: FrameEditSnapshot[];
}

export const EMPTY_FRAME_HISTORY: FrameHistoryState = {
  past: [],
  future: [],
};

function cloneOptionalImageData(img: ImageData | null | undefined): ImageData | null {
  if (!img) return null;
  const copy = new Uint8ClampedArray(img.data);
  if (typeof ImageData !== 'undefined') {
    return new ImageData(copy, img.width, img.height);
  }
  return {
    data: copy,
    width: img.width,
    height: img.height,
    colorSpace: 'srgb',
  } as ImageData;
}

export function captureFrameEditSnapshot(
  frames: readonly SpriteFrameItem[],
): FrameEditSnapshot {
  const enabledById: Record<string, boolean> = {};
  const offsetsById: Record<string, { x: number; y: number }> = {};
  const manualEditsById: Record<string, ImageData | null> = {};

  for (const item of frames) {
    enabledById[item.id] = item.enabled;
    offsetsById[item.id] = {
      x: item.offsetX ?? 0,
      y: item.offsetY ?? 0,
    };
    manualEditsById[item.id] = cloneOptionalImageData(item.manualEdit);
  }

  return { enabledById, offsetsById, manualEditsById };
}

export function applyFrameEditSnapshot(
  frames: readonly SpriteFrameItem[],
  snapshot: FrameEditSnapshot,
): SpriteFrameItem[] {
  const next = frames.map((item) => {
    const enabled =
      item.id in snapshot.enabledById
        ? snapshot.enabledById[item.id]
        : item.enabled;
    const offset = snapshot.offsetsById[item.id];
    const manualEdit =
      item.id in snapshot.manualEditsById
        ? cloneOptionalImageData(snapshot.manualEditsById[item.id])
        : item.manualEdit ?? null;

    return {
      ...item,
      enabled,
      offsetX: offset ? clampFrameOffset(offset.x) : item.offsetX ?? 0,
      offsetY: offset ? clampFrameOffset(offset.y) : item.offsetY ?? 0,
      manualEdit,
    };
  });

  if (next.length > 0 && !next.some((f) => f.enabled)) {
    next[0] = { ...next[0], enabled: true };
  }
  return next;
}

export function pushFrameHistory(
  history: FrameHistoryState,
  snapshot: FrameEditSnapshot,
  maxSteps: number = MAX_FRAME_HISTORY_STEPS,
): FrameHistoryState {
  const nextPast = [...history.past, snapshot];
  const trimmed =
    nextPast.length > maxSteps
      ? nextPast.slice(nextPast.length - maxSteps)
      : nextPast;
  return {
    past: trimmed,
    future: [],
  };
}

export function undoFrameHistory(
  frames: readonly SpriteFrameItem[],
  history: FrameHistoryState,
): { frames: SpriteFrameItem[]; history: FrameHistoryState } | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  const current = captureFrameEditSnapshot(frames);
  return {
    frames: applyFrameEditSnapshot(frames, previous),
    history: {
      past: history.past.slice(0, -1),
      future: [current, ...history.future].slice(0, MAX_FRAME_HISTORY_STEPS),
    },
  };
}

export function redoFrameHistory(
  frames: readonly SpriteFrameItem[],
  history: FrameHistoryState,
): { frames: SpriteFrameItem[]; history: FrameHistoryState } | null {
  if (history.future.length === 0) return null;
  const nextSnap = history.future[0];
  const current = captureFrameEditSnapshot(frames);
  return {
    frames: applyFrameEditSnapshot(frames, nextSnap),
    history: {
      past: [...history.past, current].slice(-MAX_FRAME_HISTORY_STEPS),
      future: history.future.slice(1),
    },
  };
}

/**
 * GIF frame order (audit P1-10): the walk cycle from the export plan
 * (2x2: walk1 -> idle -> walk2 -> idle, duplicated idle included), not raw
 * store order. Falls back to enabled store order when there is no walk
 * animation with at least 2 frames.
 */
export function resolveGifFrameOrder(
  frames: readonly SpriteFrameItem[],
  actionLabel?: string,
): SpriteFrameItem[] {
  const plan = resolveExportPlan(frames, actionLabel);
  const walk = plan.animations.find((a) => a.name === 'walk');
  if (walk && walk.frames.length >= 2) {
    return walk.frames.map((d) => d.item);
  }
  return plan.enabledFrames.map((d) => d.item);
}
