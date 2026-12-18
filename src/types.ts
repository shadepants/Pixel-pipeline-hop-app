export type GameView = 'platformer' | 'isometric' | 'top-down';

export type SpriteFrameKey = 'idle' | 'walk1' | 'walk2' | 'jump';

export type StageBackdrop = 'studio' | 'checker' | 'dark';

export type ActionMotionKind = 'jump' | 'spin' | 'emote';

export type ThinkingLevel = 'minimal' | 'medium' | 'high';

export const FRAME_ORDER: readonly SpriteFrameKey[] = [
  'idle',
  'walk1',
  'walk2',
  'jump',
] as const;

export const FRAME_LABELS: Record<SpriteFrameKey, string> = {
  idle: 'Idle',
  walk1: 'Walk 1',
  walk2: 'Walk 2',
  jump: 'Jump',
};

export const VIEW_LABELS: Record<GameView, string> = {
  platformer: 'Platformer',
  isometric: 'Isometric',
  'top-down': 'Top-down',
};

export interface AlphaBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  opaquePixels: number;
  totalPixels: number;
  transparentRatio: number;
}

export type StageRenderMode = 'sprite' | 'lit' | 'normals' | 'alpha';

export type PixelResolution = 16 | 24 | 32 | 48 | 64 | 256;

export type GridRecoveryMethod =
  | 'shared-mesh'
  | 'structure-vote'
  | 'outline-expand'
  | 'nearest-snap';

export type DitherMode = 'none' | 'bayer2' | 'bayer4';

export type OutlineMode = 'none' | 'ink' | 'tinted';

export type PalettePresetId =
  | 'auto'
  | 'none'
  | 'cascade-16'
  | 'pico-8'
  | 'sweetie-16'
  | 'endesga-32'
  | 'gameboy-4'
  | 'snes-24'
  | 'custom';

export type GridSize = 2 | 3 | 4;

export type SpriteFrameRole =
  | 'idle'
  | 'walk1'
  | 'walk2'
  | 'walk'
  | 'run'
  | 'jump'
  | 'fall'
  | 'land'
  | 'hurt'
  | 'victory'
  | 'action'
  | 'custom';

export type StageWorkspaceTab = 'stage' | 'debugger' | 'pixel-studio';

export type OnionSkinMode = 'off' | 'prev' | 'prev-next';

export interface PixelPipelineConfig {
  enabled: boolean;
  resolution: PixelResolution;
  recoveryMethod: GridRecoveryMethod;
  binaryAlpha: boolean;
  alphaThreshold: number;
  pivotNormalize: boolean;
  cleanOrphans: boolean;
  chromaKeyEnabled: boolean;
  chromaKeyHex: string;
  chromaKeyTolerance: number;
  paletteId: PalettePresetId;
  autoColorCount: number;
  customPaletteHex: string[];
  ditherMode: DitherMode;
  ditherStrength: number;
  outlineMode: OutlineMode;
  normalsEnabled: boolean;
  normalBevel: number;
  normalDetail: number;
  normalInvertY: boolean;
}

export const DEFAULT_PIPELINE_CONFIG: PixelPipelineConfig = {
  enabled: false,
  resolution: 32,
  recoveryMethod: 'shared-mesh',
  binaryAlpha: true,
  alphaThreshold: 128,
  pivotNormalize: true,
  cleanOrphans: true,
  chromaKeyEnabled: false,
  chromaKeyHex: '#FF00FF',
  chromaKeyTolerance: 28,
  paletteId: 'auto',
  autoColorCount: 16,
  customPaletteHex: [
    '#1A1C2C',
    '#5D275D',
    '#B13E53',
    '#EF7D57',
    '#FFCD75',
    '#A7F070',
    '#38B764',
    '#257179',
    '#29366F',
    '#3B5DC9',
    '#41A6F6',
    '#73EFF7',
    '#F4F4F4',
    '#94B0C2',
    '#566C86',
    '#333C57',
  ],
  ditherMode: 'none',
  ditherStrength: 0.35,
  outlineMode: 'none',
  normalsEnabled: true,
  normalBevel: 0.72,
  normalDetail: 0.45,
  normalInvertY: false,
};

