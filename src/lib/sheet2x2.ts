import type {
  GridAdherenceReport,
  GridBleedSeam,
  GridSize,
  ScaleCheckResult,
  SpriteFrameKey,
  SpriteFrameRole,
} from '../types.ts';
import { createPixelBuffer, measureImageDataBounds } from './pixelPipeline.ts';
import { formatActionDisplay } from './prompts.ts';
import { loadImageElement } from './spritePacker.ts';

export interface PoseManifestCell {
  cellIndex: number;
  col: number;
  row: number;
  key: string;
  role: SpriteFrameRole;
  grounded: boolean;
  defaultLabel: string;
  animationTag: string;
}

export interface PoseManifestCell2x2 extends PoseManifestCell {
  cellIndex: 0 | 1 | 2 | 3;
  col: 0 | 1;
  row: 0 | 1;
  key: SpriteFrameKey;
}

export interface GridAnimationSpec {
  name: string;
  loop: boolean;
  cellIndices: readonly number[];
}

export interface GridSpec {
  gridSize: GridSize;
  label: string;
  frameCount: number;
  experimental: boolean;
  rawCellPxOn1024: number;
  sheetCallCount: number;
  cellRegenCallCount: number;
  chainingCallCount: number;
  bleedWarnThreshold: number;
}

/**
 * Canonical 2×2 Pose Manifest shared across prompt generation, slicer,
 * grid-adherence QA, Frame Debugger, and Godot/Aseprite/PixiJS exporters.
 *
 *   (0,0) = idle   | (1,0) = walk1
 *   (0,1) = walk2  | (1,1) = action (default Jump)
 */
export const POSE_MANIFEST_2X2: readonly PoseManifestCell2x2[] = [
  {
    cellIndex: 0,
    col: 0,
    row: 0,
    key: 'idle',
    role: 'idle',
    grounded: true,
    defaultLabel: 'Idle',
    animationTag: 'idle',
  },
  {
    cellIndex: 1,
    col: 1,
    row: 0,
    key: 'walk1',
    role: 'walk1',
    grounded: true,
    defaultLabel: 'Walk 1',
    animationTag: 'walk',
  },
  {
    cellIndex: 2,
    col: 0,
    row: 1,
    key: 'walk2',
    role: 'walk2',
    grounded: true,
    defaultLabel: 'Walk 2',
    animationTag: 'walk',
  },
  {
    cellIndex: 3,
    col: 1,
    row: 1,
    key: 'jump',
    role: 'action',
    grounded: false,
    defaultLabel: 'Jump',
    animationTag: 'action',
  },
] as const;

/**
 * Canonical 3×3 Pose Manifest (9 frames):
 *   0: idle
 *   1–4: walk1–walk4
 *   5: jump (airborne), 6: fall (airborne), 7: land (grounded)
 *   8: action (airborne/free-text)
 */
export const POSE_MANIFEST_3X3: readonly PoseManifestCell[] = [
  { cellIndex: 0, col: 0, row: 0, key: 'idle', role: 'idle', grounded: true, defaultLabel: 'Idle', animationTag: 'idle' },
  { cellIndex: 1, col: 1, row: 0, key: 'walk1', role: 'walk', grounded: true, defaultLabel: 'Walk 1', animationTag: 'walk' },
  { cellIndex: 2, col: 2, row: 0, key: 'walk2', role: 'walk', grounded: true, defaultLabel: 'Walk 2', animationTag: 'walk' },
  { cellIndex: 3, col: 0, row: 1, key: 'walk3', role: 'walk', grounded: true, defaultLabel: 'Walk 3', animationTag: 'walk' },
  { cellIndex: 4, col: 1, row: 1, key: 'walk4', role: 'walk', grounded: true, defaultLabel: 'Walk 4', animationTag: 'walk' },
  { cellIndex: 5, col: 2, row: 1, key: 'jump', role: 'jump', grounded: false, defaultLabel: 'Jump', animationTag: 'jump' },
  { cellIndex: 6, col: 0, row: 2, key: 'fall', role: 'fall', grounded: false, defaultLabel: 'Fall', animationTag: 'jump' },
  { cellIndex: 7, col: 1, row: 2, key: 'land', role: 'land', grounded: true, defaultLabel: 'Land', animationTag: 'jump' },
  { cellIndex: 8, col: 2, row: 2, key: 'action', role: 'action', grounded: false, defaultLabel: 'Action', animationTag: 'action' },
] as const;

