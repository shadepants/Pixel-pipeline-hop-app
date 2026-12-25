import type {
  GameView,
  GenerationMode,
  GridSize,
  PixelPipelineConfig,
  SourceInput,
  SpriteFrameItem,
  SpriteFrameRole,
} from '../types.ts';
import type { ExportScale } from './engineExporters.ts';
import { clampFps, clampFrameOffset } from './frameStore.ts';
import { imageDataToDataUrl } from './pixelPipeline.ts';
import { loadImageElement } from './spritePacker.ts';

export const LIBRARY_DB_NAME = 'sprite-hop-library';
export const LIBRARY_DB_VERSION = 1;
export const LIBRARY_STORE_NAME = 'projects';
export const MAX_SAVED_PROJECTS = 40;

export interface SerializedSpriteFrame {
  id: string;
  index: number;
  key: string;
  role: SpriteFrameRole;
  label: string;
  enabled: boolean;
  gridSize?: GridSize;
  grounded?: boolean;
  offsetX: number;
  offsetY: number;
  rawBase64?: string;
  rawMimeType?: string;
  normalizedUrl: string;
  width: number;
  height: number;
  manualEditDataUrl?: string | null;
}

export interface SerializedSourceInput {
  name: string;
  previewUrl: string;
  base64?: string;
  mimeType: string;
  exampleId?: string;
  originalPreviewUrl?: string;
  originalBase64?: string;
  originalMimeType?: string;
  hasInputEdits?: boolean;
}

export interface SavedSpriteProject {
  id: string;
  name: string;
  savedAt: number;
  view: GameView;
  gridSize: GridSize;
  actionLabel: string;
  fps: number;
  exportScale: ExportScale;
  generationMode: GenerationMode;
  thumbnailDataUrl: string;
  frameCount: number;
  enabledFrameCount: number;
  source: SerializedSourceInput;
  pipelineConfig: PixelPipelineConfig;
  frames: SerializedSpriteFrame[];
}

export interface ProjectStorageAdapter {
  list(): Promise<SavedSpriteProject[]>;
  get(id: string): Promise<SavedSpriteProject | null>;
  put(project: SavedSpriteProject): Promise<void>;
  remove(id: string): Promise<void>;
}

/**
 * Pure in-memory storage adapter used for automated tests and environments
 * without IndexedDB (e.g., Node.js test runner or private-browsing fallback).
 */
export function createMemoryProjectStorage(): ProjectStorageAdapter {
  const map = new Map<string, SavedSpriteProject>();
  return {
    async list() {
      return [...map.values()].sort((a, b) => b.savedAt - a.savedAt);
    },
    async get(id: string) {
      return map.get(id) ?? null;
    },
    async put(project: SavedSpriteProject) {
      map.set(project.id, structuredClone(project));
    },
    async remove(id: string) {
      map.delete(id);
    },
  };
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return (
    candidate.name === 'QuotaExceededError' ||
    candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    candidate.code === 22
  );
}

const QUOTA_EXCEEDED_MESSAGE =
  'Browser storage quota exceeded. Delete older saved projects in the Library drawer and try again.';

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const req = indexedDB.open(LIBRARY_DB_NAME, LIBRARY_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LIBRARY_STORE_NAME)) {
        const store = db.createObjectStore(LIBRARY_STORE_NAME, {
          keyPath: 'id',
        });
        store.createIndex('savedAt', 'savedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Could not open IndexedDB library.'));
  });
}

/**
 * Native browser IndexedDB storage adapter (zero external dependencies)
 * with lazy shared connection reuse and automatic recovery on close/upgrade.
 */
