import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  AttemptLedger,
  preRunRestoreTarget,
  type GenerationCostSummary,
} from '../lib/dataLossGuards.ts';
import {
  createFrameItemsFromManifestAssets,
  createFrameItemsFromSpriteSet,
  EMPTY_FRAME_HISTORY,
  getActiveFrameLayer,
  hasFrameImage,
  isLegacyFrameKey,
  spriteSetFromFrameItems,
  updateFrameManualEdit,
  type FrameHistoryState,
} from '../lib/frameStore.ts';
import {
  generateGridFrame,
  generateSheetGrid,
  generateTransparentSpriteFrame,
  NanoBananaApiError,
  regenerateSingleCell,
} from '../lib/nanoBanana3.ts';
import {
  createImageDataFromImage,
  ensureNormalsForFrameItems,
  generateAlphaDiagnosticMask,
  imageDataToDataUrl,
  processSingleCellWithLockedPalette,
  replaceFrameItemWithLockedPalette,
} from '../lib/pixelPipeline.ts';
import {
  CHAINING_BEAT2_FRAMES,
  composeCurrentSheetGridBase64,
  decodeAndSliceSheetGrid,
  evaluateRegenScaleCheck,
  formatCallCost,
  getGridSpec,
  getManifestCellByKeyForGrid,
  getManifestCellForGrid,
  getPoseManifest,
} from '../lib/sheet2x2.ts';
import {
  fetchUrlAsBase64,
  loadImageElement,
  normalizeManifestFrames,
  normalizeSpriteFrames,
} from '../lib/spritePacker.ts';
import {
  FRAME_LABELS,
  FRAME_ORDER,
  type GameView,
  type GenerationMode,
  type GridAdherenceReport,
  type GridSize,
  type PendingCellRegen,
  type PipelineQaReport,
  type PixelPipelineConfig,
  type SourceInput,
  type SpriteFrameItem,
  type SpriteFrameKey,
  type StageRenderMode,
  type StageWorkspaceTab,
} from '../types.ts';

export type { GenerationCostSummary };

interface PreRunFrames {
  frames: SpriteFrameItem[];
  rawFrames: Record<string, { base64: string; mimeType: string } | undefined>;
  gridAdherence: GridAdherenceReport | null;
}

export interface UseSpriteGenerationArgs {
  source: SourceInput | null;
  view: GameView;
  gridSize: GridSize;
  generationMode: GenerationMode;
  displayActionLabel: string;
  baseFrames: SpriteFrameItem[];
  baseFramesRef: MutableRefObject<SpriteFrameItem[]>;
  displayFrames: SpriteFrameItem[];
  pipelineConfig: PixelPipelineConfig;
  qaReport: PipelineQaReport;
  renderMode: StageRenderMode;
  rawFramesRef: MutableRefObject<
    Record<string, { base64: string; mimeType: string } | undefined>
  >;
  skipNextPipelinePassRef: MutableRefObject<boolean>;
  resolveSourceBase64: (
    currentSource: SourceInput,
  ) => Promise<{ base64: string; mimeType: string }>;
  setBaseFrames: Dispatch<SetStateAction<SpriteFrameItem[]>>;
  setProcessedFrames: Dispatch<SetStateAction<SpriteFrameItem[]>>;
  setQaReport: Dispatch<SetStateAction<PipelineQaReport>>;
  setPipelineConfig: Dispatch<SetStateAction<PixelPipelineConfig>>;
  setFrameHistory: Dispatch<SetStateAction<FrameHistoryState>>;
  setStageTab: Dispatch<SetStateAction<StageWorkspaceTab>>;
  setErrorNotice: (message: string | null) => void;
  /** Bump when a run replaces the sprite, invalidating queued saves (P1-3). */
  onSpriteIdentityChange: () => void;
}