/**
 * Canonical 4×4 Pose Manifest (16 frames):
 *   0–1: idle1–idle2
 *   2–5: walk1–walk4
 *   6–9: run1–run4
 *   10: jump (airborne), 11: fall (airborne), 12: land (grounded)
 *   13: hurt (grounded), 14: action (airborne/free-text), 15: victory (grounded)
 */
export const POSE_MANIFEST_4X4: readonly PoseManifestCell[] = [
  { cellIndex: 0, col: 0, row: 0, key: 'idle1', role: 'idle', grounded: true, defaultLabel: 'Idle 1', animationTag: 'idle' },
  { cellIndex: 1, col: 1, row: 0, key: 'idle2', role: 'idle', grounded: true, defaultLabel: 'Idle 2', animationTag: 'idle' },
  { cellIndex: 2, col: 2, row: 0, key: 'walk1', role: 'walk', grounded: true, defaultLabel: 'Walk 1', animationTag: 'walk' },
  { cellIndex: 3, col: 3, row: 0, key: 'walk2', role: 'walk', grounded: true, defaultLabel: 'Walk 2', animationTag: 'walk' },
  { cellIndex: 4, col: 0, row: 1, key: 'walk3', role: 'walk', grounded: true, defaultLabel: 'Walk 3', animationTag: 'walk' },
  { cellIndex: 5, col: 1, row: 1, key: 'walk4', role: 'walk', grounded: true, defaultLabel: 'Walk 4', animationTag: 'walk' },
  { cellIndex: 6, col: 2, row: 1, key: 'run1', role: 'run', grounded: true, defaultLabel: 'Run 1', animationTag: 'run' },
  { cellIndex: 7, col: 3, row: 1, key: 'run2', role: 'run', grounded: true, defaultLabel: 'Run 2', animationTag: 'run' },
  { cellIndex: 8, col: 0, row: 2, key: 'run3', role: 'run', grounded: true, defaultLabel: 'Run 3', animationTag: 'run' },
  { cellIndex: 9, col: 1, row: 2, key: 'run4', role: 'run', grounded: true, defaultLabel: 'Run 4', animationTag: 'run' },
  { cellIndex: 10, col: 2, row: 2, key: 'jump', role: 'jump', grounded: false, defaultLabel: 'Jump', animationTag: 'jump' },
  { cellIndex: 11, col: 3, row: 2, key: 'fall', role: 'fall', grounded: false, defaultLabel: 'Fall', animationTag: 'jump' },
  { cellIndex: 12, col: 0, row: 3, key: 'land', role: 'land', grounded: true, defaultLabel: 'Land', animationTag: 'jump' },
  { cellIndex: 13, col: 1, row: 3, key: 'hurt', role: 'hurt', grounded: true, defaultLabel: 'Hurt', animationTag: 'hurt' },
  { cellIndex: 14, col: 2, row: 3, key: 'action', role: 'action', grounded: false, defaultLabel: 'Action', animationTag: 'action' },
  { cellIndex: 15, col: 3, row: 3, key: 'victory', role: 'victory', grounded: true, defaultLabel: 'Victory', animationTag: 'victory' },
] as const;

export const GRID_ANIMATION_SPECS: Record<GridSize, readonly GridAnimationSpec[]> = {
  2: [
    { name: 'idle', loop: true, cellIndices: [0] },
    { name: 'walk', loop: true, cellIndices: [1, 0, 2, 0] },
    { name: 'action', loop: false, cellIndices: [3] },
  ],
  3: [
    { name: 'idle', loop: true, cellIndices: [0] },
    { name: 'walk', loop: true, cellIndices: [1, 2, 3, 4] },
    { name: 'jump', loop: false, cellIndices: [5, 6, 7] },
    { name: 'action', loop: false, cellIndices: [8] },
  ],
  4: [
    { name: 'idle', loop: true, cellIndices: [0, 1] },
    { name: 'walk', loop: true, cellIndices: [2, 3, 4, 5] },
    { name: 'run', loop: true, cellIndices: [6, 7, 8, 9] },
    { name: 'jump', loop: false, cellIndices: [10, 11, 12] },
    { name: 'hurt', loop: false, cellIndices: [13] },
    { name: 'action', loop: false, cellIndices: [14] },
    { name: 'victory', loop: false, cellIndices: [15] },
  ],
};