export function createIndexedDbProjectStorage(): ProjectStorageAdapter {
  let dbPromise: Promise<IDBDatabase> | null = null;

  const getDb = (): Promise<IDBDatabase> => {
    if (!dbPromise) {
      dbPromise = openLibraryDb()
        .then((db) => {
          db.onclose = () => {
            dbPromise = null;
          };
          db.onversionchange = () => {
            dbPromise = null;
            db.close();
          };
          return db;
        })
        .catch((err) => {
          dbPromise = null;
          throw err;
        });
    }
    return dbPromise;
  };

  async function withDb<T>(operation: (db: IDBDatabase) => Promise<T>): Promise<T> {
    try {
      const db = await getDb();
      return await operation(db);
    } catch (err) {
      if (
        err &&
        typeof err === 'object' &&
        (err as { name?: unknown }).name === 'InvalidStateError'
      ) {
        dbPromise = null;
        const db = await getDb();
        return await operation(db);
      }
      throw err;
    }
  }

  return {
    list() {
      return withDb(
        (db) =>
          new Promise<SavedSpriteProject[]>((resolve, reject) => {
            const tx = db.transaction(LIBRARY_STORE_NAME, 'readonly');
            const store = tx.objectStore(LIBRARY_STORE_NAME);
            const req = store.getAll();
            req.onsuccess = () => {
              const rows = (req.result as SavedSpriteProject[]) ?? [];
              rows.sort((a, b) => b.savedAt - a.savedAt);
              resolve(rows);
            };
            req.onerror = () =>
              reject(req.error ?? new Error('Failed to read saved projects.'));
          }),
      );
    },

    get(id: string) {
      return withDb(
        (db) =>
          new Promise<SavedSpriteProject | null>((resolve, reject) => {
            const tx = db.transaction(LIBRARY_STORE_NAME, 'readonly');
            const store = tx.objectStore(LIBRARY_STORE_NAME);
            const req = store.get(id);
            req.onsuccess = () =>
              resolve((req.result as SavedSpriteProject | undefined) ?? null);
            req.onerror = () =>
              reject(req.error ?? new Error('Failed to load project.'));
          }),
      );
    },

    put(project: SavedSpriteProject) {
      return withDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(LIBRARY_STORE_NAME, 'readwrite');
            const store = tx.objectStore(LIBRARY_STORE_NAME);
            const req = store.put(project);
            const fail = (err: unknown) => {
              if (isQuotaExceededError(err)) {
                reject(new Error(QUOTA_EXCEEDED_MESSAGE));
                return;
              }
              reject(err ?? new Error('Failed to save project to IndexedDB.'));
            };
            req.onerror = () => fail(req.error ?? tx.error);
            tx.oncomplete = () => resolve();
            tx.onerror = () => fail(tx.error ?? req.error);
            tx.onabort = () => fail(tx.error ?? req.error);
          }),
      );
    },

    remove(id: string) {
      return withDb(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(LIBRARY_STORE_NAME, 'readwrite');
            const store = tx.objectStore(LIBRARY_STORE_NAME);
            store.delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () =>
              reject(tx.error ?? new Error('Failed to delete saved project.'));
          }),
      );
    },
  };
}

export function generateProjectId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `proj_${Date.now().toString(36)}_${rand}`;
}

/**
 * Serializes live workspace state into a compact, self-contained SavedSpriteProject
 * record suitable for IndexedDB storage.
 */