export interface PipelineQaReport {
  status: 'pass' | 'warn' | 'fail' | 'raw' | 'error';
  resolution: number;
  frameCount: number;
  uniqueColors: number;
  fringePixels: number;
  totalOpaqueOrFringePixels: number;
  fringePercent: number;
  footJitterPx: number;
  paletteCap: number | null;
  emptyFrames: string[];
  borderTransparentRatio: number;
  failedConditions: string[];
  warnings: string[];
  activePalette: string[];
  /** Full locked palette hexes from config/pipeline (not top-64 QA sample). */
  lockedPalette?: string[];
  errorMessage?: string;
}

export interface SpriteFrameRawData {
  base64: string;
  mimeType: string;
  width?: number;
  height?: number;
  imageData?: ImageData | null;
}

export interface SpriteFrameImageLayer {
  url: string;
  width: number;
  height: number;
  image?: HTMLImageElement | null;
  imageData?: ImageData | null;
  isPixelArt?: boolean;
}

export interface SpriteFrameItem {
  id: string;
  index: number;
  key: SpriteFrameKey | string;
  role: SpriteFrameRole;
  label: string;
  enabled: boolean;
  gridSize?: GridSize;
  grounded?: boolean;
  raw?: SpriteFrameRawData | null;
  normalized?: SpriteFrameImageLayer | null;
  processed?: SpriteFrameImageLayer | null;
  normal?: SpriteFrameImageLayer | null;
  alpha?: SpriteFrameImageLayer | null;
  bounds?: AlphaBounds;
  manualEdit?: ImageData | null;
  offsetX?: number;
  offsetY?: number;
}

export interface SpriteFrameAsset {
  key: SpriteFrameKey;
  url: string;
  rawBase64?: string;
  rawMimeType?: string;
  width: number;
  height: number;
  bounds?: AlphaBounds;
  image?: HTMLImageElement | null;
  normalUrl?: string;
  normalImage?: HTMLImageElement | null;
  alphaMaskUrl?: string;
  alphaMaskImage?: HTMLImageElement | null;
  isPixelArt?: boolean;
}

export type SpriteSet = Partial<Record<SpriteFrameKey, SpriteFrameAsset>>;

export type GenerationMode = 'sheet-2x2' | 'chaining';

export type ApiGenerationMode = 'frame' | 'sheet' | 'cell';

export interface GridBleedSeam {
  orientation: 'vertical' | 'horizontal';
  cellIndices: [number, number];
  maxContiguousPairs: number;
  crossingPairs: number;
}

export interface GridAdherenceReport {
  gridSize: GridSize;
  sheetWidth: number;
  sheetHeight: number;
  bleedCellIndices: number[];
  bleedCellCount: number;
  bleedSeams: GridBleedSeam[];
  baselineVariancePx: number;
  occupancyVariance: number;
  occupancySpreadPct: number;
  cellOccupancyRatios: number[];
  warnings: string[];
}

export interface ScaleCheckResult {
  candidateHeightPx: number;
  sheetMedianHeightPx: number;
  deltaPct: number;
  warning: string | null;
}

export interface PendingCellRegen {
  frameId: string;
  gridSize: GridSize;
  cellIndex: number;
  frameKey: string;
  rawBase64: string;
  rawMimeType: string;
  normalizedUrl: string;
  normalizedImage: HTMLImageElement;
  normalizedImageData: ImageData;
  previewUrl: string;
  previewImage: HTMLImageElement;
  previewImageData: ImageData;
  isPixelArt: boolean;
  scaleCheck: ScaleCheckResult;
  lockedPaletteHex: string[];
}

export interface SourceInput {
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

export interface ExamplePack {
  id: string;
  name: string;
  view: GameView;
  paths: {
    source: string;
    idle: string;
    walk1: string;
    walk2: string;
    jump: string;
    sheet: string;
    atlas: string;
  };
}

export interface AtlasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AtlasFrameEntry {
  frame: AtlasRect;
  rotated: boolean;
  trimmed: boolean;
  spriteSourceSize: AtlasRect;
  sourceSize: { w: number; h: number };
  anchor: { x: number; y: number };
  pivot: { x: number; y: number };
}

export interface SpriteAtlasMetadata {
  meta: {
    app: string;
    version: string;
    model: string;
    view: GameView;
    character: string;
    action: string;
    image: string;
    format: string;
    size: { w: number; h: number };
    frameSize: { w: number; h: number };
    scale: string;
    frameRate?: number;
  };
  frames: Record<string, AtlasFrameEntry>;
  animations: Record<string, string[]>;
}