export const SHEET_2X2_CALL_COUNT = 1;
export const CELL_REGEN_CALL_COUNT = 1;

/**
 * Honest cost label (audit P1-2): logical calls plus worst-case billed
 * upstream attempts (server cap 3 per call, mirror of
 * MAX_UPSTREAM_ATTEMPTS in server/spriteApi.ts — keep in sync).
 */
export const MAX_UPSTREAM_ATTEMPTS_PER_CALL = 3;
export function formatCallCost(logicalCalls: number): string {
  return `${logicalCalls} call${logicalCalls === 1 ? '' : 's'} · up to ${logicalCalls * MAX_UPSTREAM_ATTEMPTS_PER_CALL} attempts`;
}

/**
 * Beat 2 frame list for the stock two-beat chaining generator (2×2).
 * Exported here so both App.tsx and UI quota badges compute the exact
 * call count (`1 + CHAINING_BEAT2_FRAMES.length` = 4 calls) from code.
 */
export const CHAINING_BEAT2_FRAMES: readonly SpriteFrameKey[] = [
  'walk1',
  'walk2',
  'jump',
] as const;

export const CHAINING_FALLBACK_CALL_COUNT = 1 + CHAINING_BEAT2_FRAMES.length;

export const GRID_SPECS: Record<GridSize, GridSpec> = {
  2: {
    gridSize: 2,
    label: '2×2',
    frameCount: POSE_MANIFEST_2X2.length,
    experimental: false,
    rawCellPxOn1024: Math.floor(1024 / 2),
    sheetCallCount: SHEET_2X2_CALL_COUNT,
    cellRegenCallCount: CELL_REGEN_CALL_COUNT,
    chainingCallCount: POSE_MANIFEST_2X2.length,
    bleedWarnThreshold: 0,
  },
  3: {
    gridSize: 3,
    label: '3×3',
    frameCount: POSE_MANIFEST_3X3.length,
    experimental: true,
    rawCellPxOn1024: Math.floor(1024 / 3),
    sheetCallCount: 1,
    cellRegenCallCount: CELL_REGEN_CALL_COUNT,
    chainingCallCount: POSE_MANIFEST_3X3.length,
    bleedWarnThreshold: 1,
  },
  4: {
    gridSize: 4,
    label: '4×4',
    frameCount: POSE_MANIFEST_4X4.length,
    experimental: true,
    rawCellPxOn1024: Math.floor(1024 / 4),
    sheetCallCount: 1,
    cellRegenCallCount: CELL_REGEN_CALL_COUNT,
    chainingCallCount: POSE_MANIFEST_4X4.length,
    bleedWarnThreshold: 1,
  },
};

export const AVAILABLE_GRID_SIZES: readonly GridSize[] = [2, 3, 4] as const;

export function getGridSpec(gridSize: GridSize): GridSpec {
  return GRID_SPECS[gridSize];
}

export function getPoseManifest(gridSize: GridSize): readonly PoseManifestCell[] {
  if (gridSize === 3) return POSE_MANIFEST_3X3;
  if (gridSize === 4) return POSE_MANIFEST_4X4;
  return POSE_MANIFEST_2X2;
}

export function getManifestCellForGrid(
  gridSize: GridSize,
  cellIndex: number,
): PoseManifestCell {
  const manifest = getPoseManifest(gridSize);
  return manifest.find((c) => c.cellIndex === cellIndex) ?? manifest[0];
}

export function getManifestCellByKeyForGrid(
  gridSize: GridSize,
  key: string,
): PoseManifestCell | undefined {
  return getPoseManifest(gridSize).find((c) => c.key === key);
}

export function getManifestCell(cellIndex: number): PoseManifestCell2x2 {
  return (
    POSE_MANIFEST_2X2.find((c) => c.cellIndex === cellIndex) ??
    POSE_MANIFEST_2X2[0]
  );
}

export function getManifestCellByKey(
  key: string,
): PoseManifestCell2x2 | undefined {
  return POSE_MANIFEST_2X2.find((c) => c.key === key);
}

export function getManifestCellLabel(
  cellIndex: number,
  actionLabel?: string,
  gridSize: GridSize = 2,
): string {
  const cell = getManifestCellForGrid(gridSize, cellIndex);
  if (cell.role === 'action') {
    return formatActionDisplay(actionLabel);
  }
  return cell.defaultLabel;
}