export function useSpriteGeneration({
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
  onSpriteIdentityChange,
}: UseSpriteGenerationArgs) {
  const [pendingFrames, setPendingFrames] = useState<Set<string>>(
    () => new Set(),
  );
  const [phaseLabel, setPhaseLabel] = useState<string>('');
  const [lastGenerationCost, setLastGenerationCost] =
    useState<GenerationCostSummary | null>(null);
  const [gridAdherence, setGridAdherence] =
    useState<GridAdherenceReport | null>(null);
  const [pendingCellRegen, setPendingCellRegen] =
    useState<PendingCellRegen | null>(null);
  const [isRegeneratingCell, setIsRegeneratingCell] = useState(false);
  const [retryCountdownSec, setRetryCountdownSec] = useState(0);

  // Attempt ledger: every upstream call is tracked from dispatch to settle
  // so cancelled in-flight calls (which may still bill) land in the
  // "Last run" accounting exactly once (P1-4).
  const attemptLedgerRef = useRef(new AttemptLedger());
  const abortRef = useRef<AbortController | null>(null);
  // Memento of the workspace taken when a run starts, so Cancel — and now
  // failure too — can put it back (P1-4).
  const preRunFramesRef = useRef<PreRunFrames | null>(null);

  const isBusy = pendingFrames.size > 0 || isRegeneratingCell;

  const syncGenerationCost = useCallback(() => {
    setLastGenerationCost(attemptLedgerRef.current.summary());
  }, []);

  const beginGenerationRun = useCallback(
    (logicalCalls: number) => {
      attemptLedgerRef.current.begin(logicalCalls);
      syncGenerationCost();
    },
    [syncGenerationCost],
  );

  /** Wrap one upstream call so its attempts are recorded on settle. */
  const trackUpstreamCall = useCallback(
    async <T extends { attempts?: number }>(
      call: () => Promise<T>,
    ): Promise<T> => {
      const ledger = attemptLedgerRef.current;
      const callId = ledger.startCall();
      try {
        const result = await call();
        ledger.settleCall(callId, result.attempts ?? 1);
        return result;
      } catch (err) {
        const attempts =
          err instanceof NanoBananaApiError ? err.attempts : undefined;
        ledger.settleCall(callId, attempts);
        throw err;
      } finally {
        syncGenerationCost();
      }
    },
    [syncGenerationCost],
  );

  const rememberPreRunFrames = useCallback(() => {
    preRunFramesRef.current = {
      frames: baseFramesRef.current,
      rawFrames: { ...rawFramesRef.current },
      gridAdherence,
    };
  }, [baseFramesRef, gridAdherence, rawFramesRef]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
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

  // Attempts are recorded by trackUpstreamCall on settle; this only drives
  // the 429 cooldown countdown.
  const applyRateLimitIfNeeded = useCallback((err: unknown) => {
    if (err instanceof NanoBananaApiError && err.status === 429) {
      const waitSec = Math.max(1, err.retryAfterSeconds ?? 15);
      setRetryCountdownSec((prev) => Math.max(prev, waitSec));
    }
  }, []);

  /**
   * One restore path for cancel and failure (P1-4): put the pre-run sprite
   * back when it had an image; when it had none, keep whatever has already
   * been drawn (and paid for). Returns true when a restore happened.
   */
  const restorePreRunFrames = useCallback((): boolean => {
    const preRun = preRunRestoreTarget(preRunFramesRef.current, hasFrameImage);
    if (!preRun) return false;
    rawFramesRef.current = preRun.rawFrames;
    setGridAdherence(preRun.gridAdherence);
    setBaseFrames(preRun.frames);
    return true;
  }, [rawFramesRef, setBaseFrames]);

  /** Restore after a partial failure and say so in the notice. */
  const failureNoticeWithRestore = useCallback(
    (detail: string): string =>
      restorePreRunFrames()
        ? `${detail} Your previous sprite was restored.`
        : detail,
    [restorePreRunFrames],
  );

  /** Abort in-flight calls, recording them as possibly-billed attempts. */
  const abortAndRecordCancelled = useCallback(() => {
    attemptLedgerRef.current.cancelInFlight();
    syncGenerationCost();
    abortRef.current?.abort();
    abortRef.current = null;
  }, [syncGenerationCost]);

  // Aborts in-flight requests and resets transient generation UI state for workspace switches
  const resetGenerationState = useCallback(() => {
    abortAndRecordCancelled();
    preRunFramesRef.current = null;
    setPendingFrames(new Set());
    setIsRegeneratingCell(false);
    setPendingCellRegen(null);
    setGridAdherence(null);
    setPhaseLabel('');
  }, [abortAndRecordCancelled]);

  // User-triggered cancellation: restores the frames from before the run. When
  // there were none, keeps whatever has already been drawn (and paid for).
  const handleCancelGeneration = useCallback(() => {
    if (!abortRef.current && pendingFrames.size === 0 && !isRegeneratingCell) {
      return;
    }
    abortAndRecordCancelled();
    setPendingFrames(new Set());
    setIsRegeneratingCell(false);
    setPhaseLabel('');
    setErrorNotice(null);
    restorePreRunFrames();
    preRunFramesRef.current = null;
  }, [
    abortAndRecordCancelled,
    isRegeneratingCell,
    pendingFrames.size,
    restorePreRunFrames,
    setErrorNotice,
  ]);

  // Direct local CPU ($0) pixelization of uploaded image without invoking AI generation
  const handlePixelizeDirect = useCallback(async () => {
    if (isBusy || !source) return;
    setErrorNotice(null);
    onSpriteIdentityChange();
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
      setErrorNotice('Could not prepare image for local pixel pipeline.');
    }
  }, [
    displayActionLabel,
    isBusy,
    onSpriteIdentityChange,
    pipelineConfig.pivotNormalize,
    rawFramesRef,
    resolveSourceBase64,
    setBaseFrames,
    setErrorNotice,
    setPipelineConfig,
    source,
  ]);

  // Phase 3 & 4: Single-call N×N (2×2 default, 3×3 / 4×4 experimental) sprite sheet generation
  const handleGenerateSheet = useCallback(async () => {
    if (isBusy || !source || retryCountdownSec > 0) return;
    setErrorNotice(null);
    setPendingCellRegen(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    rememberPreRunFrames();

    const targetGrid = gridSize;
    const spec = getGridSpec(targetGrid);
    const manifest = getPoseManifest(targetGrid);
    const actionForRun = displayActionLabel;
    const pivotNormalizeForRun = pipelineConfig.pivotNormalize;
    setPendingFrames(new Set(manifest.map((c) => c.key)));
    beginGenerationRun(spec.sheetCallCount);
    onSpriteIdentityChange();
    setPhaseLabel(
      `Drawing ${spec.label} sprite sheet (${formatCallCost(spec.sheetCallCount)})...`,
    );

    try {
      const srcData = await resolveSourceBase64(source);
      if (controller.signal.aborted) return;

      const sheetResult = await trackUpstreamCall(() => generateSheetGrid({
        referenceBase64: srcData.base64,
        referenceMimeType: srcData.mimeType,
        view,
        gridSize: targetGrid,
        actionLabel: actionForRun,
        signal: controller.signal,
      }));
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
        const normalized = await normalizeSpriteFrames(
          legacyRaw,
          actionForRun,
          { pivotNormalize: pivotNormalizeForRun },
        );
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
      // Failure restores the pre-run sprite exactly like cancel (P1-4);
      // raw captures may already have been replaced before the failure.
      const restored = restorePreRunFrames();
      setErrorNotice(
        restored ? `${detail} Your previous sprite was restored.` : detail,
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        preRunFramesRef.current = null;
        setPendingFrames(new Set());
        setPhaseLabel('');
      }
    }
  }, [
    applyRateLimitIfNeeded,
    beginGenerationRun,
    displayActionLabel,
    gridSize,
    isBusy,
    pipelineConfig.pivotNormalize,
    rawFramesRef,
    trackUpstreamCall,
    onSpriteIdentityChange,
    rememberPreRunFrames,
    resolveSourceBase64,
    restorePreRunFrames,
    retryCountdownSec,
    setBaseFrames,
    setErrorNotice,
    setFrameHistory,
    source,
    view,
  ]);

  // Stock two-beat chaining fallback for 2×2 (4 calls), 3×3 (9 calls), or 4×4 (16 calls)
  const handleGenerateChaining = useCallback(
    async (overrideGrid?: GridSize) => {
      if (isBusy || !source || retryCountdownSec > 0) return;
      setErrorNotice(null);
      setPendingCellRegen(null);
      setGridAdherence(null);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      rememberPreRunFrames();

      const targetGrid = overrideGrid ?? gridSize;
      const spec = getGridSpec(targetGrid);
      const manifest = getPoseManifest(targetGrid);
      const actionForRun = displayActionLabel;
      const pivotNormalizeForRun = pipelineConfig.pivotNormalize;

      setPendingFrames(new Set(manifest.map((c) => c.key)));
      beginGenerationRun(spec.chainingCallCount);
      onSpriteIdentityChange();
      setPhaseLabel(`Drawing idle anchor (1/${spec.chainingCallCount})...`);

      try {
        const srcData = await resolveSourceBase64(source);
        if (controller.signal.aborted) return;

        if (targetGrid === 2) {
          // Stock 2×2 two-beat chaining (1 idle + 3 parallel = 4 calls)
          const idleResult = await trackUpstreamCall(() => generateTransparentSpriteFrame({
            referenceBase64: srcData.base64,
            referenceMimeType: srcData.mimeType,
            view,
            frame: 'idle',
            actionLabel: actionForRun,
            signal: controller.signal,
          }));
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
                const res = await trackUpstreamCall(() => generateTransparentSpriteFrame({
                  referenceBase64: idleResult.base64,
                  referenceMimeType: idleResult.mimeType,
                  view,
                  frame: frameKey,
                  actionLabel: actionForRun,
                  signal: controller.signal,
                }));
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
            setErrorNotice(failureNoticeWithRestore(rateLimitMessage));
          } else if (failures.length > 0) {
            setErrorNotice(
              failureNoticeWithRestore(
                `Could not finish ${failures.join(', ')}. Hover a frame to regenerate it.`,
              ),
            );
          }
          return;
        }

        // Extended 3×3 (9 calls) or 4×4 (16 calls) chaining fallback
        const anchorCell = manifest[0];
        const anchorResult = await trackUpstreamCall(() => generateGridFrame({
          referenceBase64: srcData.base64,
          referenceMimeType: srcData.mimeType,
          view,
          gridSize: targetGrid,
          cellIndex: anchorCell.cellIndex,
          actionLabel: actionForRun,
          signal: controller.signal,
        }));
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
                const res = await trackUpstreamCall(() => generateGridFrame({
                  referenceBase64: anchorResult.base64,
                  referenceMimeType: anchorResult.mimeType,
                  view,
                  gridSize: targetGrid,
                  cellIndex: cell.cellIndex,
                  actionLabel: actionForRun,
                  signal: controller.signal,
                }));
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
          setErrorNotice(failureNoticeWithRestore(rateLimitMessage));
        } else if (failures.length > 0) {
          setErrorNotice(
            failureNoticeWithRestore(
              `Could not finish ${failures.join(', ')}. Use Frame Debugger to regenerate individual cells.`,
            ),
          );
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        applyRateLimitIfNeeded(err);
        const detail =
          err instanceof Error ? err.message : 'Sprite generation failed.';
        console.warn('[sprite-hop] generation notice:', detail);
        // The idle anchor may already have replaced the sprite; failure
        // restores the pre-run sprite exactly like cancel (P1-4).
        const restored = restorePreRunFrames();
        setErrorNotice(
          restored ? `${detail} Your previous sprite was restored.` : detail,
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          preRunFramesRef.current = null;
          setPendingFrames(new Set());
          setPhaseLabel('');
        }
      }
    },
    [
      applyRateLimitIfNeeded,
      beginGenerationRun,
      displayActionLabel,
      gridSize,
      isBusy,
      pipelineConfig.pivotNormalize,
      rawFramesRef,
      trackUpstreamCall,
      failureNoticeWithRestore,
      onSpriteIdentityChange,
      rememberPreRunFrames,
      resolveSourceBase64,
      restorePreRunFrames,
      retryCountdownSec,
      setBaseFrames,
      setErrorNotice,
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
      setErrorNotice(null);
      setPendingCellRegen(null);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      rememberPreRunFrames();

      const actionForRun = displayActionLabel;
      const frameTitle =
        frameKey === 'jump' ? actionForRun : FRAME_LABELS[frameKey];

      setPendingFrames(new Set([frameKey]));
      beginGenerationRun(1);
      onSpriteIdentityChange();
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

        const res = await trackUpstreamCall(() => generateTransparentSpriteFrame({
          referenceBase64: reference.base64,
          referenceMimeType: reference.mimeType,
          view,
          frame: frameKey,
          actionLabel: actionForRun,
          signal: controller.signal,
        }));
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
        const restored = restorePreRunFrames();
        setErrorNotice(
          restored ? `${detail} Your previous sprite was restored.` : detail,
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          preRunFramesRef.current = null;
          setPendingFrames(new Set());
          setPhaseLabel('');
        }
      }
    },
    [
      applyRateLimitIfNeeded,
      baseFrames,
      beginGenerationRun,
      displayActionLabel,
      isBusy,
      pipelineConfig.pivotNormalize,
      rawFramesRef,
      trackUpstreamCall,
      onSpriteIdentityChange,
      rememberPreRunFrames,
      resolveSourceBase64,
      restorePreRunFrames,
      retryCountdownSec,
      setBaseFrames,
      setErrorNotice,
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
        (displayFrames.length === 16
          ? 4
          : displayFrames.length === 9
            ? 3
            : gridSize);
      const manifestCell = getManifestCellForGrid(targetGridSize, cellIndex);

      setErrorNotice(null);
      setPendingCellRegen(null);
      beginGenerationRun(1);
      onSpriteIdentityChange();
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

        const regenRes = await trackUpstreamCall(() => regenerateSingleCell({
          characterBase64: charRef.base64,
          characterMimeType: charRef.mimeType,
          sheetBase64: sheetRef.base64,
          sheetMimeType: sheetRef.mimeType,
          view,
          gridSize: targetGridSize,
          cellIndex,
          actionLabel: actionForRun,
          signal: controller.signal,
        }));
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

        // ±20% scale check on the RAW candidate before normalization (P1-9)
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

        // Locked palette from config/pipeline (full set), not the top-64 QA sample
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
        setErrorNotice(detail);
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsRegeneratingCell(false);
      }
    },
    [
      applyRateLimitIfNeeded,
      beginGenerationRun,
      displayActionLabel,
      displayFrames,
      gridSize,
      isBusy,
      pipelineConfig,
      onSpriteIdentityChange,
      qaReport.lockedPalette,
      trackUpstreamCall,
      resolveSourceBase64,
      retryCountdownSec,
      setErrorNotice,
      source,
      view,
    ],
  );

  const handleAcceptPendingCell = useCallback(async () => {
    if (!pendingCellRegen) return;
    const pending = pendingCellRegen;
    onSpriteIdentityChange();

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
      setErrorNotice(detail);
    }
  }, [
    displayFrames,
    onSpriteIdentityChange,
    pendingCellRegen,
    pipelineConfig,
    rawFramesRef,
    renderMode,
    setBaseFrames,
    setErrorNotice,
    setProcessedFrames,
    setQaReport,
    skipNextPipelinePassRef,
  ]);

  const handleRejectPendingCell = useCallback(() => {
    setPendingCellRegen(null);
  }, []);

  const handleStripRegenerateFrame = useCallback(
    (item: SpriteFrameItem) => {
      const targetGrid: GridSize =
        item.gridSize ??
        (displayFrames.length === 16
          ? 4
          : displayFrames.length === 9
            ? 3
            : gridSize);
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
      setStageTab,
    ],
  );

  return {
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
    handleGenerateSheet,
    handleGenerateChaining,
    handleGeneratePrimary,
    handleRegenerateFrame,
    handleRegenerateCell,
    handleAcceptPendingCell,
    handleRejectPendingCell,
    handleStripRegenerateFrame,
  };
}
