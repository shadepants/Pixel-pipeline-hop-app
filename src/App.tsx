import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyStateHero } from './components/EmptyStateHero.tsx';
import { ExamplesDrawer } from './components/ExamplesDrawer.tsx';
import { ExportCard } from './components/ExportCard.tsx';
import { FrameDebugger } from './components/FrameDebugger.tsx';
import { InputEditorModal } from './components/InputEditorModal.tsx';
import { LibraryDrawer } from './components/LibraryDrawer.tsx';
import { PipelineGuideDrawer } from './components/PipelineGuideDrawer.tsx';
import { PipelinePanel } from './components/PipelinePanel.tsx';
import { PipelineQaBar } from './components/PipelineQaBar.tsx';
import {
  PixelEditorModal,
  PixelStudioWorkspace,
} from './components/PixelEditorModal.tsx';
import { SketchModal } from './components/SketchModal.tsx';
import { SpriteStrip } from './components/SpriteStrip.tsx';
import { TestStage, type TestStageHandle } from './components/TestStage.tsx';
import { TopBar } from './components/TopBar.tsx';
import { UploadCard } from './components/UploadCard.tsx';
import {
  downloadAsepriteJson,
  downloadGodotTres,
  downloadPaletteGpl,
  downloadPaletteHex,
  downloadPipelineRecipe,
  downloadPipelineSheetPng,
  downloadScaledAtlasJson,
  type ExportScale,
} from './lib/engineExporters.ts';
import {
  captureFrameEditSnapshot,
  clampFps,
  clearAllManualEdits,
  createFrameItemsFromManifestAssets,
  createFrameItemsFromSpriteSet,
  DEFAULT_FPS,
  EMPTY_FRAME_HISTORY,
  getActiveFrameLayer,
  getEnabledFrames,
  hasFrameImage,
  isLegacyFrameKey,
  nudgeFrameOffset,
  pushFrameHistory,
  redoFrameHistory,
  resetFrameOffset,
  spriteSetFromFrameItems,
  toggleFrameEnabled,
  undoFrameHistory,
  updateFrameManualEdit,
  type FrameHistoryState,
} from './lib/frameStore.ts';
import { downloadAnimatedGif } from './lib/gifExporter.ts';
import {
  generateGridFrame,
  generateSheetGrid,
  generateTransparentSpriteFrame,
  NanoBananaApiError,
  regenerateSingleCell,
} from './lib/nanoBanana3.ts';
import {
  createErrorQaReport,
  createImageDataFromImage,
  ensureAlphaMasksForFrameItems,
  ensureNormalsForFrameItems,
  generateAlphaDiagnosticMask,
  imageDataToDataUrl,
  processSingleCellWithLockedPalette,
  replaceFrameItemWithLockedPalette,
  runPixelPipelineForFrames,
} from './lib/pixelPipeline.ts';
import {
  getDefaultProjectLibrary,
  hydrateProjectToWorkspace,
  serializeWorkspaceToProject,
  type SavedSpriteProject,
} from './lib/projectLibrary.ts';
import {
  DEFAULT_ACTION_LABEL,
  formatActionDisplay,
  MAX_ACTION_LENGTH,
} from './lib/prompts.ts';
import {
  AVAILABLE_GRID_SIZES,
  CELL_REGEN_CALL_COUNT,
  CHAINING_BEAT2_FRAMES,
  composeCurrentSheetGridBase64,
  decodeAndSliceSheetGrid,
  evaluateRegenScaleCheck,
  formatCallCost,
  getGridSpec,
  getManifestCellByKeyForGrid,
  getManifestCellForGrid,
  getPoseManifest,
} from './lib/sheet2x2.ts';
import {
  fetchUrlAsBase64,
  loadImageElement,
  normalizeManifestFrames,
  normalizeSpriteFrames,
  prepareUploadImage,
  stripDataUrlPrefix,
} from './lib/spritePacker.ts';
import { downloadSpriteZipBundle } from './lib/zipExporter.ts';
import {
  DEFAULT_PIPELINE_CONFIG,
  FRAME_LABELS,
  FRAME_ORDER,
  VIEW_LABELS,
  type ExamplePack,
  type GameView,
  type GenerationMode,
  type GridAdherenceReport,
  type GridRecoveryMethod,
  type GridSize,
  type OnionSkinMode,
  type PendingCellRegen,
  type PipelineQaReport,
  type PixelPipelineConfig,
  type SourceInput,
  type SpriteFrameItem,
  type SpriteFrameKey,
  type SpriteSet,
  type StageBackdrop,
  type StageRenderMode,
  type StageWorkspaceTab,
} from './types.ts';

const VIEWS: readonly GameView[] = ['platformer', 'isometric', 'top-down'];

const EMPTY_QA: PipelineQaReport = {
  status: 'raw',
  resolution: 256,
  frameCount: 0,
  uniqueColors: 0,
  fringePixels: 0,
  totalOpaqueOrFringePixels: 0,
  fringePercent: 0,
  footJitterPx: 0,
  paletteCap: null,
  emptyFrames: [],
  borderTransparentRatio: 0,
  failedConditions: [],
  warnings: [],
  activePalette: [],
};

const SLIDER_DEBOUNCE_MS = 100;

function isDebouncedConfigChange(
  prev: PixelPipelineConfig,
  next: PixelPipelineConfig,
): boolean {
  const debouncedFieldChanged =
    prev.autoColorCount !== next.autoColorCount ||
    prev.ditherStrength !== next.ditherStrength ||
    prev.alphaThreshold !== next.alphaThreshold ||
    prev.chromaKeyTolerance !== next.chromaKeyTolerance ||
    prev.normalBevel !== next.normalBevel ||
    prev.normalDetail !== next.normalDetail ||
    prev.binaryAlpha !== next.binaryAlpha ||
    prev.pivotNormalize !== next.pivotNormalize;

  if (!debouncedFieldChanged) return false;

  return (
    prev.enabled === next.enabled &&
    prev.resolution === next.resolution &&
    prev.recoveryMethod === next.recoveryMethod &&
    prev.cleanOrphans === next.cleanOrphans &&
    prev.chromaKeyEnabled === next.chromaKeyEnabled &&
    prev.chromaKeyHex === next.chromaKeyHex &&
    prev.paletteId === next.paletteId &&
    prev.customPaletteHex === next.customPaletteHex &&
    prev.ditherMode === next.ditherMode &&
    prev.outlineMode === next.outlineMode &&
    prev.normalsEnabled === next.normalsEnabled &&
    prev.normalInvertY === next.normalInvertY
  );
}

type InlineNotice = { kind: 'error'; message: string } | null;