export function shouldWarnGridBleed(report: GridAdherenceReport): boolean {
  const threshold = getGridSpec(report.gridSize).bleedWarnThreshold;
  return report.bleedCellCount > threshold;
}

export interface IntegerAxisSegment {
  start: number;
  size: number;
}

/**
 * Exact remainder-distributed integer grid boundaries for any dimension and gridSize (2 | 3 | 4).
 * Uses `Math.floor((i * dim) / gridSize)` so:
 * - Zero cumulative floating-point drift across rows/columns
 * - Zero dropped or clipped edge pixels (`sum(sizes) === dim`, `last.start + last.size === dim`)
 * - Adjacent cells differ in width/height by at most 1px (e.g., 1024/3 → 341, 341, 342)
 * - Identical to `Math.floor(dim / 2)` split for 2×2 (e.g., 1023/2 → 511, 512)
 */
export function computeIntegerGridBoundaries(
  dim: number,
  gridSize: GridSize,
): IntegerAxisSegment[] {
  if (!Number.isInteger(dim) || dim < gridSize) {
    throw new Error(
      `Sheet dimension (${dim}) must be an integer >= gridSize (${gridSize}).`,
    );
  }
  const segments: IntegerAxisSegment[] = [];
  for (let i = 0; i < gridSize; i += 1) {
    const start = Math.floor((i * dim) / gridSize);
    const end = Math.floor(((i + 1) * dim) / gridSize);
    segments.push({ start, size: end - start });
  }
  return segments;
}

export interface SlicedCellBuffer<
  TCell extends PoseManifestCell = PoseManifestCell,
> {
  manifest: TCell;
  x: number;
  y: number;
  width: number;
  height: number;
  imageData: ImageData;
}

/**
 * Slices any N×N (`2 | 3 | 4`) sprite sheet ImageData into N² exact integer cells
 * in canonical manifest order with zero cumulative drift and zero edge clipping.
 */
export function sliceSheetGridBuffers(
  sheet: ImageData,
  gridSize: GridSize,
): SlicedCellBuffer[] {
  const { width, height, data } = sheet;
  if (width < gridSize || height < gridSize) {
    throw new Error(
      `${gridSize}×${gridSize} sheet dimensions must be at least ${gridSize}×${gridSize} (got ${width}×${height}).`,
    );
  }

  const colSpecs = computeIntegerGridBoundaries(width, gridSize);
  const rowSpecs = computeIntegerGridBoundaries(height, gridSize);
  const manifest = getPoseManifest(gridSize);

  return manifest.map((cell) => {
    const { start: startX, size: cellW } = colSpecs[cell.col];
    const { start: startY, size: cellH } = rowSpecs[cell.row];
    const out = new Uint8ClampedArray(cellW * cellH * 4);

    for (let cy = 0; cy < cellH; cy += 1) {
      const srcRowOff = ((startY + cy) * width + startX) * 4;
      const dstRowOff = cy * cellW * 4;
      out.set(data.subarray(srcRowOff, srcRowOff + cellW * 4), dstRowOff);
    }

    return {
      manifest: cell,
      x: startX,
      y: startY,
      width: cellW,
      height: cellH,
      imageData: createPixelBuffer(out, cellW, cellH),
    };
  });
}

/**
 * Slices a 2×2 sprite sheet ImageData into 4 exact integer cells in POSE_MANIFEST_2X2 order.
 */
export function sliceSheet2x2Buffers(
  sheet: ImageData,
): SlicedCellBuffer<PoseManifestCell2x2>[] {
  return sliceSheetGridBuffers(
    sheet,
    2,
  ) as SlicedCellBuffer<PoseManifestCell2x2>[];
}

const BLEED_MIN_CONTIGUOUS_PAIRS = 3;

function scanVerticalSeam(
  sheet: ImageData,
  splitX: number,
  yStart: number,
  yEnd: number,
  cellIndices: [number, number],
): GridBleedSeam {
  const { width, data } = sheet;
  const leftX = splitX - 1;
  const rightX = splitX;
  let currentRun = 0;
  let maxRun = 0;
  let totalCrossing = 0;

  for (let y = yStart; y < yEnd; y += 1) {
    const leftAlpha = data[(y * width + leftX) * 4 + 3];
    const rightAlpha = data[(y * width + rightX) * 4 + 3];
    if (leftAlpha > 0 && rightAlpha > 0) {
      currentRun += 1;
      totalCrossing += 1;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 0;
    }
  }

  return {
    orientation: 'vertical',
    cellIndices,
    maxContiguousPairs: maxRun,
    crossingPairs: totalCrossing,
  };
}