export function serializeWorkspaceToProject(input: {
  id?: string;
  name?: string;
  savedAt?: number;
  source: SourceInput;
  view: GameView;
  gridSize: GridSize;
  actionLabel: string;
  fps: number;
  exportScale: ExportScale;
  generationMode: GenerationMode;
  pipelineConfig: PixelPipelineConfig;
  frames: readonly SpriteFrameItem[];
  serializeImageData?: (img: ImageData) => string;
}): SavedSpriteProject {
  const encodeImageData = input.serializeImageData ?? imageDataToDataUrl;

  const serializedFrames: SerializedSpriteFrame[] = input.frames.map(
    (item, idx) => {
      let manualEditDataUrl: string | null = null;
      if (item.manualEdit) {
        try {
          manualEditDataUrl = encodeImageData(item.manualEdit);
        } catch {
          manualEditDataUrl = null;
        }
      }

      const normalizedUrl =
        item.normalized?.url ??
        (item.raw?.base64
          ? `data:${item.raw.mimeType || 'image/png'};base64,${item.raw.base64}`
          : '');

      return {
        id: item.id,
        index: idx,
        key: String(item.key),
        role: item.role,
        label: item.label,
        enabled: item.enabled,
        gridSize: item.gridSize ?? input.gridSize,
        grounded: item.grounded,
        offsetX: clampFrameOffset(item.offsetX ?? 0),
        offsetY: clampFrameOffset(item.offsetY ?? 0),
        rawBase64: item.raw?.base64,
        rawMimeType: item.raw?.mimeType,
        normalizedUrl,
        width: item.normalized?.width ?? 256,
        height: item.normalized?.height ?? 256,
        manualEditDataUrl,
      };
    },
  );

  // Pick a crisp thumbnail from the first enabled frame (or source preview)
  const firstVisible =
    input.frames.find((f) => f.enabled && (f.processed?.url || f.normalized?.url)) ??
    input.frames.find((f) => f.processed?.url || f.normalized?.url);

  const safeSourcePreview =
    input.source.base64 && !input.source.previewUrl.startsWith('data:')
      ? `data:${input.source.mimeType || 'image/png'};base64,${input.source.base64}`
      : input.source.previewUrl;

  const safeOriginalPreview =
    input.source.originalBase64 &&
    input.source.originalPreviewUrl &&
    !input.source.originalPreviewUrl.startsWith('data:')
      ? `data:${input.source.originalMimeType || 'image/png'};base64,${input.source.originalBase64}`
      : input.source.originalPreviewUrl;

  const thumbnailDataUrl =
    firstVisible?.processed?.url ||
    firstVisible?.normalized?.url ||
    safeSourcePreview;

  const enabledCount = serializedFrames.filter((f) => f.enabled).length;
  const cleanName = (input.name || input.source.name || 'Untitled Sprite').trim();

  return {
    id: input.id || generateProjectId(),
    name: cleanName || 'Untitled Sprite',
    savedAt: input.savedAt ?? Date.now(),
    view: input.view,
    gridSize: input.gridSize,
    actionLabel: input.actionLabel,
    fps: clampFps(input.fps),
    exportScale: input.exportScale,
    generationMode: input.generationMode,
    thumbnailDataUrl,
    frameCount: serializedFrames.length,
    enabledFrameCount: enabledCount,
    source: {
      name: input.source.name,
      previewUrl: safeSourcePreview,
      base64: input.source.base64,
      mimeType: input.source.mimeType,
      exampleId: input.source.exampleId,
      originalPreviewUrl: safeOriginalPreview,
      originalBase64: input.source.originalBase64,
      originalMimeType: input.source.originalMimeType,
      hasInputEdits: input.source.hasInputEdits,
    },
    pipelineConfig: {
      ...input.pipelineConfig,
      customPaletteHex: [...input.pipelineConfig.customPaletteHex],
    },
    frames: serializedFrames,
  };
}

async function decodeDataUrlToImageData(url: string): Promise<ImageData | null> {
  if (!url || typeof document === 'undefined') return null;
  try {
    const img = await loadImageElement(url);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w <= 0 || h <= 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  } catch {
    return null;
  }
}

/**
 * Rehydrates a SavedSpriteProject back into live SpriteFrameItem[] + SourceInput
 * ready to mount straight into the workspace and pixel pipeline.
 */