export function App() {
  const [source, setSource] = useState<SourceInput | null>(null);
  const [view, setView] = useState<GameView>('platformer');
  const [actionInput, setActionInput] = useState<string>(DEFAULT_ACTION_LABEL);

  // Dynamic N-frame store (single source of truth for Test Stage, Frame Debugger, Pipeline, and Exports)
  const [baseFrames, setBaseFrames] = useState<SpriteFrameItem[]>([]);
  const [processedFrames, setProcessedFrames] = useState<SpriteFrameItem[]>([]);
  const [qaReport, setQaReport] = useState<PipelineQaReport>(EMPTY_QA);

  const [pipelineConfig, setPipelineConfig] = useState<PixelPipelineConfig>(
    DEFAULT_PIPELINE_CONFIG,
  );

  // Shared live workbench controls across Test Stage, Frame Debugger, and Exporters
  const [stageTab, setStageTab] = useState<StageWorkspaceTab>('stage');
  const [fps, setFps] = useState<number>(DEFAULT_FPS);
  const [onionSkinMode, setOnionSkinMode] = useState<OnionSkinMode>('off');
  const [backdrop, setBackdrop] = useState<StageBackdrop>('studio');
  const [renderMode, setRenderMode] = useState<StageRenderMode>('sprite');
  const [exportScale, setExportScale] = useState<ExportScale>(4);

  const [pendingFrames, setPendingFrames] = useState<Set<string>>(
    () => new Set(),
  );
  const [phaseLabel, setPhaseLabel] = useState<string>('');
  const [notice, setNotice] = useState<InlineNotice>(null);
  // Real billed cost of the last generation run (audit P1-2).
  const [lastGenerationCost, setLastGenerationCost] = useState<{
    logicalCalls: number;
    upstreamAttempts: number;
  } | null>(null);
  const generationCostRef = useRef({ logicalCalls: 0, upstreamAttempts: 0 });
  const beginGenerationRun = useCallback((logicalCalls: number) => {
    generationCostRef.current = { logicalCalls, upstreamAttempts: 0 };
    setLastGenerationCost({ logicalCalls, upstreamAttempts: 0 });
  }, []);
  const recordUpstreamAttempts = useCallback((attempts: number | undefined) => {
    generationCostRef.current.upstreamAttempts += attempts ?? 1;
    setLastGenerationCost({ ...generationCostRef.current });
  }, []);

  const [examplesOpen, setExamplesOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [inputEditorOpen, setInputEditorOpen] = useState(false);
  const [pixelEditorFrameId, setPixelEditorFrameId] = useState<string | null>(
    null,
  );
  const [pixelStudioFocusId, setPixelStudioFocusId] = useState<string | null>(
    null,
  );
  const [leftRailTab, setLeftRailTab] = useState<'pipeline' | 'export'>(
    'pipeline',
  );

  // Phase 5: Frame-level Undo/Redo history & local IndexedDB project library
  const [frameHistory, setFrameHistory] =
    useState<FrameHistoryState>(EMPTY_FRAME_HISTORY);
  const [savedProjects, setSavedProjects] = useState<SavedSpriteProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [saveStatusLabel, setSaveStatusLabel] = useState<string | null>(null);

  // Phase 3 & 4: Grid size (2×2 default; 3×3 & 4×4 experimental), generation mode,
  // adherence QA, dual-reference per-cell pending preview, and 429 Retry-After countdown
  const [gridSize, setGridSize] = useState<GridSize>(2);
  const [generationMode, setGenerationMode] =
    useState<GenerationMode>('sheet-2x2');
  const [gridAdherence, setGridAdherence] =
    useState<GridAdherenceReport | null>(null);
  const [pendingCellRegen, setPendingCellRegen] =
    useState<PendingCellRegen | null>(null);
  const [isRegeneratingCell, setIsRegeneratingCell] = useState(false);
  const [retryCountdownSec, setRetryCountdownSec] = useState(0);

  const rawFramesRef = useRef<
    Record<string, { base64: string; mimeType: string } | undefined>
  >({});
  const baseFramesRef = useRef<SpriteFrameItem[]>(baseFrames);
  baseFramesRef.current = baseFrames;
  const saveToastTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stripContainerRef = useRef<HTMLDivElement | null>(null);
  const stageHandleRef = useRef<TestStageHandle | null>(null);
  const pipelineRunSeqRef = useRef(0);
  const skipNextPipelinePassRef = useRef(false);
  const lastPipelineDepsRef = useRef<{
    baseFrames: SpriteFrameItem[];
    config: PixelPipelineConfig;
    actionLabel: string;
  } | null>(null);

  const isBusy = pendingFrames.size > 0 || isRegeneratingCell;
  const displayFrames =
    processedFrames.length > 0 ? processedFrames : baseFrames;
  const displaySprites = useMemo(
    () => spriteSetFromFrameItems(displayFrames),
    [displayFrames],
  );
  const enabledFrames = useMemo(
    () => getEnabledFrames(displayFrames),
    [displayFrames],
  );
  const hasAnySprite = useMemo(
    () => displayFrames.some((f) => hasFrameImage(f)),
    [displayFrames],
  );
  const hasManualEdits = useMemo(
    () => baseFrames.some((f) => Boolean(f.manualEdit)),
    [baseFrames],
  );
  const displayActionLabel = useMemo(
    () => formatActionDisplay(actionInput),
    [actionInput],
  );

  // Alpha/normals are demand-gated (audit P1-12): pipeline never encodes
  // them; the ensure-on-view effect below fills them when a view needs them.

  useEffect(() => {
    let active = true;
    void getDefaultProjectLibrary()
      .listProjects()
      .then((list) => {
        if (active) setSavedProjects(list);
      })
      .catch(() => {
        // IndexedDB may be unavailable in restricted contexts; fail softly.
      });
    return () => {
      active = false;
      abortRef.current?.abort();
      if (saveToastTimerRef.current !== null) {
        window.clearTimeout(saveToastTimerRef.current);
      }
    };
  }, []);

  // 429 Retry-After live countdown ticker (preserves all user state while cooling down)
  useEffect(() => {
    if (retryCountdownSec <= 0) return;
    const timer = window.setInterval(() => {
      setRetryCountdownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryCountdownSec > 0]);

  const applyRateLimitIfNeeded = useCallback(
    (err: unknown) => {
      if (err instanceof NanoBananaApiError) {
        if (err.attempts) recordUpstreamAttempts(err.attempts);
        if (err.status === 429) {
          const waitSec = Math.max(1, err.retryAfterSeconds ?? 15);
          setRetryCountdownSec((prev) => Math.max(prev, waitSec));
        }
      }
    },
    [recordUpstreamAttempts],
  );

  // Run deterministic client-side pixel pipeline reactively with 100ms debounce on slider & debugger toggles
  useEffect(() => {
    const seq = ++pipelineRunSeqRef.current;
    const prevDeps = lastPipelineDepsRef.current;
    const pivotChanged =
      Boolean(prevDeps) &&
      prevDeps!.config.pivotNormalize !== pipelineConfig.pivotNormalize;
    const shouldDebounce =
      Boolean(prevDeps) &&
      prevDeps!.baseFrames === baseFrames &&
      isDebouncedConfigChange(prevDeps!.config, pipelineConfig);

    lastPipelineDepsRef.current = {
      baseFrames,
      config: pipelineConfig,
      actionLabel: displayActionLabel,
    };

    // Accepting a palette-locked single-cell regen already updated processedFrames + QA
    // without touching other frames' RGBA buffers — skip re-fitting k-means on this commit.
    if (skipNextPipelinePassRef.current) {
      skipNextPipelinePassRef.current = false;
      return;
    }

    if (baseFrames.length === 0) {
      setProcessedFrames([]);
      setQaReport(EMPTY_QA);
      return;
    }
    // Slots exist but none loaded: let the pipeline run so enabled-empty
    // slots surface as named QA failures instead of hiding (audit P1-1).

    let cancelled = false;
    const execute = async () => {
      try {
        let framesForPipeline = baseFrames;

        // When toggling Bottom-Center Pivot Normalization on raw-backed frames,
        // re-normalize raw captures cleanly so ON vs OFF restores deterministic alignment.
        const hasRawCaptures = Object.keys(rawFramesRef.current).length > 0;
        if (pivotChanged && hasRawCaptures) {
          const detectedGrid: GridSize =
            baseFrames[0]?.gridSize ??
            (baseFrames.length === 16 ? 4 : baseFrames.length === 9 ? 3 : 2);
          if (detectedGrid === 2) {
            const renormalizedSet = await normalizeSpriteFrames(
              rawFramesRef.current as Partial<
                Record<SpriteFrameKey, { base64: string; mimeType: string }>
              >,
              displayActionLabel,
              { pivotNormalize: pipelineConfig.pivotNormalize },
            );
            if (cancelled || seq !== pipelineRunSeqRef.current) return;
            framesForPipeline = createFrameItemsFromSpriteSet(renormalizedSet, {
              actionLabel: displayActionLabel,
              existing: baseFrames,
              rawFrames: rawFramesRef.current as Partial<
                Record<SpriteFrameKey, { base64: string; mimeType: string }>
              >,
            });
          } else {
            const manifest = getPoseManifest(detectedGrid);
            const renormalized = await normalizeManifestFrames(
              rawFramesRef.current,
              manifest,
              displayActionLabel,
              { pivotNormalize: pipelineConfig.pivotNormalize },
            );
            if (cancelled || seq !== pipelineRunSeqRef.current) return;
            framesForPipeline = createFrameItemsFromManifestAssets(
              manifest,
              renormalized,
              {
                gridSize: detectedGrid,
                actionLabel: displayActionLabel,
                existing: baseFrames,
                rawFrames: rawFramesRef.current,
              },
            );
          }
        }

        const res = await runPixelPipelineForFrames(
          framesForPipeline,
          pipelineConfig,
        );
        if (cancelled || seq !== pipelineRunSeqRef.current) return;
        setProcessedFrames(res.frames);
        setQaReport(res.qa);
      } catch (err) {
        if (cancelled || seq !== pipelineRunSeqRef.current) return;
        const detail =
          err instanceof Error
            ? err.message
            : 'Pixel pipeline processing failed.';
        console.error('[pixel-pipeline] processing error:', err);
        setProcessedFrames([]);
        setQaReport(createErrorQaReport(detail));
      }
    };

    if (shouldDebounce) {
      const timer = window.setTimeout(() => {
        void execute();
      }, SLIDER_DEBOUNCE_MS);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    void execute();
    return () => {
      cancelled = true;
    };
  }, [baseFrames, displayActionLabel, pipelineConfig]);

  // Ensure-on-view (audit P1-12): fill alpha/normal layers only when the
  // current render mode needs them, without re-running the pipeline.
  useEffect(() => {
    if (processedFrames.length === 0) return;
    const needNormals =
      pipelineConfig.normalsEnabled &&
      (renderMode === 'normals' || renderMode === 'lit');
    const needAlpha = renderMode === 'alpha';
    if (!needNormals && !needAlpha) return;
    let cancelled = false;
    void (async () => {
      let frames = processedFrames;
      if (needNormals) {
        frames = await ensureNormalsForFrameItems(frames, pipelineConfig);
      }
      if (needAlpha) {
        frames = await ensureAlphaMasksForFrameItems(frames);
      }
      if (
        !cancelled &&
        frames.some((frame, i) => frame !== processedFrames[i])
      ) {
        setProcessedFrames(frames);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [processedFrames, renderMode, pipelineConfig]);

  const handleReturnHome = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    rawFramesRef.current = {};
    setPendingFrames(new Set());
    setIsRegeneratingCell(false);
    setPendingCellRegen(null);
    setGridAdherence(null);
    setPhaseLabel('');
    setNotice(null);
    setBaseFrames([]);
    setProcessedFrames([]);
    setFrameHistory(EMPTY_FRAME_HISTORY);
    setActiveProjectId(null);
    setPixelStudioFocusId(null);
    setRenderMode('sprite');
    setStageTab('stage');
    setSource(null);
    setActionInput(DEFAULT_ACTION_LABEL);
  }, []);

  const loadExamplePack = useCallback(async (example: ExamplePack) => {
    abortRef.current?.abort();
    abortRef.current = null;
    rawFramesRef.current = {};
    setPendingFrames(new Set());
    setIsRegeneratingCell(false);
    setPendingCellRegen(null);
    setGridAdherence(null);
    setFrameHistory(EMPTY_FRAME_HISTORY);
    setActiveProjectId(null);
    setPixelStudioFocusId(null);
    setPhaseLabel('');
    setNotice(null);
    setRenderMode('sprite');
    setGridSize(2);

    setSource({
      name: example.name,
      previewUrl: example.paths.source,
      mimeType: 'image/png',
      exampleId: example.id,
      originalPreviewUrl: example.paths.source,
      originalMimeType: 'image/png',
      hasInputEdits: false,
    });
    setView(example.view);
    setActionInput(DEFAULT_ACTION_LABEL);

    const loadedEntries = await Promise.all(
      FRAME_ORDER.map(async (key) => {
        const url = example.paths[key];
        try {
          const image = await loadImageElement(url);
          return [
            key,
            {
              key,
              url,
              width: image.naturalWidth || 256,
              height: image.naturalHeight || 256,
              image,
            },
          ] as const;
        } catch {
          return [key, null] as const;
        }
      }),
    );

    const nextSet: SpriteSet = {};
    for (const [key, asset] of loadedEntries) {
      if (asset) {
        nextSet[key] = asset;
      }
    }
    setBaseFrames(
      createFrameItemsFromSpriteSet(nextSet, {
        actionLabel: DEFAULT_ACTION_LABEL,
      }),
    );
  }, []);

  const handleSelectFile = useCallback(async (file: File) => {
    try {
      const prepared = await prepareUploadImage(file);
      const cleanName =
        file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() ||
        'Custom sprite';
      abortRef.current?.abort();
      abortRef.current = null;
      rawFramesRef.current = {};
      setPendingFrames(new Set());
      setIsRegeneratingCell(false);
      setPendingCellRegen(null);
      setGridAdherence(null);
      setFrameHistory(EMPTY_FRAME_HISTORY);
      setActiveProjectId(null);
      setPixelStudioFocusId(null);
      setPhaseLabel('');
      setBaseFrames([]);
      setProcessedFrames([]);
      setRenderMode('sprite');
      setStageTab('stage');
      setSource({
        name: cleanName,
        previewUrl: prepared.previewUrl,
        base64: prepared.base64,
        mimeType: prepared.mimeType,
        originalPreviewUrl: prepared.previewUrl,
        originalBase64: prepared.base64,
        originalMimeType: prepared.mimeType,
        hasInputEdits: false,
      });
      setNotice(null);
    } catch {
      setNotice({
        kind: 'error',
        message: 'Could not read that image file. Try a PNG, JPEG, or WebP.',
      });
    }
  }, []);

  // Clipboard paste support anywhere outside dialogs.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isBusy) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleSelectFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleSelectFile, isBusy]);

  const handleApplySketch = useCallback((dataUrl: string) => {
    const { base64, mimeType } = stripDataUrlPrefix(dataUrl);
    abortRef.current?.abort();
    abortRef.current = null;
    rawFramesRef.current = {};
    setPendingFrames(new Set());
    setIsRegeneratingCell(false);
    setPendingCellRegen(null);
    setGridAdherence(null);
    setFrameHistory(EMPTY_FRAME_HISTORY);
    setActiveProjectId(null);
    setPixelStudioFocusId(null);
    setPhaseLabel('');
    setBaseFrames([]);
    setProcessedFrames([]);
    setRenderMode('sprite');
    setStageTab('stage');
    setSource({
      name: 'Sketch character',
      previewUrl: dataUrl,
      base64,
      mimeType,
      originalPreviewUrl: dataUrl,
      originalBase64: base64,
      originalMimeType: mimeType,
      hasInputEdits: false,
    });
    setNotice(null);
  }, []);

  const handleApplyInputEditor = useCallback(
    (result: {
      base64: string;
      mimeType: 'image/png';
      previewUrl: string;
      name: string;
      isResetToOriginal: boolean;
    }) => {
      setInputEditorOpen(false);
      setPendingCellRegen(null);
      setNotice(null);
      setSource((prev) => {
        if (!prev) {
          return {
            name: result.name || 'Doodle character',
            previewUrl: result.previewUrl,
            base64: result.base64,
            mimeType: result.mimeType,
            originalPreviewUrl: result.previewUrl,
            originalBase64: result.base64,
            originalMimeType: result.mimeType,
            hasInputEdits: false,
          };
        }
        return {
          ...prev,
          previewUrl: result.previewUrl,
          base64: result.base64,
          mimeType: result.mimeType,
          originalPreviewUrl: prev.originalPreviewUrl ?? prev.previewUrl,
          originalBase64: prev.originalBase64 ?? prev.base64,
          originalMimeType: prev.originalMimeType ?? prev.mimeType,
          hasInputEdits: !result.isResetToOriginal,
        };
      });
    },
    [],
  );

  const handleActiveFrameChange = useCallback((frame: string) => {
    const container = stripContainerRef.current;
    if (!container) return;
    const cells = container.querySelectorAll<HTMLElement>('[data-frame]');
    cells.forEach((cell) => {
      cell.dataset.active = cell.dataset.frame === frame ? 'true' : 'false';
    });
  }, []);

  const resolveSourceBase64 = useCallback(
    async (
      currentSource: SourceInput,
    ): Promise<{
      base64: string;
      mimeType: string;
    }> => {
      if (currentSource.base64) {
        return {
          base64: currentSource.base64,
          mimeType: currentSource.mimeType,
        };
      }
      const fetched = await fetchUrlAsBase64(currentSource.previewUrl);
      setSource((prev) =>
        prev && prev.previewUrl === currentSource.previewUrl
          ? {
              ...prev,
              base64: fetched.base64,
              mimeType: fetched.mimeType,
            }
          : prev,
      );
      return fetched;
    },
    [],
  );

  // Direct local CPU ($0) pixelization of uploaded image without invoking AI generation
  const handlePixelizeDirect = useCallback(async () => {
    if (isBusy || !source) return;
    setNotice(null);
    try {
      const srcData = await resolveSourceBase64(source);
      rawFramesRef.current = {
        idle: { base64: srcData.base64, mimeType: srcData.mimeType },
      };
      const normalized = await normalizeSpriteFrames(
        rawFramesRef.current,
        displayActionLabel,
        { pivotNormalize: pipelineConfig.pivotNormalize },
      );
      setBaseFrames(
        createFrameItemsFromSpriteSet(normalized, {
          actionLabel: displayActionLabel,
          rawFrames: rawFramesRef.current,
        }),
      );
      setPipelineConfig((prev) => ({ ...prev, enabled: true }));
    } catch {
      setNotice({
        kind: 'error',
        message: 'Could not prepare image for local pixel pipeline.',
      });
    }
  }, [
    displayActionLabel,
    isBusy,
    pipelineConfig.pivotNormalize,
    resolveSourceBase64,
    source,
  ]);

  // Phase 3 & 4: Single-call N×N (2×2 default, 3×3 / 4×4 experimental) sprite sheet generation
  const handleGenerateSheet = useCallback(async () => {
    if (isBusy || !source || retryCountdownSec > 0) return;
    setNotice(null);
    setPendingCellRegen(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const targetGrid = gridSize;
    const spec = getGridSpec(targetGrid);
    const manifest = getPoseManifest(targetGrid);
    const actionForRun = displayActionLabel;
    const pivotNormalizeForRun = pipelineConfig.pivotNormalize;
    setPendingFrames(new Set(manifest.map((c) => c.key)));
    setPhaseLabel(`Drawing ${spec.label} sprite sheet (${formatCallCost(spec.sheetCallCount)})...`);

    try {
      const srcData = await resolveSourceBase64(source);
      if (controller.signal.aborted) return;

      beginGenerationRun(spec.sheetCallCount);
      const sheetResult = await generateSheetGrid({
        referenceBase64: srcData.base64,
        referenceMimeType: srcData.mimeType,
        view,
        gridSize: targetGrid,
        actionLabel: actionForRun,
        signal: controller.signal,
      });
      recordUpstreamAttempts(sheetResult.attempts);
      if (controller.signal.aborted) return;

      setPhaseLabel(`Slicing ${spec.label} cells & running QA...`);
      const { rawByKey, adherence } = await decodeAndSliceSheetGrid(
        sheetResult.base64,
        targetGrid,
        sheetResult.mimeType,
      );
      if (controller.signal.aborted) return;

      rawFramesRef.current = rawByKey;
      setGridAdherence(adherence);

      if (targetGrid === 2) {
        const legacyRaw = rawByKey as Partial<
          Record<SpriteFrameKey, { base64: string; mimeType: string }>
        >;
        const normalized = await normalizeSpriteFrames(legacyRaw, actionForRun, {
          pivotNormalize: pivotNormalizeForRun,
        });
        if (controller.signal.aborted) return;

        setFrameHistory(EMPTY_FRAME_HISTORY);
        setBaseFrames(
          createFrameItemsFromSpriteSet(normalized, {
            actionLabel: actionForRun,
            rawFrames: legacyRaw,
          }),
        );
      } else {
        const normalized = await normalizeManifestFrames(
          rawByKey,
          manifest,
          actionForRun,
          { pivotNormalize: pivotNormalizeForRun },
        );
        if (controller.signal.aborted) return;

        setFrameHistory(EMPTY_FRAME_HISTORY);
        setBaseFrames(
          createFrameItemsFromManifestAssets(manifest, normalized, {
            gridSize: targetGrid,
            actionLabel: actionForRun,
            rawFrames: rawByKey,
          }),
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      applyRateLimitIfNeeded(err);
      const detail =
        err instanceof Error
          ? err.message
          : `${spec.label} sheet generation failed.`;
      console.warn(`[sprite-hop] ${spec.label} sheet notice:`, detail);
      setNotice({ kind: 'error', message: detail });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setPendingFrames(new Set());
        setPhaseLabel('');
      }
    }
  }, [
    applyRateLimitIfNeeded,
    displayActionLabel,
    gridSize,
    isBusy,
    pipelineConfig.pivotNormalize,
    resolveSourceBase64,
    retryCountdownSec,
    source,
    view,
  ]);

  // Stock two-beat chaining fallback for 2×2 (4 calls), 3×3 (9 calls), or 4×4 (16 calls)
  const handleGenerateChaining = useCallback(
    async (overrideGrid?: GridSize) => {
      if (isBusy || !source || retryCountdownSec > 0) return;
      setNotice(null);
      setPendingCellRegen(null);
      setGridAdherence(null);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const targetGrid = overrideGrid ?? gridSize;
      const spec = getGridSpec(targetGrid);
      const manifest = getPoseManifest(targetGrid);
      const actionForRun = displayActionLabel;
      const pivotNormalizeForRun = pipelineConfig.pivotNormalize;

      setPendingFrames(new Set(manifest.map((c) => c.key)));
      beginGenerationRun(spec.chainingCallCount);
      setPhaseLabel(`Drawing idle anchor (1/${spec.chainingCallCount})...`);

      try {
        const srcData = await resolveSourceBase64(source);
        if (controller.signal.aborted) return;

        if (targetGrid === 2) {
          // Stock 2×2 two-beat chaining (1 idle + 3 parallel = 4 calls)
          const idleResult = await generateTransparentSpriteFrame({
            referenceBase64: srcData.base64,
            referenceMimeType: srcData.mimeType,
            view,
            frame: 'idle',
            actionLabel: actionForRun,
            signal: controller.signal,
          });
          recordUpstreamAttempts(idleResult.attempts);
          if (controller.signal.aborted) return;

          rawFramesRef.current = {
            idle: { base64: idleResult.base64, mimeType: idleResult.mimeType },
          };

          const idleNormalized = await normalizeSpriteFrames(
            rawFramesRef.current as Partial<
              Record<SpriteFrameKey, { base64: string; mimeType: string }>
            >,
            actionForRun,
            { pivotNormalize: pivotNormalizeForRun },
          );
          if (controller.signal.aborted) return;

          setBaseFrames(
            createFrameItemsFromSpriteSet(idleNormalized, {
              actionLabel: actionForRun,
              rawFrames: rawFramesRef.current as Partial<
                Record<SpriteFrameKey, { base64: string; mimeType: string }>
              >,
              preserveEmptySlots: true,
            }),
          );
          setPendingFrames(new Set(CHAINING_BEAT2_FRAMES));
          setPhaseLabel(
            `Drawing walk & ${actionForRun.toLowerCase()} (${formatCallCost(CHAINING_BEAT2_FRAMES.length)})...`,
          );

          const failures: string[] = [];
          let rateLimitMessage: string | null = null;
          let normalizeSeq = 0;

          await Promise.all(
            CHAINING_BEAT2_FRAMES.map(async (frameKey) => {
              try {
                const res = await generateTransparentSpriteFrame({
                  referenceBase64: idleResult.base64,
                  referenceMimeType: idleResult.mimeType,
                  view,
                  frame: frameKey,
                  actionLabel: actionForRun,
                  signal: controller.signal,
                });
                recordUpstreamAttempts(res.attempts);
                if (controller.signal.aborted) return;

                rawFramesRef.current = {
                  ...rawFramesRef.current,
                  [frameKey]: { base64: res.base64, mimeType: res.mimeType },
                };
                const seq = ++normalizeSeq;
                const snapshot = { ...rawFramesRef.current } as Partial<
                  Record<SpriteFrameKey, { base64: string; mimeType: string }>
                >;

                const progressive = await normalizeSpriteFrames(
                  snapshot,
                  actionForRun,
                  { pivotNormalize: pivotNormalizeForRun },
                );
                if (controller.signal.aborted || seq !== normalizeSeq) return;
                setBaseFrames((prev) =>
                  createFrameItemsFromSpriteSet(progressive, {
                    actionLabel: actionForRun,
                    existing: prev,
                    rawFrames: snapshot,
                    preserveEmptySlots: true,
                  }),
                );
              } catch (err) {
                if (controller.signal.aborted) return;
                if (err instanceof NanoBananaApiError && err.status === 429) {
                  applyRateLimitIfNeeded(err);
                  rateLimitMessage = err.message;
                } else if (
                  err instanceof NanoBananaApiError &&
                  err.status === 401
                ) {
                  throw err;
                }
                failures.push(
                  frameKey === 'jump' ? actionForRun : FRAME_LABELS[frameKey],
                );
              } finally {
                if (!controller.signal.aborted) {
                  setPendingFrames((prev) => {
                    const next = new Set(prev);
                    next.delete(frameKey);
                    return next;
                  });
                }
              }
            }),
          );

          if (controller.signal.aborted) return;
          if (rateLimitMessage) {
            setNotice({ kind: 'error', message: rateLimitMessage });
          } else if (failures.length > 0) {
            setNotice({
              kind: 'error',
              message: `Could not finish ${failures.join(', ')}. Hover a frame to regenerate it.`,
            });
          }
          return;
        }

        // Extended 3×3 (9 calls) or 4×4 (16 calls) chaining fallback
        const anchorCell = manifest[0];
        const anchorResult = await generateGridFrame({
          referenceBase64: srcData.base64,
          referenceMimeType: srcData.mimeType,
          view,
          gridSize: targetGrid,
          cellIndex: anchorCell.cellIndex,
          actionLabel: actionForRun,
          signal: controller.signal,
        });
        recordUpstreamAttempts(anchorResult.attempts);
        if (controller.signal.aborted) return;

        rawFramesRef.current = {
          [anchorCell.key]: {
            base64: anchorResult.base64,
            mimeType: anchorResult.mimeType,
          },
        };

        const anchorNormalized = await normalizeManifestFrames(
          rawFramesRef.current,
          manifest,
          actionForRun,
          { pivotNormalize: pivotNormalizeForRun },
        );
        if (controller.signal.aborted) return;

        setBaseFrames(
          createFrameItemsFromManifestAssets(manifest, anchorNormalized, {
            gridSize: targetGrid,
            actionLabel: actionForRun,
            rawFrames: rawFramesRef.current,
            preserveEmptySlots: true,
          }),
        );

        const remainingCells = manifest.slice(1);
        setPendingFrames(new Set(remainingCells.map((c) => c.key)));
        const failures: string[] = [];
        let rateLimitMessage: string | null = null;
        let completedCount = 1;

        const BATCH_SIZE = 3;
        for (let b = 0; b < remainingCells.length; b += BATCH_SIZE) {
          if (controller.signal.aborted) return;
          const batch = remainingCells.slice(b, b + BATCH_SIZE);
          setPhaseLabel(
            `Drawing ${spec.label} chained frames (${completedCount}/${spec.chainingCallCount})...`,
          );

          await Promise.all(
            batch.map(async (cell) => {
              try {
                const res = await generateGridFrame({
                  referenceBase64: anchorResult.base64,
                  referenceMimeType: anchorResult.mimeType,
                  view,
                  gridSize: targetGrid,
                  cellIndex: cell.cellIndex,
                  actionLabel: actionForRun,
                  signal: controller.signal,
                });
                recordUpstreamAttempts(res.attempts);
                if (controller.signal.aborted) return;
                rawFramesRef.current = {
                  ...rawFramesRef.current,
                  [cell.key]: { base64: res.base64, mimeType: res.mimeType },
                };
              } catch (err) {
                if (controller.signal.aborted) return;
                if (err instanceof NanoBananaApiError && err.status === 429) {
                  applyRateLimitIfNeeded(err);
                  rateLimitMessage = err.message;
                } else if (
                  err instanceof NanoBananaApiError &&
                  err.status === 401
                ) {
                  throw err;
                }
                failures.push(cell.defaultLabel);
              } finally {
                completedCount += 1;
                if (!controller.signal.aborted) {
                  setPendingFrames((prev) => {
                    const next = new Set(prev);
                    next.delete(cell.key);
                    return next;
                  });
                }
              }
            }),
          );

          if (controller.signal.aborted) return;
          const snapshot = { ...rawFramesRef.current };
          const progressive = await normalizeManifestFrames(
            snapshot,
            manifest,
            actionForRun,
            { pivotNormalize: pivotNormalizeForRun },
          );
          if (controller.signal.aborted) return;
          setBaseFrames((prev) =>
            createFrameItemsFromManifestAssets(manifest, progressive, {
              gridSize: targetGrid,
              actionLabel: actionForRun,
              existing: prev,
              rawFrames: snapshot,
              preserveEmptySlots: true,
            }),
          );

          if (rateLimitMessage) break;
        }

        if (controller.signal.aborted) return;
        if (rateLimitMessage) {
          setNotice({ kind: 'error', message: rateLimitMessage });
        } else if (failures.length > 0) {
          setNotice({
            kind: 'error',
            message: `Could not finish ${failures.join(', ')}. Use Frame Debugger to regenerate individual cells.`,
          });
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        applyRateLimitIfNeeded(err);
        const detail =
          err instanceof Error ? err.message : 'Sprite generation failed.';
        console.warn('[sprite-hop] generation notice:', detail);
        setNotice({ kind: 'error', message: detail });
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setPendingFrames(new Set());
          setPhaseLabel('');
        }
      }
    },
    [
      applyRateLimitIfNeeded,
      displayActionLabel,
      gridSize,
      isBusy,
      pipelineConfig.pivotNormalize,
      resolveSourceBase64,
      retryCountdownSec,
      source,
      view,
    ],
  );

  const handleGeneratePrimary = useCallback(() => {
    if (generationMode === 'sheet-2x2') {
      void handleGenerateSheet();
    } else {
      void handleGenerateChaining();
    }
  }, [generationMode, handleGenerateChaining, handleGenerateSheet]);

  const handleRegenerateFrame = useCallback(
    async (frameKey: SpriteFrameKey) => {
      if (isBusy || !source || retryCountdownSec > 0) return;
      setNotice(null);
      setPendingCellRegen(null);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const actionForRun = displayActionLabel;
      const frameTitle =
        frameKey === 'jump' ? actionForRun : FRAME_LABELS[frameKey];

      setPendingFrames(new Set([frameKey]));
      beginGenerationRun(1);
      setPhaseLabel(`Redrawing ${frameTitle.toLowerCase()}...`);

      try {
        const baseSpriteMap = spriteSetFromFrameItems(baseFrames, {
          preferProcessed: false,
        });
        for (const k of FRAME_ORDER) {
          if (!rawFramesRef.current[k] && baseSpriteMap[k]?.url) {
            const fetched = await fetchUrlAsBase64(baseSpriteMap[k]!.url);
            rawFramesRef.current[k] = fetched;
          }
        }
        if (controller.signal.aborted) return;

        let reference: { base64: string; mimeType: string };
        if (frameKey === 'idle') {
          reference = await resolveSourceBase64(source);
        } else if (rawFramesRef.current.idle) {
          reference = rawFramesRef.current.idle;
        } else {
          reference = await resolveSourceBase64(source);
        }
        if (controller.signal.aborted) return;

        const res = await generateTransparentSpriteFrame({
          referenceBase64: reference.base64,
          referenceMimeType: reference.mimeType,
          view,
          frame: frameKey,
          actionLabel: actionForRun,
          signal: controller.signal,
        });
        recordUpstreamAttempts(res.attempts);
        if (controller.signal.aborted) return;

        rawFramesRef.current = {
          ...rawFramesRef.current,
          [frameKey]: { base64: res.base64, mimeType: res.mimeType },
        };

        const normalized = await normalizeSpriteFrames(
          rawFramesRef.current,
          actionForRun,
          { pivotNormalize: pipelineConfig.pivotNormalize },
        );
        if (controller.signal.aborted) return;

        setBaseFrames((prev) => {
          const clearedPrev = updateFrameManualEdit(prev, frameKey, null);
          return createFrameItemsFromSpriteSet(normalized, {
            actionLabel: actionForRun,
            existing: clearedPrev,
            rawFrames: rawFramesRef.current,
          });
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        applyRateLimitIfNeeded(err);
        const detail =
          err instanceof Error ? err.message : 'Frame regeneration failed.';
        console.warn('[sprite-hop] regenerate notice:', detail);
        setNotice({ kind: 'error', message: detail });
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setPendingFrames(new Set());
          setPhaseLabel('');
        }
      }
    },
    [
      applyRateLimitIfNeeded,
      baseFrames,
      displayActionLabel,
      isBusy,
      pipelineConfig.pivotNormalize,
      resolveSourceBase64,
      retryCountdownSec,
      source,
      view,
    ],
  );

  // Phase 3 & 4: Dual-reference per-cell regeneration (2×2, 3×3, 4×4) with locked-palette preview & Accept/Reject
  const handleRegenerateCell = useCallback(
    async (cellIndex: number, frameId: string) => {
      if (isBusy || !source || retryCountdownSec > 0) return;
      const targetFrame = displayFrames.find((f) => f.id === frameId);
      if (!targetFrame) return;

      const targetGridSize: GridSize =
        targetFrame.gridSize ??
        (displayFrames.length === 16 ? 4 : displayFrames.length === 9 ? 3 : gridSize);
      const manifestCell = getManifestCellForGrid(targetGridSize, cellIndex);

      setNotice(null);
      setPendingCellRegen(null);
      beginGenerationRun(1);
      setIsRegeneratingCell(true);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const actionForRun = displayActionLabel;

      try {
        // Reference 1: committed character input image (reflects Pre-Pipeline Input Editor edits)
        const charRef = await resolveSourceBase64(source);
        if (controller.signal.aborted) return;

        // Reference 2: CURRENT sheet — enabled frames only, processed layer
        // first so manual edits/offsets/palette lock are reflected (P1-9).
        const sheetImages: Record<string, HTMLImageElement | string | undefined> =
          {};
        for (const frame of displayFrames) {
          if (!frame.enabled) continue;
          const layer = getActiveFrameLayer(frame, true);
          const srcRef = layer?.imageData
            ? imageDataToDataUrl(layer.imageData)
            : (layer?.image ?? layer?.url);
          if (srcRef) {
            sheetImages[String(frame.key)] = srcRef;
          }
        }
        const sheetRef = await composeCurrentSheetGridBase64(
          sheetImages,
          targetGridSize,
        );
        if (controller.signal.aborted) return;

        const regenRes = await regenerateSingleCell({
          characterBase64: charRef.base64,
          characterMimeType: charRef.mimeType,
          sheetBase64: sheetRef.base64,
          sheetMimeType: sheetRef.mimeType,
          view,
          gridSize: targetGridSize,
          cellIndex,
          actionLabel: actionForRun,
          signal: controller.signal,
        });
        recordUpstreamAttempts(regenRes.attempts);
        if (controller.signal.aborted) return;

        // Normalize the single returned 1:1 cell without mutating any existing store frames
        let normUrl = '';
        let normImg: HTMLImageElement;
        if (targetGridSize === 2) {
          const normalizedSingle = await normalizeSpriteFrames(
            {
              [manifestCell.key]: {
                base64: regenRes.base64,
                mimeType: regenRes.mimeType,
              },
            } as Partial<
              Record<SpriteFrameKey, { base64: string; mimeType: string }>
            >,
            actionForRun,
            { pivotNormalize: pipelineConfig.pivotNormalize },
          );
          if (controller.signal.aborted) return;
          const normAsset = normalizedSingle[manifestCell.key as SpriteFrameKey];
          if (!normAsset?.url) {
            throw new Error('Could not normalize regenerated cell image.');
          }
          normUrl = normAsset.url;
          normImg = normAsset.image ?? (await loadImageElement(normAsset.url));
        } else {
          const normalizedSingle = await normalizeManifestFrames(
            {
              [manifestCell.key]: {
                base64: regenRes.base64,
                mimeType: regenRes.mimeType,
              },
            },
            [manifestCell],
            actionForRun,
            { pivotNormalize: pipelineConfig.pivotNormalize },
          );
          if (controller.signal.aborted) return;
          const normAsset = normalizedSingle[manifestCell.key];
          if (!normAsset?.url) {
            throw new Error('Could not normalize regenerated cell image.');
          }
          normUrl = normAsset.url;
          normImg = normAsset.image ?? (await loadImageElement(normAsset.url));
        }

        const normImgData = createImageDataFromImage(normImg);
        if (controller.signal.aborted) return;

        // ±20% scale check on the RAW candidate before normalization
        // (P1-9): a lone-frame normalize anchors height by construction,
        // so measuring the normalized candidate is tautological. Median
        // excludes the target frame itself and disabled/empty slots.
        const rawCandidateImg = await loadImageElement(
          `data:${regenRes.mimeType};base64,${regenRes.base64}`,
        );
        if (controller.signal.aborted) return;
        const rawCandidateData = createImageDataFromImage(rawCandidateImg);
        const existingNormBuffers: ImageData[] = [];
        for (const frame of displayFrames) {
          if (!frame.enabled || frame.id === targetFrame.id) continue;
          if (frame.normalized?.imageData) {
            existingNormBuffers.push(frame.normalized.imageData);
          } else if (frame.normalized?.image) {
            existingNormBuffers.push(
              createImageDataFromImage(frame.normalized.image),
            );
          } else if (frame.normalized?.url) {
            const loaded = await loadImageElement(frame.normalized.url);
            existingNormBuffers.push(createImageDataFromImage(loaded));
          }
        }
        const scaleCheck = evaluateRegenScaleCheck(
          rawCandidateData,
          existingNormBuffers,
        );

        // Locked palette from config/pipeline (full set), not the top-64
        // QA sample. Palette 'none' means NO lock — say so, don't silently
        // quantize the regen to 64 colours (P1-9).
        const lockedPaletteHex =
          pipelineConfig.paletteId === 'none'
            ? []
            : [...(qaReport.lockedPalette ?? [])];
        if (pipelineConfig.enabled && pipelineConfig.paletteId === 'none') {
          const note =
            'No palette locked (palette: none) — regenerated cell is not palette-quantized.';
          scaleCheck.warning = scaleCheck.warning
            ? `${scaleCheck.warning} ${note}`
            : note;
        }
        const previewImageData = pipelineConfig.enabled
          ? processSingleCellWithLockedPalette({
              candidateNormalized: normImgData,
              targetRole: targetFrame.role,
              existingItems: displayFrames,
              targetId: targetFrame.id,
              config: pipelineConfig,
              lockedPaletteHex,
            })
          : normImgData;

        const previewUrl = pipelineConfig.enabled
          ? imageDataToDataUrl(previewImageData)
          : normUrl;
        const previewImage = pipelineConfig.enabled
          ? await loadImageElement(previewUrl)
          : normImg;

        if (controller.signal.aborted) return;

        setPendingCellRegen({
          frameId: targetFrame.id,
          gridSize: targetGridSize,
          cellIndex,
          frameKey: manifestCell.key,
          rawBase64: regenRes.base64,
          rawMimeType: regenRes.mimeType,
          normalizedUrl: normUrl,
          normalizedImage: normImg,
          normalizedImageData: normImgData,
          previewUrl,
          previewImage,
          previewImageData,
          isPixelArt: pipelineConfig.enabled,
          scaleCheck,
          lockedPaletteHex,
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        applyRateLimitIfNeeded(err);
        const detail =
          err instanceof Error ? err.message : 'Per-cell regeneration failed.';
        console.warn('[sprite-hop] cell regen notice:', detail);
        setNotice({ kind: 'error', message: detail });
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsRegeneratingCell(false);
      }
    },
    [
      applyRateLimitIfNeeded,
      displayActionLabel,
      displayFrames,
      gridSize,
      isBusy,
      pipelineConfig,
      qaReport.lockedPalette,
      resolveSourceBase64,
      retryCountdownSec,
      source,
      view,
    ],
  );

  const handleAcceptPendingCell = useCallback(async () => {
    if (!pendingCellRegen) return;
    const pending = pendingCellRegen;

    try {
      // Replace ONLY the target cell in the store against the existing locked palette
      const replaced = replaceFrameItemWithLockedPalette({
        existingItems: displayFrames,
        targetId: pending.frameId,
        candidateRaw: {
          base64: pending.rawBase64,
          mimeType: pending.rawMimeType,
          imageData: pending.normalizedImageData,
        },
        candidateNormalized: pending.normalizedImageData,
        config: pipelineConfig,
        lockedPaletteHex: pending.lockedPaletteHex,
      });

      const finalTargetBuf = pipelineConfig.enabled
        ? replaced.processedCandidate
        : pending.normalizedImageData;

      // Demand-gated (audit P1-12): ensure-on-view fills these later.
      const wantAlpha = renderMode === 'alpha';
      const alphaMask = wantAlpha
        ? generateAlphaDiagnosticMask(finalTargetBuf)
        : null;
      const alphaUrl = alphaMask ? imageDataToDataUrl(alphaMask) : '';
      const alphaImg = alphaMask ? await loadImageElement(alphaUrl) : null;

      const processedUrl = pipelineConfig.enabled
        ? imageDataToDataUrl(replaced.processedCandidate)
        : '';
      const processedImg = pipelineConfig.enabled
        ? await loadImageElement(processedUrl)
        : null;

      let committedProcessed = replaced.items.map((item) => {
        if (item.id !== pending.frameId) return item;
        return {
          ...item,
          normalized: {
            url: pending.normalizedUrl,
            width: pending.normalizedImageData.width,
            height: pending.normalizedImageData.height,
            image: pending.normalizedImage,
            imageData: pending.normalizedImageData,
            isPixelArt: false,
          },
          processed: pipelineConfig.enabled
            ? {
                url: processedUrl,
                width: replaced.processedCandidate.width,
                height: replaced.processedCandidate.height,
                image: processedImg,
                imageData: replaced.processedCandidate,
                isPixelArt: true,
              }
            : null,
          alpha: alphaMask
            ? {
                url: alphaUrl,
                width: alphaMask.width,
                height: alphaMask.height,
                image: alphaImg,
                imageData: alphaMask,
                isPixelArt: pipelineConfig.enabled,
              }
            : null,
          normal: null,
          manualEdit: null,
        };
      });

      if (
        pipelineConfig.normalsEnabled &&
        (renderMode === 'normals' || renderMode === 'lit')
      ) {
        const targetOnly = committedProcessed.filter(
          (f) => f.id === pending.frameId,
        );
        const withNormals = await ensureNormalsForFrameItems(
          targetOnly,
          pipelineConfig,
        );
        const updatedTarget = withNormals[0];
        if (updatedTarget) {
          committedProcessed = committedProcessed.map((item) =>
            item.id === pending.frameId ? updatedTarget : item,
          );
        }
      }

      rawFramesRef.current = {
        ...rawFramesRef.current,
        [pending.frameKey]: {
          base64: pending.rawBase64,
          mimeType: pending.rawMimeType,
        },
      };

      // Update baseFrames with ONLY target cell mutated while preventing the reactive
      // pipeline effect from re-fitting OKLab k-means across untouched frames!
      skipNextPipelinePassRef.current = true;
      setBaseFrames((prev) =>
        prev.map((item) => {
          if (item.id !== pending.frameId) return item;
          return {
            ...item,
            raw: {
              base64: pending.rawBase64,
              mimeType: pending.rawMimeType,
              width: pending.normalizedImageData.width,
              height: pending.normalizedImageData.height,
              imageData: pending.normalizedImageData,
            },
            normalized: {
              url: pending.normalizedUrl,
              width: pending.normalizedImageData.width,
              height: pending.normalizedImageData.height,
              image: pending.normalizedImage,
              imageData: pending.normalizedImageData,
              isPixelArt: false,
            },
            manualEdit: null,
          };
        }),
      );
      setProcessedFrames(committedProcessed);
      setQaReport(replaced.qa);
      setPendingCellRegen(null);
    } catch (err) {
      const detail =
        err instanceof Error
          ? err.message
          : 'Could not commit regenerated cell.';
      setNotice({ kind: 'error', message: detail });
    }
  }, [displayFrames, pendingCellRegen, pipelineConfig, renderMode]);

  const handleRejectPendingCell = useCallback(() => {
    setPendingCellRegen(null);
  }, []);

  const handlePreviewFrame = useCallback((frameKey: string) => {
    stageHandleRef.current?.previewFrame(frameKey);
  }, []);

  const commitFrameMutation = useCallback(
    (mutator: (prev: SpriteFrameItem[]) => SpriteFrameItem[]) => {
      const current = baseFramesRef.current;
      const next = mutator(current);
      if (next === current) return;
      const snapshot = captureFrameEditSnapshot(current);
      setFrameHistory((hist) => pushFrameHistory(hist, snapshot));
      setBaseFrames(next);
    },
    [],
  );

  const handleToggleFrameEnabled = useCallback(
    (frameId: string) => {
      commitFrameMutation((prev) => toggleFrameEnabled(prev, frameId));
    },
    [commitFrameMutation],
  );

  const handleNudgeFrame = useCallback(
    (frameId: string, dx: number, dy: number) => {
      commitFrameMutation((prev) => nudgeFrameOffset(prev, frameId, dx, dy));
    },
    [commitFrameMutation],
  );

  const handleResetFrameOffset = useCallback(
    (frameId: string) => {
      commitFrameMutation((prev) => resetFrameOffset(prev, frameId));
    },
    [commitFrameMutation],
  );

  const handleSavePixelEdit = useCallback(
    (frameId: string, imageData: ImageData) => {
      commitFrameMutation((prev) =>
        updateFrameManualEdit(prev, frameId, imageData),
      );
    },
    [commitFrameMutation],
  );

  const handleResetPixelEdit = useCallback(
    (frameId: string) => {
      commitFrameMutation((prev) => updateFrameManualEdit(prev, frameId, null));
    },
    [commitFrameMutation],
  );

  const handleClearAllManualEdits = useCallback(() => {
    commitFrameMutation((prev) => clearAllManualEdits(prev));
  }, [commitFrameMutation]);

  const handleUndoFrameEdit = useCallback(() => {
    const res = undoFrameHistory(baseFramesRef.current, frameHistory);
    if (!res) return;
    setBaseFrames(res.frames);
    setFrameHistory(res.history);
  }, [frameHistory]);

  const handleRedoFrameEdit = useCallback(() => {
    const res = redoFrameHistory(baseFramesRef.current, frameHistory);
    if (!res) return;
    setBaseFrames(res.frames);
    setFrameHistory(res.history);
  }, [frameHistory]);

  // Global Ctrl/Cmd+Z & Ctrl/Cmd+Shift+Z for frame toggles, nudge offsets, and pixel edits
  useEffect(() => {
    if (
      !hasAnySprite ||
      stageTab === 'pixel-studio' ||
      pixelEditorFrameId !== null ||
      sketchOpen ||
      inputEditorOpen ||
      examplesOpen ||
      guideOpen ||
      libraryOpen
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (frameHistory.past.length > 0) {
          e.preventDefault();
          handleUndoFrameEdit();
        }
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        if (frameHistory.future.length > 0) {
          e.preventDefault();
          handleRedoFrameEdit();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    examplesOpen,
    frameHistory.future.length,
    frameHistory.past.length,
    guideOpen,
    handleRedoFrameEdit,
    handleUndoFrameEdit,
    hasAnySprite,
    inputEditorOpen,
    libraryOpen,
    pixelEditorFrameId,
    sketchOpen,
    stageTab,
  ]);

  const handleStripRegenerateFrame = useCallback(
    (item: SpriteFrameItem) => {
      const targetGrid: GridSize =
        item.gridSize ??
        (displayFrames.length === 16 ? 4 : displayFrames.length === 9 ? 3 : gridSize);
      if (
        targetGrid === 2 &&
        generationMode === 'chaining' &&
        isLegacyFrameKey(String(item.key))
      ) {
        void handleRegenerateFrame(item.key as SpriteFrameKey);
        return;
      }
      const cell = getManifestCellByKeyForGrid(targetGrid, String(item.key));
      const cellIndex = cell?.cellIndex ?? item.index;
      setStageTab('debugger');
      void handleRegenerateCell(cellIndex, item.id);
    },
    [
      displayFrames.length,
      generationMode,
      gridSize,
      handleRegenerateCell,
      handleRegenerateFrame,
    ],
  );

  const handleOpenPixelStudioForFrame = useCallback((frameId: string) => {
    setPixelStudioFocusId(frameId);
    setStageTab('pixel-studio');
  }, []);

  const flashSaveStatus = useCallback((label: string) => {
    setSaveStatusLabel(label);
    if (saveToastTimerRef.current !== null) {
      window.clearTimeout(saveToastTimerRef.current);
    }
    saveToastTimerRef.current = window.setTimeout(() => {
      setSaveStatusLabel(null);
      saveToastTimerRef.current = null;
    }, 2200);
  }, []);

  const handleSaveProject = useCallback(
    async (overwriteId?: string) => {
      if (!source || !hasAnySprite || isSavingProject) return;
      setIsSavingProject(true);
      setNotice(null);
      try {
        const inferredGrid: GridSize =
          displayFrames[0]?.gridSize ??
          (displayFrames.length === 16
            ? 4
            : displayFrames.length === 9
              ? 3
              : gridSize);
        const record = serializeWorkspaceToProject({
          id: overwriteId,
          name: source.name,
          source,
          view,
          gridSize: inferredGrid,
          actionLabel: displayActionLabel,
          fps,
          exportScale,
          generationMode,
          pipelineConfig,
          frames: displayFrames,
        });
        const updatedList = await getDefaultProjectLibrary().saveProject(record);
        setSavedProjects(updatedList);
        setActiveProjectId(record.id);
        flashSaveStatus('Saved');
      } catch (err) {
        const detail =
          err instanceof Error
            ? err.message
            : 'Could not save project to browser library.';
        setNotice({ kind: 'error', message: detail });
      } finally {
        setIsSavingProject(false);
      }
    },
    [
      displayActionLabel,
      displayFrames,
      exportScale,
      flashSaveStatus,
      fps,
      generationMode,
      gridSize,
      hasAnySprite,
      isSavingProject,
      pipelineConfig,
      source,
      view,
    ],
  );

  const handleLoadProject = useCallback(async (project: SavedSpriteProject) => {
    abortRef.current?.abort();
    abortRef.current = null;
    setNotice(null);
    setPendingFrames(new Set());
    setIsRegeneratingCell(false);
    setPendingCellRegen(null);
    setGridAdherence(null);
    setPhaseLabel('');
    try {
      const hydrated = await hydrateProjectToWorkspace(project);
      rawFramesRef.current = hydrated.rawFrames;
      setSource(hydrated.source);
      setView(project.view);
      setGridSize(project.gridSize);
      setActionInput(project.actionLabel || DEFAULT_ACTION_LABEL);
      setFps(clampFps(project.fps));
      setExportScale(project.exportScale);
      setGenerationMode(project.generationMode);
      setPipelineConfig(project.pipelineConfig);
      setBaseFrames(hydrated.frames);
      setFrameHistory(EMPTY_FRAME_HISTORY);
      setActiveProjectId(project.id);
      setPixelStudioFocusId(null);
      setRenderMode('sprite');
      setStageTab('stage');
      setLibraryOpen(false);
    } catch (err) {
      const detail =
        err instanceof Error
          ? err.message
          : 'Could not load saved project from library.';
      setNotice({ kind: 'error', message: detail });
    }
  }, []);

  const handleDeleteProject = useCallback(async (projectId: string) => {
    try {
      const updated = await getDefaultProjectLibrary().deleteProject(projectId);
      setSavedProjects(updated);
      setActiveProjectId((prev) => (prev === projectId ? null : prev));
    } catch {
      setNotice({
        kind: 'error',
        message: 'Could not delete project from local browser library.',
      });
    }
  }, []);

  const handleChangeFps = useCallback((nextFps: number) => {
    setFps(clampFps(nextFps));
  }, []);

  const handleChangePipelineConfig = useCallback(
    (updater: (prev: PixelPipelineConfig) => PixelPipelineConfig) => {
      setPipelineConfig((prev) => {
        const next = updater(prev);
        if (next.resolution !== prev.resolution) {
          setBaseFrames((frames) => clearAllManualEdits(frames));
        }
        return next;
      });
    },
    [],
  );

  const handleToggleDebuggerAlphaCleanup = useCallback((checked: boolean) => {
    setPipelineConfig((prev) => {
      if (!prev.enabled && checked) {
        return { ...prev, enabled: true, binaryAlpha: true };
      }
      return { ...prev, binaryAlpha: checked };
    });
  }, []);

  const handleToggleDebuggerPivotNormalize = useCallback((checked: boolean) => {
    setPipelineConfig((prev) => ({ ...prev, pivotNormalize: checked }));
  }, []);

  const handleApplyRecoveryPreset = useCallback((method: GridRecoveryMethod) => {
    setPipelineConfig((prev) => ({
      ...prev,
      enabled: true,
      recoveryMethod: method,
      binaryAlpha: true,
    }));
  }, []);

  const activeFrameSize = pipelineConfig.enabled
    ? pipelineConfig.resolution
    : 256;
  const effectiveExportScale: ExportScale = pipelineConfig.enabled
    ? exportScale
    : 1;
  const enabledFrameCount = Math.max(1, enabledFrames.length);

  const handleDownloadSheetPng = useCallback(async () => {
    if (!hasAnySprite || !source) return;
    try {
      await downloadPipelineSheetPng(displayFrames, source.name, {
        baseFrameSize: activeFrameSize,
        scale: effectiveExportScale,
        kind: 'albedo',
        crispPixels: pipelineConfig.enabled,
      });
    } catch {
      setNotice({
        kind: 'error',
        message: 'Could not pack transparent PNG sprite sheet.',
      });
    }
  }, [
    activeFrameSize,
    displayFrames,
    effectiveExportScale,
    hasAnySprite,
    pipelineConfig.enabled,
    source,
  ]);

  const handleDownloadNormalsPng = useCallback(async () => {
    if (!hasAnySprite || !source || !pipelineConfig.normalsEnabled) return;
    try {
      const framesWithNormals = await ensureNormalsForFrameItems(
        displayFrames,
        pipelineConfig,
      );
      await downloadPipelineSheetPng(framesWithNormals, source.name, {
        baseFrameSize: activeFrameSize,
        scale: effectiveExportScale,
        kind: 'normals',
        crispPixels: pipelineConfig.enabled,
      });
    } catch {
      setNotice({
        kind: 'error',
        message: 'Could not pack pixel-exact normal map sheet.',
      });
    }
  }, [
    activeFrameSize,
    displayFrames,
    effectiveExportScale,
    hasAnySprite,
    pipelineConfig,
    source,
  ]);

  const handleDownloadGif = useCallback(async () => {
    if (!hasAnySprite || !source) return;
    try {
      await downloadAnimatedGif(displayFrames, source.name, {
        baseFrameSize: activeFrameSize,
        scale: effectiveExportScale,
        fps,
        alphaThreshold: pipelineConfig.alphaThreshold,
        crispPixels: pipelineConfig.enabled,
      });
    } catch {
      setNotice({
        kind: 'error',
        message: 'Could not encode transparent animated GIF.',
      });
    }
  }, [
    activeFrameSize,
    displayFrames,
    effectiveExportScale,
    fps,
    hasAnySprite,
    pipelineConfig.alphaThreshold,
    pipelineConfig.enabled,
    source,
  ]);

  const handleDownloadZip = useCallback(async () => {
    if (!hasAnySprite || !source) return;
    try {
      await downloadSpriteZipBundle({
        frames: displayFrames,
        character: source.name,
        view,
        actionLabel: displayActionLabel,
        baseFrameSize: activeFrameSize,
        scale: effectiveExportScale,
        fps,
        crispPixels: pipelineConfig.enabled,
        pivotNormalize: pipelineConfig.pivotNormalize,
        paletteColors: qaReport.activePalette,
      });
    } catch {
      setNotice({
        kind: 'error',
        message: 'Could not pack ZIP sprite bundle.',
      });
    }
  }, [
    activeFrameSize,
    displayActionLabel,
    displayFrames,
    effectiveExportScale,
    fps,
    hasAnySprite,
    pipelineConfig.enabled,
    pipelineConfig.pivotNormalize,
    qaReport.activePalette,
    source,
    view,
  ]);

  const handleDownloadGodotTres = useCallback(() => {
    if (!hasAnySprite || !source) return;
    downloadGodotTres({
      character: source.name,
      actionLabel: displayActionLabel,
      frameSize: activeFrameSize,
      scale: effectiveExportScale,
      fps,
      frames: displayFrames,
    });
  }, [
    activeFrameSize,
    displayActionLabel,
    displayFrames,
    effectiveExportScale,
    fps,
    hasAnySprite,
    source,
  ]);

  const handleDownloadAtlasJson = useCallback(() => {
    if (!hasAnySprite || !source) return;
    downloadScaledAtlasJson({
      character: source.name,
      view,
      actionLabel: displayActionLabel,
      frameSize: activeFrameSize,
      scale: effectiveExportScale,
      fps,
      frames: displayFrames,
      pivotNormalize: pipelineConfig.pivotNormalize,
    });
  }, [
    activeFrameSize,
    displayActionLabel,
    displayFrames,
    effectiveExportScale,
    fps,
    hasAnySprite,
    pipelineConfig.pivotNormalize,
    source,
    view,
  ]);

  const handleDownloadAsepriteJson = useCallback(() => {
    if (!hasAnySprite || !source) return;
    downloadAsepriteJson({
      character: source.name,
      view,
      actionLabel: displayActionLabel,
      frameSize: activeFrameSize,
      scale: effectiveExportScale,
      fps,
      frames: displayFrames,
    });
  }, [
    activeFrameSize,
    displayActionLabel,
    displayFrames,
    effectiveExportScale,
    fps,
    hasAnySprite,
    source,
    view,
  ]);

  const handleDownloadHex = useCallback(() => {
    if (!source || qaReport.activePalette.length === 0) return;
    downloadPaletteHex(source.name, qaReport.activePalette);
  }, [qaReport.activePalette, source]);

  const handleDownloadGpl = useCallback(() => {
    if (!source || qaReport.activePalette.length === 0) return;
    downloadPaletteGpl(source.name, qaReport.activePalette);
  }, [qaReport.activePalette, source]);

  const handleDownloadRecipe = useCallback(() => {
    if (!source) return;
    downloadPipelineRecipe({
      character: source.name,
      view,
      actionLabel: displayActionLabel,
      config: pipelineConfig,
      qa: qaReport,
      fps,
    });
  }, [displayActionLabel, fps, pipelineConfig, qaReport, source, view]);

  return (
    <div className="app-shell">
      <TopBar
        hasCharacter={Boolean(source)}
        hasAnySprite={hasAnySprite}
        savedCount={savedProjects.length}
        isSavingProject={isSavingProject}
        saveStatusLabel={saveStatusLabel}
        onReturnHome={handleReturnHome}
        onOpenLibrary={() => setLibraryOpen(true)}
        onQuickSaveProject={() =>
          void handleSaveProject(activeProjectId ?? undefined)
        }
        onOpenExamples={() => setExamplesOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
      />

      {!source ? (
        <EmptyStateHero
          onSelectFile={(file: File) => void handleSelectFile(file)}
          onOpenSketch={() => setSketchOpen(true)}
          onOpenInputEditor={() => setInputEditorOpen(true)}
          onOpenExamples={() => setExamplesOpen(true)}
          errorMessage={notice?.kind === 'error' ? notice.message : null}
        />
      ) : (
        <main className="workbench">
          <aside className="controls-col" aria-label="Sprite and pipeline controls">
            <UploadCard
              source={source}
              disabled={isBusy}
              onSelectFile={(file: File) => void handleSelectFile(file)}
              onOpenSketch={() => setSketchOpen(true)}
              onOpenInputEditor={() => setInputEditorOpen(true)}
              onClear={handleReturnHome}
            />

            <section className="panel settings-card" aria-label="Sprite settings">
              <div className="setting-group">
                <h2 className="panel-title">View</h2>
                <div className="segmented" role="radiogroup" aria-label="View">
                  {VIEWS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={view === v}
                      className={`seg-btn ${view === v ? 'is-active' : ''}`}
                      onClick={(e: { currentTarget: HTMLButtonElement }) => {
                        e.currentTarget.blur();
                        setView(v);
                      }}
                    >
                      {VIEW_LABELS[v]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-group">
                <label className="panel-title" htmlFor="sprite-action-input">
                  Action
                </label>
                <input
                  id="sprite-action-input"
                  type="text"
                  className="action-input"
                  value={actionInput}
                  maxLength={MAX_ACTION_LENGTH}
                  placeholder="Jump, wave, spin, cheer"
                  aria-describedby="sprite-action-hint"
                  disabled={isBusy}
                  onChange={(e: { target: HTMLInputElement }) =>
                    setActionInput(e.target.value)
                  }
                />
                <p id="sprite-action-hint" className="field-hint">
                  Do not submit sensitive or personal information.
                </p>
              </div>
            </section>

            <div className="cta-stack">
              <div className="grid-selector-box">
                <div className="pipe-field-row">
                  <span className="pipe-label">Sprite Grid</span>
                  <span className="panel-meta">
                    {getGridSpec(gridSize).frameCount} frames · ~
                    {getGridSpec(gridSize).rawCellPxOn1024}px/cell
                  </span>
                </div>
                <div
                  className="segmented grid-selector-row"
                  role="radiogroup"
                  aria-label="Sprite sheet grid size"
                >
                  {AVAILABLE_GRID_SIZES.map((sz) => {
                    const spec = getGridSpec(sz);
                    return (
                      <button
                        key={sz}
                        type="button"
                        role="radio"
                        aria-checked={gridSize === sz}
                        className={`seg-btn grid-seg-btn ${gridSize === sz ? 'is-active' : ''}`}
                        disabled={isBusy}
                        onClick={(e: { currentTarget: HTMLButtonElement }) => {
                          e.currentTarget.blur();
                          setGridSize(sz);
                        }}
                      >
                        <span>{spec.label}</span>
                        {spec.experimental && (
                          <span className="grid-exp-tag">Experimental</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className="field-hint grid-tradeoff-note">
                  Raw 1024px cell size: 2×2 = 512px · 3×3 = 341px · 4×4 = 256px.
                  Sheet: {formatCallCost(getGridSpec(gridSize).sheetCallCount)} ·
                  Cell regen: {formatCallCost(CELL_REGEN_CALL_COUNT)} · Chaining:{' '}
                  {formatCallCost(getGridSpec(gridSize).chainingCallCount)}.
                </p>
              </div>

              <div
                className="segmented gen-mode-switch"
                role="radiogroup"
                aria-label="Generation mode and API call cost"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={generationMode === 'sheet-2x2'}
                  className={`seg-btn ${generationMode === 'sheet-2x2' ? 'is-active' : ''}`}
                  disabled={isBusy}
                  onClick={(e: { currentTarget: HTMLButtonElement }) => {
                    e.currentTarget.blur();
                    setGenerationMode('sheet-2x2');
                  }}
                >
                  {getGridSpec(gridSize).label} Sheet (
                  {formatCallCost(getGridSpec(gridSize).sheetCallCount)})
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={generationMode === 'chaining'}
                  className={`seg-btn ${generationMode === 'chaining' ? 'is-active' : ''}`}
                  disabled={isBusy}
                  onClick={(e: { currentTarget: HTMLButtonElement }) => {
                    e.currentTarget.blur();
                    setGenerationMode('chaining');
                  }}
                >
                  Chaining ({formatCallCost(getGridSpec(gridSize).chainingCallCount)})
                </button>
              </div>

              <button
                type="button"
                className="btn btn-primary btn-generate"
                disabled={isBusy || retryCountdownSec > 0}
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  handleGeneratePrimary();
                }}
              >
                {isBusy ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>{phaseLabel || 'Generating sprites...'}</span>
                  </>
                ) : retryCountdownSec > 0 ? (
                  <span>Rate limited · retry in {retryCountdownSec}s</span>
                ) : generationMode === 'sheet-2x2' ? (
                  <span>
                    Generate {getGridSpec(gridSize).label} sheet (
                    {formatCallCost(getGridSpec(gridSize).sheetCallCount)})
                  </span>
                ) : (
                  <span>
                    Generate {getGridSpec(gridSize).label} chained (
                    {formatCallCost(getGridSpec(gridSize).chainingCallCount)})
                  </span>
                )}
              </button>

              {retryCountdownSec > 0 && (
                <div className="retry-countdown-banner" role="status" aria-live="polite">
                  <strong>Quota cooldown: {retryCountdownSec}s remaining.</strong> Your
                  character input, frames, and pipeline settings are preserved.
                </div>
              )}

              {lastGenerationCost && lastGenerationCost.upstreamAttempts > 0 && (
                <p className="field-hint" role="status">
                  Last run: {lastGenerationCost.logicalCalls} call
                  {lastGenerationCost.logicalCalls === 1 ? '' : 's'} ·{' '}
                  {lastGenerationCost.upstreamAttempts} upstream attempt
                  {lastGenerationCost.upstreamAttempts === 1 ? '' : 's'}{' '}
                  (includes server retries)
                </p>
              )}

              {notice && (
                <div className="inline-notice notice-error" role="alert">
                  <p>{notice.message}</p>
                </div>
              )}
            </div>

            {hasAnySprite && (
              <div className="rail-tabs-wrap">
                <div
                  className="segmented rail-tabs"
                  role="tablist"
                  aria-label="Advanced sprite tools"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftRailTab === 'pipeline'}
                    className={`seg-btn ${leftRailTab === 'pipeline' ? 'is-active' : ''}`}
                    onClick={(e: { currentTarget: HTMLButtonElement }) => {
                      e.currentTarget.blur();
                      setLeftRailTab('pipeline');
                    }}
                  >
                    Pipeline ·{' '}
                    {pipelineConfig.enabled
                      ? `${pipelineConfig.resolution}px`
                      : 'Raw'}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftRailTab === 'export'}
                    className={`seg-btn ${leftRailTab === 'export' ? 'is-active' : ''}`}
                    onClick={(e: { currentTarget: HTMLButtonElement }) => {
                      e.currentTarget.blur();
                      setLeftRailTab('export');
                    }}
                  >
                    Export · {activeFrameSize * effectiveExportScale}px
                  </button>
                </div>

                {leftRailTab === 'pipeline' ? (
                  <PipelinePanel
                    config={pipelineConfig}
                    qa={qaReport}
                    disabled={isBusy}
                    onChangeConfig={handleChangePipelineConfig}
                    onChangeStageRenderMode={setRenderMode}
                    onDownloadHex={handleDownloadHex}
                    onDownloadGpl={handleDownloadGpl}
                  />
                ) : (
                  <ExportCard
                    baseFrameSize={activeFrameSize}
                    enabledFrameCount={enabledFrameCount}
                    fps={fps}
                    exportScale={exportScale}
                    hasNormals={hasAnySprite && pipelineConfig.normalsEnabled}
                    pipelineEnabled={pipelineConfig.enabled}
                    disabled={isBusy}
                    onChangeScale={setExportScale}
                    onDownloadSheetPng={() => void handleDownloadSheetPng()}
                    onDownloadNormalsPng={() => void handleDownloadNormalsPng()}
                    onDownloadGif={() => void handleDownloadGif()}
                    onDownloadZip={() => void handleDownloadZip()}
                    onDownloadGodotTres={handleDownloadGodotTres}
                    onDownloadAtlasJson={handleDownloadAtlasJson}
                    onDownloadAsepriteJson={handleDownloadAsepriteJson}
                    onDownloadHex={handleDownloadHex}
                    onDownloadGpl={handleDownloadGpl}
                    onDownloadRecipe={handleDownloadRecipe}
                  />
                )}
              </div>
            )}
          </aside>

          <div className="stage-col">
            {hasAnySprite && (
              <div className="stage-mode-bar">
                <div
                  className="segmented stage-workspace-switch stage-workspace-switch-3"
                  role="tablist"
                  aria-label="Workspace view"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={stageTab === 'stage'}
                    className={`seg-btn stage-tab-btn ${stageTab === 'stage' ? 'is-active' : ''}`}
                    onClick={(e: { currentTarget: HTMLButtonElement }) => {
                      e.currentTarget.blur();
                      setStageTab('stage');
                    }}
                  >
                    Test Stage
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={stageTab === 'debugger'}
                    className={`seg-btn stage-tab-btn ${stageTab === 'debugger' ? 'is-active' : ''}`}
                    onClick={(e: { currentTarget: HTMLButtonElement }) => {
                      e.currentTarget.blur();
                      setStageTab('debugger');
                    }}
                  >
                    Frame Debugger
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={stageTab === 'pixel-studio'}
                    className={`seg-btn stage-tab-btn ${stageTab === 'pixel-studio' ? 'is-active' : ''}`}
                    onClick={(e: { currentTarget: HTMLButtonElement }) => {
                      e.currentTarget.blur();
                      setStageTab('pixel-studio');
                    }}
                  >
                    Pixel Studio
                  </button>
                </div>

                <div className="stage-mode-meta">
                  {(frameHistory.past.length > 0 ||
                    frameHistory.future.length > 0) && (
                    <div className="stage-history-mini">
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={frameHistory.past.length === 0}
                        title="Undo frame toggle, nudge, or pixel edit (Ctrl+Z)"
                        onClick={handleUndoFrameEdit}
                      >
                        Undo
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={frameHistory.future.length === 0}
                        title="Redo frame edit (Ctrl+Shift+Z)"
                        onClick={handleRedoFrameEdit}
                      >
                        Redo
                      </button>
                    </div>
                  )}
                  <span className="stage-mode-summary">
                    {enabledFrameCount}/{displayFrames.length} frames · {fps} FPS
                  </span>
                </div>
              </div>
            )}

            {stageTab === 'stage' || !hasAnySprite ? (
              <TestStage
                source={source}
                sprites={displaySprites}
                frames={displayFrames}
                fps={fps}
                pivotNormalize={pipelineConfig.pivotNormalize}
                view={view}
                backdrop={backdrop}
                renderMode={renderMode}
                normalInvertY={pipelineConfig.normalInvertY}
                canGenerateNormals={hasAnySprite && pipelineConfig.normalsEnabled}
                actionLabel={displayActionLabel}
                isBusy={isBusy}
                phaseLabel={phaseLabel}
                onChangeBackdrop={setBackdrop}
                onChangeRenderMode={setRenderMode}
                onGenerate={handleGeneratePrimary}
                onPixelizeDirect={() => void handlePixelizeDirect()}
                onActiveFrameChange={handleActiveFrameChange}
                stageHandleRef={stageHandleRef}
              />
            ) : stageTab === 'debugger' ? (
              <FrameDebugger
                frames={displayFrames}
                gridSize={gridSize}
                actionLabel={displayActionLabel}
                fps={fps}
                backdrop={backdrop}
                renderMode={renderMode}
                onionSkinMode={onionSkinMode}
                pipelineConfig={pipelineConfig}
                isBusy={isBusy}
                retryCountdownSec={retryCountdownSec}
                pendingCellRegen={pendingCellRegen}
                isRegeneratingCell={isRegeneratingCell}
                canUndo={frameHistory.past.length > 0}
                canRedo={frameHistory.future.length > 0}
                onUndo={handleUndoFrameEdit}
                onRedo={handleRedoFrameEdit}
                onNudgeFrame={handleNudgeFrame}
                onResetFrameOffset={handleResetFrameOffset}
                onOpenPixelEditorForFrame={handleOpenPixelStudioForFrame}
                onChangeFps={handleChangeFps}
                onChangeBackdrop={setBackdrop}
                onChangeOnionSkinMode={setOnionSkinMode}
                onToggleFrameEnabled={handleToggleFrameEnabled}
                onToggleAlphaCleanup={handleToggleDebuggerAlphaCleanup}
                onTogglePivotNormalize={handleToggleDebuggerPivotNormalize}
                onRegenerateCell={(cellIndex, frameId) =>
                  void handleRegenerateCell(cellIndex, frameId)
                }
                onAcceptPendingCell={() => void handleAcceptPendingCell()}
                onRejectPendingCell={handleRejectPendingCell}
              />
            ) : (
              <PixelStudioWorkspace
                frames={displayFrames}
                initialFrameId={pixelStudioFocusId}
                actionLabel={displayActionLabel}
                paletteHex={qaReport.activePalette}
                pipelineEnabled={pipelineConfig.enabled}
                embedded
                onEnablePipeline={() =>
                  setPipelineConfig((prev) => ({ ...prev, enabled: true }))
                }
                onSaveFrame={handleSavePixelEdit}
                onResetFrame={handleResetPixelEdit}
              />
            )}

            {(hasAnySprite || qaReport.status === 'error' || qaReport.frameCount > 0) && (
              <PipelineQaBar
                qa={qaReport}
                gridAdherence={gridAdherence}
                pipelineEnabled={pipelineConfig.enabled}
                hasManualEdits={hasManualEdits}
                isBusy={isBusy}
                retryCountdownSec={retryCountdownSec}
                onOpenPixelEditor={() =>
                  setPixelEditorFrameId(displayFrames[0]?.id ?? null)
                }
                onResetManualEdits={handleClearAllManualEdits}
                onEnableBinaryAlpha={() =>
                  setPipelineConfig((prev) => ({
                    ...prev,
                    binaryAlpha: true,
                  }))
                }
                onFallbackChaining={() => {
                  const fallbackGrid = gridAdherence?.gridSize ?? gridSize;
                  setGridSize(fallbackGrid);
                  setGenerationMode('chaining');
                  void handleGenerateChaining(fallbackGrid);
                }}
              />
            )}

            {stageTab === 'stage' && (
              <SpriteStrip
                frames={displayFrames}
                backdrop={backdrop}
                renderMode={renderMode}
                pipelineEnabled={pipelineConfig.enabled}
                actionLabel={displayActionLabel}
                pendingFrames={pendingFrames}
                isBusy={isBusy}
                onPreviewFrame={handlePreviewFrame}
                onRegenerateFrame={handleStripRegenerateFrame}
                onEditFrame={(frameId: string) =>
                  setPixelEditorFrameId(frameId)
                }
                stripContainerRef={stripContainerRef}
              />
            )}
          </div>
        </main>
      )}

      <ExamplesDrawer
        open={examplesOpen}
        activeExampleId={source?.exampleId}
        onClose={() => setExamplesOpen(false)}
        onSelectExample={(ex: ExamplePack) => void loadExamplePack(ex)}
      />

      <LibraryDrawer
        open={libraryOpen}
        projects={savedProjects}
        activeProjectId={activeProjectId}
        hasActiveWorkspace={Boolean(source && hasAnySprite)}
        isSaving={isSavingProject}
        onClose={() => setLibraryOpen(false)}
        onSaveCurrent={(overwriteId?: string) =>
          void handleSaveProject(overwriteId)
        }
        onLoadProject={(proj: SavedSpriteProject) =>
          void handleLoadProject(proj)
        }
        onDeleteProject={(id: string) => void handleDeleteProject(id)}
      />

      <PipelineGuideDrawer
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onApplyRecoveryPreset={handleApplyRecoveryPreset}
      />

      <SketchModal
        open={sketchOpen}
        onClose={() => setSketchOpen(false)}
        onApplySketch={handleApplySketch}
      />

      <InputEditorModal
        open={inputEditorOpen}
        activeImageUrl={source?.previewUrl ?? null}
        originalImageUrl={source?.originalPreviewUrl ?? source?.previewUrl ?? null}
        initialName={source?.name}
        onClose={() => setInputEditorOpen(false)}
        onApply={handleApplyInputEditor}
      />

      <PixelEditorModal
        open={pixelEditorFrameId !== null}
        initialFrameId={pixelEditorFrameId}
        frames={displayFrames}
        actionLabel={displayActionLabel}
        paletteHex={qaReport.activePalette}
        pipelineEnabled={pipelineConfig.enabled}
        onEnablePipeline={() =>
          setPipelineConfig((prev) => ({ ...prev, enabled: true }))
        }
        onClose={() => setPixelEditorFrameId(null)}
        onSaveFrame={handleSavePixelEdit}
        onResetFrame={handleResetPixelEdit}
      />
    </div>
  );
}

export default App;