function scanHorizontalSeam(
  sheet: ImageData,
  splitY: number,
  xStart: number,
  xEnd: number,
  cellIndices: [number, number],
): GridBleedSeam {
  const { width, data } = sheet;
  const topY = splitY - 1;
  const bottomY = splitY;
  let currentRun = 0;
  let maxRun = 0;
  let totalCrossing = 0;

  for (let x = xStart; x < xEnd; x += 1) {
    const topAlpha = data[(topY * width + x) * 4 + 3];
    const bottomAlpha = data[(bottomY * width + x) * 4 + 3];
    if (topAlpha > 0 && bottomAlpha > 0) {
      currentRun += 1;
      totalCrossing += 1;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 0;
    }
  }

  return {
    orientation: 'horizontal',
    cellIndices,
    maxContiguousPairs: maxRun,
    crossingPairs: totalCrossing,
  };
}

/**
 * Evaluates N×N (`2 | 3 | 4`) grid-adherence QA (warning-only telemetry, never hard-fails QA):
 * - Bleed: >=3 contiguous pixel pairs with alpha > 0 on BOTH sides of any internal divider.
 *   Mere border touch on one side is NOT bleed.
 * - Baseline variance: bottom-edge maxY variance across grounded cells ONLY
 *   (excludes airborne jump, fall, and action cells).
 * - Occupancy variance: bounding-box area ratio variance across non-empty cells.
 */
export function analyzeGridAdherence(
  sheet: ImageData,
  gridSize: GridSize,
  preSliced?: readonly SlicedCellBuffer[],
): GridAdherenceReport {
  const cells = preSliced ?? sliceSheetGridBuffers(sheet, gridSize);
  const colSpecs = computeIntegerGridBoundaries(sheet.width, gridSize);
  const rowSpecs = computeIntegerGridBoundaries(sheet.height, gridSize);
  const spec = getGridSpec(gridSize);

  const candidateSeams: GridBleedSeam[] = [];

  // Internal vertical seams between horizontally adjacent cells
  for (let row = 0; row < gridSize; row += 1) {
    const yStart = rowSpecs[row].start;
    const yEnd = yStart + rowSpecs[row].size;
    for (let col = 0; col < gridSize - 1; col += 1) {
      const splitX = colSpecs[col + 1].start;
      const leftIdx = row * gridSize + col;
      const rightIdx = row * gridSize + (col + 1);
      candidateSeams.push(
        scanVerticalSeam(sheet, splitX, yStart, yEnd, [leftIdx, rightIdx]),
      );
    }
  }

  // Internal horizontal seams between vertically adjacent cells
  for (let row = 0; row < gridSize - 1; row += 1) {
    const splitY = rowSpecs[row + 1].start;
    for (let col = 0; col < gridSize; col += 1) {
      const xStart = colSpecs[col].start;
      const xEnd = xStart + colSpecs[col].size;
      const topIdx = row * gridSize + col;
      const bottomIdx = (row + 1) * gridSize + col;
      candidateSeams.push(
        scanHorizontalSeam(sheet, splitY, xStart, xEnd, [topIdx, bottomIdx]),
      );
    }
  }

  const bleedSeams = candidateSeams.filter(
    (s) => s.maxContiguousPairs >= BLEED_MIN_CONTIGUOUS_PAIRS,
  );
  const bleedSet = new Set<number>();
  for (const seam of bleedSeams) {
    bleedSet.add(seam.cellIndices[0]);
    bleedSet.add(seam.cellIndices[1]);
  }
  const bleedCellIndices = Array.from(bleedSet).sort((a, b) => a - b);

  // Measure baseline variance across grounded cells ONLY (exclude airborne jump, fall, action).
  const groundedBottoms: number[] = [];
  const occupancyRatios: number[] = [];
  const nonEmptyOccupancy: number[] = [];

  for (const cell of cells) {
    const bounds = measureImageDataBounds(cell.imageData);
    const cellArea = Math.max(1, cell.width * cell.height);
    if (bounds.opaquePixels > 0) {
      const bboxArea = bounds.width * bounds.height;
      const ratio = bboxArea / cellArea;
      occupancyRatios.push(Number(ratio.toFixed(4)));
      nonEmptyOccupancy.push(ratio);
      if (cell.manifest.grounded) {
        groundedBottoms.push(bounds.maxY);
      }
    } else {
      occupancyRatios.push(0);
    }
  }

  const baselineVariancePx =
    groundedBottoms.length >= 2
      ? Math.max(...groundedBottoms) - Math.min(...groundedBottoms)
      : 0;

  let occupancyVariance = 0;
  let occupancySpreadPct = 0;
  if (nonEmptyOccupancy.length >= 2) {
    const mean =
      nonEmptyOccupancy.reduce((acc, v) => acc + v, 0) /
      nonEmptyOccupancy.length;
    const sumSq = nonEmptyOccupancy.reduce(
      (acc, v) => acc + (v - mean) * (v - mean),
      0,
    );
    occupancyVariance = Number((sumSq / nonEmptyOccupancy.length).toFixed(5));
    const minOcc = Math.min(...nonEmptyOccupancy);
    const maxOcc = Math.max(...nonEmptyOccupancy);
    occupancySpreadPct =
      mean > 0 ? Number((((maxOcc - minOcc) / mean) * 100).toFixed(1)) : 0;
  }

  const warnings: string[] = [];
  if (bleedCellIndices.length > spec.bleedWarnThreshold) {
    warnings.push(
      `Grid bleed across internal divider in ${bleedCellIndices.length} cell${bleedCellIndices.length === 1 ? '' : 's'} — try ${spec.label} Chaining fallback (${formatCallCost(spec.chainingCallCount)}) or regenerate affected cells.`,
    );
  }
  if (baselineVariancePx > 12) {
    warnings.push(
      `Raw ${spec.label} grounded baseline variance is ${baselineVariancePx}px across grounded cells (bottom-center pivot alignment corrects this on export).`,
    );
  }
  if (occupancySpreadPct > 45) {
    warnings.push(
      `Cell occupancy spread is ${occupancySpreadPct.toFixed(1)}% across the ${spec.label} grid.`,
    );
  }

  return {
    gridSize,
    sheetWidth: sheet.width,
    sheetHeight: sheet.height,
    bleedCellIndices,
    bleedCellCount: bleedCellIndices.length,
    bleedSeams,
    baselineVariancePx,
    occupancyVariance,
    occupancySpreadPct,
    cellOccupancyRatios: occupancyRatios,
    warnings,
  };
}