export async function hydrateProjectToWorkspace(
  project: SavedSpriteProject,
  options?: {
    decodeManualEdit?: (dataUrl: string) => Promise<ImageData | null>;
    loadImage?: (url: string) => Promise<HTMLImageElement | null>;
  },
): Promise<{
  source: SourceInput;
  frames: SpriteFrameItem[];
  rawFrames: Record<string, { base64: string; mimeType: string } | undefined>;
}> {
  const decodeEdit = options?.decodeManualEdit ?? decodeDataUrlToImageData;
  const loadImg =
    options?.loadImage ??
    (async (url: string) => {
      if (!url || typeof Image === 'undefined') return null;
      try {
        return await loadImageElement(url);
      } catch {
        return null;
      }
    });

  const rawFrames: Record<
    string,
    { base64: string; mimeType: string } | undefined
  > = {};

  const frames: SpriteFrameItem[] = await Promise.all(
    project.frames.map(async (f, index) => {
      if (f.rawBase64) {
        rawFrames[f.key] = {
          base64: f.rawBase64,
          mimeType: f.rawMimeType ?? 'image/png',
        };
      }
      const img = f.normalizedUrl ? await loadImg(f.normalizedUrl) : null;
      const manualEdit = f.manualEditDataUrl
        ? await decodeEdit(f.manualEditDataUrl)
        : null;

      return {
        id: f.id,
        index,
        key: f.key,
        role: f.role,
        label: f.label,
        enabled: f.enabled,
        gridSize: f.gridSize ?? project.gridSize,
        grounded: f.grounded,
        offsetX: clampFrameOffset(f.offsetX ?? 0),
        offsetY: clampFrameOffset(f.offsetY ?? 0),
        raw: f.rawBase64
          ? { base64: f.rawBase64, mimeType: f.rawMimeType ?? 'image/png' }
          : null,
        normalized: f.normalizedUrl
          ? {
              url: f.normalizedUrl,
              width: img?.naturalWidth || f.width,
              height: img?.naturalHeight || f.height,
              image: img,
              isPixelArt: false,
            }
          : null,
        processed: null,
        normal: null,
        alpha: null,
        manualEdit,
      };
    }),
  );

  // Guarantee at least one enabled frame on load
  if (frames.length > 0 && !frames.some((f) => f.enabled)) {
    frames[0] = { ...frames[0], enabled: true };
  }

  const source: SourceInput = {
    name: project.source.name,
    previewUrl: project.source.previewUrl,
    base64: project.source.base64,
    mimeType: project.source.mimeType,
    exampleId: project.source.exampleId,
    originalPreviewUrl: project.source.originalPreviewUrl,
    originalBase64: project.source.originalBase64,
    originalMimeType: project.source.originalMimeType,
    hasInputEdits: project.source.hasInputEdits,
  };

  return { source, frames, rawFrames };
}

export interface ProjectLibraryService {
  listProjects(): Promise<SavedSpriteProject[]>;
  getProject(id: string): Promise<SavedSpriteProject | null>;
  saveProject(project: SavedSpriteProject): Promise<SavedSpriteProject[]>;
  deleteProject(id: string): Promise<SavedSpriteProject[]>;
}

export function createProjectLibrary(
  adapter: ProjectStorageAdapter = createIndexedDbProjectStorage(),
): ProjectLibraryService {
  return {
    async listProjects() {
      return adapter.list();
    },
    async getProject(id: string) {
      return adapter.get(id);
    },
    async saveProject(project: SavedSpriteProject) {
      await adapter.put(project);
      const all = await adapter.list();
      // Keep storage bounded to MAX_SAVED_PROJECTS most recent items
      if (all.length > MAX_SAVED_PROJECTS) {
        const overflow = all.slice(MAX_SAVED_PROJECTS);
        for (const old of overflow) {
          await adapter.remove(old.id);
        }
        return all.slice(0, MAX_SAVED_PROJECTS);
      }
      return all;
    },
    async deleteProject(id: string) {
      await adapter.remove(id);
      return adapter.list();
    },
  };
}

let defaultLibrary: ProjectLibraryService | null = null;

export function getDefaultProjectLibrary(): ProjectLibraryService {
  if (!defaultLibrary) {
    defaultLibrary = createProjectLibrary(
      typeof indexedDB !== 'undefined'
        ? createIndexedDbProjectStorage()
        : createMemoryProjectStorage(),
    );
  }
  return defaultLibrary;
}
