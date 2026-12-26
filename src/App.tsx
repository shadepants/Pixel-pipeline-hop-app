import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EmptyStateHero } from './components/EmptyStateHero.tsx';
import { ExamplesDrawer } from './components/ExamplesDrawer.tsx';
import { ExportCard } from './components/ExportCard.tsx';
import { FrameDebugger } from './components/FrameDebugger.tsx';
import { FrameTimeline } from './components/FrameTimeline.tsx';
import { GenerationControls } from './components/GenerationControls.tsx';
import { InputEditorModal } from './components/InputEditorModal.tsx';
import {
  InspectorHost,
  type InspectorTab,
  type InspectorTabInfo,
} from './components/InspectorHost.tsx';
import { LibraryDrawer } from './components/LibraryDrawer.tsx';
import { MobileNav } from './components/MobileNav.tsx';
import { PipelineGuideDrawer } from './components/PipelineGuideDrawer.tsx';
import { PipelinePanel } from './components/PipelinePanel.tsx';
import { PipelineQaBar } from './components/PipelineQaBar.tsx';
import {
  PixelStudioWorkspace,
  type PixelStudioHandle,
} from './components/PixelStudio.tsx';
import { RunStatusBar } from './components/RunStatusBar.tsx';
import { SketchModal } from './components/SketchModal.tsx';
import { TestStage, type TestStageHandle } from './components/TestStage.tsx';
import { TopBar } from './components/TopBar.tsx';
import { UploadCard } from './components/UploadCard.tsx';
import { NARROW_QUERY, useMediaQuery } from './hooks/useMediaQuery.ts';
import { usePixelPipeline } from './hooks/usePixelPipeline.ts';
import { useProjectLibrary } from './hooks/useProjectLibrary.ts';
import { useSettledActions } from './hooks/useSettledActions.ts';
import { useSpriteExports } from './hooks/useSpriteExports.ts';
import { useSpriteGeneration } from './hooks/useSpriteGeneration.ts';
import { useTheme } from './hooks/useTheme.ts';
import type { ExportScale } from './lib/engineExporters.ts';
import {
  captureFrameEditSnapshot,
  clampFps,
  clearAllManualEdits,
  createFrameItemsFromSpriteSet,
  DEFAULT_FPS,
  EMPTY_FRAME_HISTORY,
  getEnabledFrames,
  hasFrameImage,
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
import type { SavedSpriteProject } from './lib/projectLibrary.ts';
import { DEFAULT_ACTION_LABEL, formatActionDisplay } from './lib/prompts.ts';
import {
  fetchUrlAsBase64,
  loadImageElement,
  prepareUploadImage,
  stripDataUrlPrefix,
} from './lib/spritePacker.ts';
import {
  FRAME_ORDER,
  type ExamplePack,
  type GameView,
  type GenerationMode,
  type GridSize,
  type OnionSkinMode,
  type PixelPipelineConfig,
  type SourceInput,
  type SpriteFrameItem,
  type SpriteSet,
  type StageBackdrop,
  type StageRenderMode,
  type StageWorkspaceTab,
} from './types.ts';

type InlineNotice = { kind: 'error'; message: string } | null;

export function App() {
  const [source, setSource] = useState<SourceInput | null>(null);
  const [view, setView] = useState<GameView>('platformer');
  const [actionInput, setActionInput] = useState<string>(DEFAULT_ACTION_LABEL);

  // Dynamic N-frame store (single source of truth for Test Stage, Frame Debugger, Pipeline, and Exports)
  const [baseFrames, setBaseFrames] = useState<SpriteFrameItem[]>([]);

  // Shared live workbench controls across Test Stage, Frame Debugger, and Exporters
  const [stageTab, setStageTab] = useState<StageWorkspaceTab>('stage');
  const [fps, setFps] = useState<number>(DEFAULT_FPS);
  const [onionSkinMode, setOnionSkinMode] = useState<OnionSkinMode>('off');
  const [backdrop, setBackdrop] = useState<StageBackdrop>('dark');
  const [renderMode, setRenderMode] = useState<StageRenderMode>('sprite');
  const [exportScale, setExportScale] = useState<ExportScale>(4);
  const [notice, setNotice] = useState<InlineNotice>(null);

  const [examplesOpen, setExamplesOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [sketchOpen, setSketchOpen] = useState(false);
  const [inputEditorOpen, setInputEditorOpen] = useState(false);
  const [pixelStudioFocusId, setPixelStudioFocusId] = useState<string | null>(
    null,
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('create');
  const [sheetOpen, setSheetOpen] = useState(false);
  const isNarrow = useMediaQuery(NARROW_QUERY);
  const { theme, toggleTheme } = useTheme();

  // Frame-level Undo/Redo history & grid/generation mode selection
  const [frameHistory, setFrameHistory] =
    useState<FrameHistoryState>(EMPTY_FRAME_HISTORY);
  const [gridSize, setGridSize] = useState<GridSize>(2);
  const [generationMode, setGenerationMode] =
    useState<GenerationMode>('sheet-2x2');

  const rawFramesRef = useRef<
    Record<string, { base64: string; mimeType: string } | undefined>
  >({});
  const baseFramesRef = useRef<SpriteFrameItem[]>(baseFrames);
  baseFramesRef.current = baseFrames;
  const loadSeqRef = useRef(0);
  // Workspace identity for queued save/export (P1-3): bumps whenever the
  // sprite a queued action was aimed at is replaced — character switch,
  // generation, pixelize, input apply — so stale actions drop with a
  // notice instead of landing on the new sprite.
  const [workspaceIdentity, setWorkspaceIdentity] = useState(0);
  const workspaceIdentityRef = useRef(0);
  const stripContainerRef = useRef<HTMLDivElement | null>(null);
  const stageHandleRef = useRef<TestStageHandle | null>(null);
  const pixelStudioHandleRef = useRef<PixelStudioHandle | null>(null);

  const setErrorNotice = useCallback((message: string | null) => {
    setNotice(message ? { kind: 'error', message } : null);
  }, []);

  const bumpWorkspaceIdentity = useCallback(() => {
    workspaceIdentityRef.current += 1;
    setWorkspaceIdentity(workspaceIdentityRef.current);
  }, []);

  const beginWorkspaceLoad = useCallback(() => {
    loadSeqRef.current += 1;
    bumpWorkspaceIdentity();
    return loadSeqRef.current;
  }, [bumpWorkspaceIdentity]);

  const isCurrentWorkspaceLoad = useCallback(
    (token: number) => loadSeqRef.current === token,
    [],
  );

  const displayActionLabel = useMemo(
    () => formatActionDisplay(actionInput),
    [actionInput],
  );

  const commitFrameMutation = useCallback(
    (mutator: (prev: SpriteFrameItem[]) => SpriteFrameItem[]) => {
      const current = baseFramesRef.current;
      const next = mutator(current);
      if (next === current) return;
      const snapshot = captureFrameEditSnapshot(current);
      // Update the ref now so a second change in the same event builds on this one
      baseFramesRef.current = next;
      setFrameHistory((hist) => pushFrameHistory(hist, snapshot));
      setBaseFrames(next);
    },
    [],
  );

  const handleClearAllManualEdits = useCallback(() => {
    commitFrameMutation((prev) =>
      prev.some((f) => f.manualEdit) ? clearAllManualEdits(prev) : prev,
    );
  }, [commitFrameMutation]);

  const commitPendingPixelEdits = useCallback(() => {
    pixelStudioHandleRef.current?.commitPendingEdits();
  }, []);

  // One guard for every path that would discard unapplied Pixel Studio
  // strokes because committing them is impossible or meaningless there
  // (character switch, reset edits/frame). Data-preserving default: ask,
  // and only discard on an explicit yes (P1-1).
  const confirmDiscardPendingPixelEdits = useCallback(
    (actionDescription: string): boolean => {
      const handle = pixelStudioHandleRef.current;
      if (!handle?.hasPendingEdits()) return true;
      const confirmed = window.confirm(
        `You have unapplied Pixel Studio edits. ${actionDescription} will discard them. Continue?`,
      );
      if (confirmed) handle.discardPendingEdits();
      return confirmed;
    },
    [],
  );

  const {
    isPipelineSettled,
    processedFrames,
    setProcessedFrames,
    qaReport,
    setQaReport,
    pipelineConfig,
    setPipelineConfig,
    skipNextPipelinePassRef,
    handleChangePipelineConfig,
    handleToggleDebuggerAlphaCleanup,
    handleToggleDebuggerPivotNormalize,
    handleApplyRecoveryPreset,
    handleEnablePipeline,
    handleEnableBinaryAlpha,
  } = usePixelPipeline({
    baseFrames,
    onClearManualEdits: handleClearAllManualEdits,
    rawFramesRef,
    displayActionLabel,
    renderMode,
  });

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

  const {
    pendingFrames,
    phaseLabel,
    lastGenerationCost,
    gridAdherence,
    pendingCellRegen,
    setPendingCellRegen,
    isRegeneratingCell,
    retryCountdownSec,
    isBusy,
    resetGenerationState,
    handleCancelGeneration,
    handlePixelizeDirect,
    handleGenerateChaining,
    handleGeneratePrimary,
    handleRegenerateCell,
    handleAcceptPendingCell,
    handleRejectPendingCell,
    handleStripRegenerateFrame,
  } = useSpriteGeneration({
    source,
    view,
    gridSize,
    generationMode,
    displayActionLabel,
    baseFrames,
    baseFramesRef,
    displayFrames,
    pipelineConfig,
    qaReport,
    renderMode,
    rawFramesRef,
    skipNextPipelinePassRef,
    resolveSourceBase64,
    setBaseFrames,
    setProcessedFrames,
    setQaReport,
    setPipelineConfig,
    setFrameHistory,
    setStageTab,
    setErrorNotice,
    onSpriteIdentityChange: bumpWorkspaceIdentity,
  });

  const {
    savedProjects,
    activeProjectId,
    setActiveProjectId,
    isSavingProject,
    saveStatusLabel,
    handleSaveProject,
    handleLoadProject,
    handleDeleteProject,
  } = useProjectLibrary({
    source,
    hasAnySprite,
    displayFrames,
    displayActionLabel,
    view,
    gridSize,
    fps,
    exportScale,
    generationMode,
    pipelineConfig,
    rawFramesRef,
    beginWorkspaceLoad,
    isCurrentWorkspaceLoad,
    resetGenerationState,
    setSource,
    setView,
    setGridSize,
    setActionInput,
    setFps,
    setExportScale,
    setGenerationMode,
    setPipelineConfig,
    setBaseFrames,
    setFrameHistory,
    setPixelStudioFocusId,
    setRenderMode,
    setStageTab,
    setLibraryOpen,
    setErrorNotice,
  });

  const resetWorkspaceState = useCallback(
    (options?: { clearFrames?: boolean; resetStageTab?: boolean }) => {
      resetGenerationState();
      setSheetOpen(false);
      rawFramesRef.current = {};
      setFrameHistory(EMPTY_FRAME_HISTORY);
      setActiveProjectId(null);
      setPixelStudioFocusId(null);
      setRenderMode('sprite');
      setNotice(null);
      if (options?.clearFrames) {
        setBaseFrames([]);
        setProcessedFrames([]);
      }
      if (options?.resetStageTab) {
        setStageTab('stage');
      }
    },
    [resetGenerationState, setActiveProjectId, setProcessedFrames],
  );

  const handleReturnHome = useCallback(() => {
    if (!confirmDiscardPendingPixelEdits('Going home')) return;
    beginWorkspaceLoad();
    resetWorkspaceState({ clearFrames: true, resetStageTab: true });
    setSource(null);
    setActionInput(DEFAULT_ACTION_LABEL);
  }, [
    beginWorkspaceLoad,
    confirmDiscardPendingPixelEdits,
    resetWorkspaceState,
  ]);

  const loadExamplePack = useCallback(
    async (example: ExamplePack) => {
      if (!confirmDiscardPendingPixelEdits('Opening another character')) {
        return;
      }
      const loadToken = beginWorkspaceLoad();
      resetWorkspaceState({ clearFrames: false, resetStageTab: false });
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

      if (!isCurrentWorkspaceLoad(loadToken)) return;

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
    },
    [
      beginWorkspaceLoad,
      confirmDiscardPendingPixelEdits,
      isCurrentWorkspaceLoad,
      resetWorkspaceState,
    ],
  );

  const handleSelectFile = useCallback(
    async (file: File) => {
      const loadToken = beginWorkspaceLoad();
      try {
        const prepared = await prepareUploadImage(file);
        if (!isCurrentWorkspaceLoad(loadToken)) return;
        if (!confirmDiscardPendingPixelEdits('Opening another character')) {
          return;
        }
        const cleanName =
          file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() ||
          'Custom sprite';
        resetWorkspaceState({ clearFrames: true, resetStageTab: true });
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
      } catch {
        if (!isCurrentWorkspaceLoad(loadToken)) return;
        setErrorNotice(
          'Could not read that image file. Try a PNG, JPEG, or WebP.',
        );
      }
    },
    [
      beginWorkspaceLoad,
      confirmDiscardPendingPixelEdits,
      isCurrentWorkspaceLoad,
      resetWorkspaceState,
      setErrorNotice,
    ],
  );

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

  const handleApplySketch = useCallback(
    (dataUrl: string) => {
      if (!confirmDiscardPendingPixelEdits('Opening another character')) {
        return;
      }
      beginWorkspaceLoad();
      const { base64, mimeType } = stripDataUrlPrefix(dataUrl);
      resetWorkspaceState({ clearFrames: true, resetStageTab: true });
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
    },
    [
      beginWorkspaceLoad,
      confirmDiscardPendingPixelEdits,
      resetWorkspaceState,
    ],
  );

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
      // Source changed: a queued save/export aimed at the old input must
      // not land with the new one (P1-3).
      bumpWorkspaceIdentity();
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
    [bumpWorkspaceIdentity, setPendingCellRegen],
  );

  const handleActiveFrameChange = useCallback((frame: string) => {
    const container = stripContainerRef.current;
    if (!container) return;
    const cells = container.querySelectorAll<HTMLElement>('[data-frame]');
    cells.forEach((cell) => {
      cell.dataset.active = cell.dataset.frame === frame ? 'true' : 'false';
    });
  }, []);

  const handlePreviewFrame = useCallback((frameKey: string) => {
    stageHandleRef.current?.previewFrame(frameKey);
  }, []);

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
      if (!confirmDiscardPendingPixelEdits('Resetting this frame')) return;
      commitFrameMutation((prev) => updateFrameManualEdit(prev, frameId, null));
    },
    [commitFrameMutation, confirmDiscardPendingPixelEdits],
  );

  const handleResetAllManualEdits = useCallback(() => {
    if (!confirmDiscardPendingPixelEdits('Resetting edits')) return;
    handleClearAllManualEdits();
  }, [confirmDiscardPendingPixelEdits, handleClearAllManualEdits]);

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
    sketchOpen,
    stageTab,
  ]);

  const handleOpenPixelStudioForFrame = useCallback((frameId?: string) => {
    setPixelStudioFocusId(frameId ?? null);
    setStageTab('pixel-studio');
  }, []);

  // Pixel Studio unmounts or reloads after each of these, so save strokes first
  const handleChangeStageTab = useCallback(
    (tab: StageWorkspaceTab) => {
      commitPendingPixelEdits();
      setStageTab(tab);
    },
    [commitPendingPixelEdits],
  );

  const handlePanelConfigChange = useCallback(
    (updater: (prev: PixelPipelineConfig) => PixelPipelineConfig) => {
      commitPendingPixelEdits();
      handleChangePipelineConfig(updater);
    },
    [commitPendingPixelEdits, handleChangePipelineConfig],
  );

  const handleGenerateFromControls = useCallback(() => {
    commitPendingPixelEdits();
    setSheetOpen(false);
    handleGeneratePrimary();
  }, [commitPendingPixelEdits, handleGeneratePrimary]);

  const handleChangeFps = useCallback((nextFps: number) => {
    setFps(clampFps(nextFps));
  }, []);

  const activeFrameSize = pipelineConfig.enabled
    ? pipelineConfig.resolution
    : 256;
  const effectiveExportScale: ExportScale = pipelineConfig.enabled
    ? exportScale
    : 1;
  const enabledFrameCount = Math.max(1, enabledFrames.length);

  const inspectorTabs: readonly InspectorTabInfo[] = [
    { id: 'create', label: 'Create' },
    {
      id: 'pipeline',
      label: 'Pipeline',
      badge: pipelineConfig.enabled ? `${pipelineConfig.resolution}px` : 'Raw',
      disabled: !hasAnySprite,
    },
    {
      id: 'export',
      label: 'Export',
      badge: `${activeFrameSize * effectiveExportScale}px`,
      disabled: !hasAnySprite,
    },
  ];
  const activeInspectorTab: InspectorTab = hasAnySprite
    ? inspectorTab
    : 'create';
  const isCreateVisible =
    activeInspectorTab === 'create' && (!isNarrow || sheetOpen);
  const isOverlayOpen =
    examplesOpen ||
    guideOpen ||
    libraryOpen ||
    sketchOpen ||
    inputEditorOpen;

  const handleCloseSheet = useCallback(() => setSheetOpen(false), []);

  const handleOpenInspectorTab = useCallback((tab: InspectorTab) => {
    setInspectorTab(tab);
    setSheetOpen(true);
  }, []);

  const handleShowStage = useCallback(() => {
    setSheetOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const {
    handleDownloadSheetPng,
    handleDownloadNormalsPng,
    handleDownloadGif,
    handleDownloadZip,
    handleDownloadGodotTres,
    handleDownloadAtlasJson,
    handleDownloadAsepriteJson,
    handleDownloadHex,
    handleDownloadGpl,
    handleDownloadRecipe,
  } = useSpriteExports({
    source,
    hasAnySprite,
    displayFrames,
    displayActionLabel,
    view,
    fps,
    activeFrameSize,
    effectiveExportScale,
    pipelineConfig,
    qaReport,
    setErrorNotice,
  });

  // Every save and export goes through here, so none can miss unapplied
  // strokes. Actions bind to the workspace identity at click time; if the
  // sprite changes before the pipeline settles they drop with a notice
  // instead of landing on the new sprite (P1-3).
  const runWhenSettled = useSettledActions(
    {
      save: handleSaveProject,
      sheetPng: handleDownloadSheetPng,
      normalsPng: handleDownloadNormalsPng,
      gif: handleDownloadGif,
      zip: handleDownloadZip,
      godotTres: handleDownloadGodotTres,
      atlasJson: handleDownloadAtlasJson,
      asepriteJson: handleDownloadAsepriteJson,
      hex: handleDownloadHex,
      gpl: handleDownloadGpl,
      recipe: handleDownloadRecipe,
    },
    isPipelineSettled,
    workspaceIdentity,
    (dropped) => {
      const labels: Record<string, string> = {
        save: 'save',
        sheetPng: 'sheet PNG export',
        normalsPng: 'normals PNG export',
        gif: 'GIF export',
        zip: 'ZIP export',
        godotTres: 'Godot export',
        atlasJson: 'atlas JSON export',
        asepriteJson: 'Aseprite JSON export',
        hex: 'palette HEX export',
        gpl: 'palette GPL export',
        recipe: 'recipe export',
      };
      const names = dropped.map((d) => labels[d.name] ?? d.name).join(', ');
      setErrorNotice(
        `Queued ${names} cancelled — the sprite changed before it could run. Run it again if you still want it.`,
      );
    },
  );
  const runWithLatestEdits: typeof runWhenSettled = (name, arg) => {
    commitPendingPixelEdits();
    runWhenSettled(name, arg);
  };

  return (
    <div className="app-shell">
      <TopBar
        theme={theme}
        onToggleTheme={toggleTheme}
        hasCharacter={Boolean(source)}
        hasAnySprite={hasAnySprite}
        savedCount={savedProjects.length}
        isSavingProject={isSavingProject}
        saveStatusLabel={saveStatusLabel}
        onReturnHome={handleReturnHome}
        onOpenLibrary={() => setLibraryOpen(true)}
        onQuickSaveProject={() =>
          runWithLatestEdits('save', activeProjectId ?? undefined)
        }
        onOpenExamples={() => setExamplesOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
      />

      {!source ? (
        <EmptyStateHero
          onSelectFile={(file: File) => void handleSelectFile(file)}
          onOpenSketch={() => setSketchOpen(true)}
          onOpenInputEditor={() => setInputEditorOpen(true)}
          onSelectExample={(ex: ExamplePack) => void loadExamplePack(ex)}
          errorMessage={notice?.kind === 'error' ? notice.message : null}
        />
      ) : (
        <main className="workbench">
          <InspectorHost
            tabs={inspectorTabs}
            activeTab={activeInspectorTab}
            isNarrow={isNarrow}
            sheetOpen={sheetOpen}
            closeOnEscape={!isOverlayOpen}
            onSelectTab={setInspectorTab}
            onCloseSheet={handleCloseSheet}
          >
            {activeInspectorTab === 'create' && (
              <>
                <UploadCard
                  source={source}
                  disabled={isBusy}
                  onSelectFile={(file: File) => void handleSelectFile(file)}
                  onOpenSketch={() => setSketchOpen(true)}
                  onOpenInputEditor={() => setInputEditorOpen(true)}
                  onClear={handleReturnHome}
                />

                <GenerationControls
                  view={view}
                  actionInput={actionInput}
                  gridSize={gridSize}
                  generationMode={generationMode}
                  isBusy={isBusy}
                  phaseLabel={phaseLabel}
                  retryCountdownSec={retryCountdownSec}
                  lastGenerationCost={lastGenerationCost}
                  errorMessage={notice?.kind === 'error' ? notice.message : null}
                  onChangeView={setView}
                  onChangeActionInput={setActionInput}
                  onChangeGridSize={setGridSize}
                  onChangeGenerationMode={setGenerationMode}
                  onGeneratePrimary={handleGenerateFromControls}
                  onCancelGeneration={handleCancelGeneration}
                />
              </>
            )}
            {activeInspectorTab === 'pipeline' && (
              <PipelinePanel
                config={pipelineConfig}
                qa={qaReport}
                disabled={isBusy}
                hasPixelEdits={() =>
                  hasManualEdits ||
                  Boolean(pixelStudioHandleRef.current?.hasPendingEdits())
                }
                onChangeConfig={handlePanelConfigChange}
                onChangeStageRenderMode={setRenderMode}
                onDownloadHex={() => runWithLatestEdits('hex')}
                onDownloadGpl={() => runWithLatestEdits('gpl')}
              />
            )}
            {activeInspectorTab === 'export' && (
              <ExportCard
                baseFrameSize={activeFrameSize}
                enabledFrameCount={enabledFrameCount}
                fps={fps}
                exportScale={exportScale}
                hasNormals={hasAnySprite && pipelineConfig.normalsEnabled}
                pipelineEnabled={pipelineConfig.enabled}
                disabled={isBusy}
                onChangeScale={setExportScale}
                onDownloadSheetPng={() => runWithLatestEdits('sheetPng')}
                onDownloadNormalsPng={() => runWithLatestEdits('normalsPng')}
                onDownloadGif={() => runWithLatestEdits('gif')}
                onDownloadZip={() => runWithLatestEdits('zip')}
                onDownloadGodotTres={() => runWithLatestEdits('godotTres')}
                onDownloadAtlasJson={() => runWithLatestEdits('atlasJson')}
                onDownloadAsepriteJson={() => runWithLatestEdits('asepriteJson')}
                onDownloadHex={() => runWithLatestEdits('hex')}
                onDownloadGpl={() => runWithLatestEdits('gpl')}
                onDownloadRecipe={() => runWithLatestEdits('recipe')}
              />
            )}
          </InspectorHost>

          <div className="stage-col">
            {!isCreateVisible && (
              <RunStatusBar
                isBusy={isBusy}
                phaseLabel={phaseLabel}
                retryCountdownSec={retryCountdownSec}
                errorMessage={notice?.kind === 'error' ? notice.message : null}
                onCancel={handleCancelGeneration}
              />
            )}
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
                      handleChangeStageTab('stage');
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
                      handleChangeStageTab('debugger');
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
                      handleChangeStageTab('pixel-studio');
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
                onGenerate={() => {
                  commitPendingPixelEdits();
                  handleGeneratePrimary();
                }}
                onPixelizeDirect={() => {
                  commitPendingPixelEdits();
                  void handlePixelizeDirect();
                }}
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
                onBackToStage={() => handleChangeStageTab('stage')}
                onEnablePipeline={handleEnablePipeline}
                onSaveFrame={handleSavePixelEdit}
                onResetFrame={handleResetPixelEdit}
                studioHandleRef={pixelStudioHandleRef}
              />
            )}

            {(hasAnySprite ||
              qaReport.status === 'error' ||
              qaReport.frameCount > 0) && (
              <PipelineQaBar
                qa={qaReport}
                gridAdherence={gridAdherence}
                pipelineEnabled={pipelineConfig.enabled}
                hasManualEdits={hasManualEdits}
                isBusy={isBusy}
                retryCountdownSec={retryCountdownSec}
                defaultExpanded={!isNarrow}
                onOpenPixelEditor={
                  stageTab === 'pixel-studio'
                    ? undefined
                    : () => handleOpenPixelStudioForFrame(displayFrames[0]?.id)
                }
                onResetManualEdits={handleResetAllManualEdits}
                onEnableBinaryAlpha={() => {
                  commitPendingPixelEdits();
                  handleEnableBinaryAlpha();
                }}
                onFallbackChaining={() => {
                  commitPendingPixelEdits();
                  const fallbackGrid = gridAdherence?.gridSize ?? gridSize;
                  setGridSize(fallbackGrid);
                  setGenerationMode('chaining');
                  void handleGenerateChaining(fallbackGrid);
                }}
              />
            )}

            {stageTab === 'stage' && (
              <FrameTimeline
                frames={displayFrames}
                backdrop={backdrop}
                renderMode={renderMode}
                pipelineEnabled={pipelineConfig.enabled}
                actionLabel={displayActionLabel}
                pendingFrames={pendingFrames}
                isBusy={isBusy}
                onPreviewFrame={handlePreviewFrame}
                onRegenerateFrame={handleStripRegenerateFrame}
                fps={fps}
                onChangeFps={handleChangeFps}
                onOpenDebugger={() => handleChangeStageTab('debugger')}
                onToggleFrameEnabled={handleToggleFrameEnabled}
                onEditFrame={handleOpenPixelStudioForFrame}
                stripContainerRef={stripContainerRef}
              />
            )}
          </div>

          <MobileNav
            tabs={inspectorTabs}
            openTab={sheetOpen ? activeInspectorTab : null}
            onShowStage={handleShowStage}
            onOpenTab={handleOpenInspectorTab}
          />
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
          runWithLatestEdits('save', overwriteId)
        }
        onLoadProject={(proj: SavedSpriteProject) => {
          if (!confirmDiscardPendingPixelEdits('Opening another character')) {
            return;
          }
          void handleLoadProject(proj);
        }}
        onDeleteProject={(id: string) => void handleDeleteProject(id)}
      />

      <PipelineGuideDrawer
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        onApplyRecoveryPreset={(method) => {
          commitPendingPixelEdits();
          handleApplyRecoveryPreset(method);
        }}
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
    </div>
  );
}

export default App;