export function analyzeGridAdherence2x2(
  sheet: ImageData,
  preSliced?: readonly SlicedCellBuffer[],
): GridAdherenceReport {
  return analyzeGridAdherence(sheet, 2, preSliced);
}

/**
 * Compares a regenerated candidate cell's bounding-box height against the median
 * bounding-box height of existing sheet cells.
 * Emits a WARNING only when delta exceeds ±20% (never auto-normalizes height).
 */
export function evaluateRegenScaleCheck(
  candidate: ImageData,
  sheetCells: readonly ImageData[],
): ScaleCheckResult {
  // Compare bbox height as a fraction of frame height (audit P1-9): the
  // candidate is measured RAW (pre-normalization, e.g. 1024px) against
  // existing normalized cells (256px), so raw pixel heights are not
  // comparable — and a pre-normalized candidate would match by construction.
  const candBounds = measureImageDataBounds(candidate);
  const candidateHeightPx =
    candBounds.opaquePixels > 0 ? candBounds.height : 0;
  const candidateRatio =
    candidateHeightPx > 0 && candidate.height > 0
      ? candidateHeightPx / candidate.height
      : 0;

  const ratios = sheetCells
    .map((cell) => ({ cell, bounds: measureImageDataBounds(cell) }))
    .filter(({ bounds }) => bounds.opaquePixels > 0)
    .map(({ cell, bounds }) => bounds.height / cell.height)
    .sort((a, b) => a - b);

  if (ratios.length === 0 || candidateHeightPx === 0) {
    return {
      candidateHeightPx,
      sheetMedianHeightPx: 0,
      deltaPct: 0,
      warning:
        candidateHeightPx === 0
          ? 'Regenerated cell appears empty (0 opaque pixels).'
          : null,
    };
  }

  const mid = Math.floor(ratios.length / 2);
  const medianRatio =
    ratios.length % 2 === 1
      ? ratios[mid]
      : (ratios[mid - 1] + ratios[mid]) / 2;
  // Express the median in candidate-frame pixels for display.
  const sheetMedianHeightPx = medianRatio * candidate.height;

  const deltaPct =
    medianRatio > 0
      ? Number((((candidateRatio - medianRatio) / medianRatio) * 100).toFixed(1))
      : 0;

  const warning =
    Math.abs(deltaPct) > 20
      ? `Scale check warning: regenerated cell height (${candidateHeightPx}px of ${candidate.height}px frame) is ${deltaPct > 0 ? '+' : ''}${deltaPct}% vs. sheet median (${Math.round(sheetMedianHeightPx)}px at this frame size). Squash-and-stretch poses may vary — review with onion skin before accepting.`
      : null;

  return {
    candidateHeightPx,
    sheetMedianHeightPx,
    deltaPct,
    warning,
  };
}

function imageDataToPngBase64(imgData: ImageData): string {
  const canvas = document.createElement('canvas');
  canvas.width = imgData.width;
  canvas.height = imgData.height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.putImageData(imgData, 0, 0);
  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

/**
 * Browser helper: decodes a generated N×N PNG base64 sheet, runs grid-adherence QA,
 * and slices into N² PNG base64 cells in canonical manifest order ready for normalization.
 */
export async function decodeAndSliceSheetGrid(
  sheetBase64: string,
  gridSize: GridSize,
  sheetMimeType = 'image/png',
): Promise<{
  rawByKey: Record<string, { base64: string; mimeType: string }>;
  adherence: GridAdherenceReport;
  sheetWidth: number;
  sheetHeight: number;
}> {
  const dataUrl = `data:${sheetMimeType};base64,${sheetBase64}`;
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const sheetData = ctx.getImageData(0, 0, w, h);

  const sliced = sliceSheetGridBuffers(sheetData, gridSize);
  const adherence = analyzeGridAdherence(sheetData, gridSize, sliced);

  const rawByKey: Record<string, { base64: string; mimeType: string }> = {};
  for (const cell of sliced) {
    rawByKey[cell.manifest.key] = {
      base64: imageDataToPngBase64(cell.imageData),
      mimeType: 'image/png',
    };
  }

  return {
    rawByKey,
    adherence,
    sheetWidth: w,
    sheetHeight: h,
  };
}

export async function decodeAndSliceSheet2x2(
  sheetBase64: string,
  sheetMimeType = 'image/png',
): Promise<{
  rawByKey: Record<SpriteFrameKey, { base64: string; mimeType: string }>;
  adherence: GridAdherenceReport;
  sheetWidth: number;
  sheetHeight: number;
}> {
  const res = await decodeAndSliceSheetGrid(sheetBase64, 2, sheetMimeType);
  return {
    ...res,
    rawByKey: res.rawByKey as Record<
      SpriteFrameKey,
      { base64: string; mimeType: string }
    >,
  };
}

/**
 * Composes a compact N×N reference PNG (base64, max ~512–768px) from current normalized/processed
 * frames to pass as Image 2 during dual-reference per-cell regeneration.
 */
export async function composeCurrentSheetGridBase64(
  imagesByKey: Record<string, HTMLImageElement | string | undefined>,
  gridSize: GridSize,
  cellSize?: number,
): Promise<{ base64: string; mimeType: 'image/png' }> {
  const resolvedCellSize =
    cellSize ?? (gridSize === 2 ? 256 : gridSize === 3 ? 192 : 160);
  const canvas = document.createElement('canvas');
  canvas.width = resolvedCellSize * gridSize;
  canvas.height = resolvedCellSize * gridSize;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (const cell of getPoseManifest(gridSize)) {
    const src = imagesByKey[cell.key];
    if (!src) continue;
    const img = typeof src === 'string' ? await loadImageElement(src) : src;
    ctx.drawImage(
      img,
      cell.col * resolvedCellSize,
      cell.row * resolvedCellSize,
      resolvedCellSize,
      resolvedCellSize,
    );
  }

  const dataUrl = canvas.toDataURL('image/png');
  return {
    base64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    mimeType: 'image/png',
  };
}

export async function composeCurrentSheet2x2Base64(
  imagesByKey: Partial<Record<SpriteFrameKey, HTMLImageElement | string>>,
  cellSize = 256,
): Promise<{ base64: string; mimeType: 'image/png' }> {
  return composeCurrentSheetGridBase64(imagesByKey, 2, cellSize);
}
