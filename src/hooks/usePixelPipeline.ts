import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { debounceMsForPipelineChange } from '../lib/dataLossGuards.ts';
import {
  createFrameItemsFromManifestAssets,
  createFrameItemsFromSpriteSet,
} from '../lib/frameStore.ts';
import {
  createErrorQaReport,
  ensureAlphaMasksForFrameItems,
  ensureNormalsForFrameItems,
  runPixelPipelineForFrames,
} from '../lib/pixelPipeline.ts';
import { getPoseManifest } from '../lib/sheet2x2.ts';
import {
  normalizeManifestFrames,
  normalizeSpriteFrames,
} from '../lib/spritePacker.ts';
import {
  DEFAULT_PIPELINE_CONFIG,
  type GridRecoveryMethod,
  type GridSize,
  type PipelineQaReport,
  type PixelPipelineConfig,
  type SpriteFrameItem,
  type SpriteFrameKey,
  type StageRenderMode,
} from '../types.ts';

export const EMPTY_QA: PipelineQaReport = {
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

export interface UsePixelPipelineArgs {
  baseFrames: SpriteFrameItem[];
  onClearManualEdits: () => void;
  rawFramesRef: MutableRefObject<
    Record<string, { base64: string; mimeType: string } | undefined>
  >;
  displayActionLabel: string;
  renderMode: StageRenderMode;
}

export function usePixelPipeline({
  baseFrames,
  onClearManualEdits,
  rawFramesRef,
  displayActionLabel,
  renderMode,
}: UsePixelPipelineArgs) {
  const [processedFrames, setProcessedFrames] = useState<SpriteFrameItem[]>([]);
  const [qaReport, setQaReport] = useState<PipelineQaReport>(EMPTY_QA);
  const [pipelineConfig, setPipelineConfigState] =
    useState<PixelPipelineConfig>(DEFAULT_PIPELINE_CONFIG);

  // The inputs that processedFrames was last built from
  const [settledInputs, setSettledInputs] = useState<{
    baseFrames: SpriteFrameItem[];
    config: PixelPipelineConfig;
    actionLabel: string;
  } | null>(null);
  const isPipelineSettled =
    settledInputs !== null &&
    settledInputs.baseFrames === baseFrames &&
    settledInputs.config === pipelineConfig &&
    settledInputs.actionLabel === displayActionLabel;

  const pipelineConfigRef = useRef<PixelPipelineConfig>(pipelineConfig);
  pipelineConfigRef.current = pipelineConfig;

  const pipelineRunSeqRef = useRef(0);
  const skipNextPipelinePassRef = useRef(false);
  const lastPipelineDepsRef = useRef<{
    baseFrames: SpriteFrameItem[];
    config: PixelPipelineConfig;
    actionLabel: string;
  } | null>(null);

  const setPipelineConfig = useCallback(
    (nextOrUpdater: SetStateAction<PixelPipelineConfig>) => {
      const prev = pipelineConfigRef.current;
      const next =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(prev)
          : nextOrUpdater;
      pipelineConfigRef.current = next;
      setPipelineConfigState(next);
    },
    [],
  );

  // Run deterministic client-side pixel pipeline reactively with 100ms debounce on slider & debugger toggles
  useEffect(() => {
    const seq = ++pipelineRunSeqRef.current;
    const prevDeps = lastPipelineDepsRef.current;
    const pivotChanged =
      Boolean(prevDeps) &&
      prevDeps!.config.pivotNormalize !== pipelineConfig.pivotNormalize;
    // Debounce slider config changes and Action-label typing (a label-only
    // change otherwise reruns the whole pipeline per keystroke, P1-1).
    const debounceMs = prevDeps
      ? debounceMsForPipelineChange({
          baseFramesChanged: prevDeps.baseFrames !== baseFrames,
          debouncedConfigChanged: isDebouncedConfigChange(
            prevDeps.config,
            pipelineConfig,
          ),
          actionLabelChanged: prevDeps.actionLabel !== displayActionLabel,
        })
      : 0;

    const inputs = {
      baseFrames,
      config: pipelineConfig,
      actionLabel: displayActionLabel,
    };
    lastPipelineDepsRef.current = inputs;

    // Accepting a palette-locked single-cell regen already updated processedFrames + QA
    // without touching other frames' RGBA buffers — skip re-fitting k-means on this commit.
    if (skipNextPipelinePassRef.current) {
      skipNextPipelinePassRef.current = false;
      setSettledInputs(inputs);
      return;
    }

    if (baseFrames.length === 0) {
      setProcessedFrames([]);
      setQaReport(EMPTY_QA);
      setSettledInputs(inputs);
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
        setSettledInputs(inputs);
      } catch (err) {
        if (cancelled || seq !== pipelineRunSeqRef.current) return;
        const detail =
          err instanceof Error
            ? err.message
            : 'Pixel pipeline processing failed.';
        console.error('[pixel-pipeline] processing error:', err);
        setProcessedFrames([]);
        setQaReport(createErrorQaReport(detail));
        setSettledInputs(inputs);
      }
    };

    if (debounceMs > 0) {
      const timer = window.setTimeout(() => {
        void execute();
      }, debounceMs);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    void execute();
    return () => {
      cancelled = true;
    };
  }, [baseFrames, displayActionLabel, pipelineConfig, rawFramesRef]);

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

  // Sibling state updates: never update frames inside setPipelineConfig's updater
  const handleChangePipelineConfig = useCallback(
    (updater: (prev: PixelPipelineConfig) => PixelPipelineConfig) => {
      const prev = pipelineConfigRef.current;
      const next = updater(prev);
      pipelineConfigRef.current = next;
      setPipelineConfigState(next);
      if (next.resolution !== prev.resolution) {
        onClearManualEdits();
      }
    },
    [onClearManualEdits],
  );

  const handleToggleDebuggerAlphaCleanup = useCallback(
    (checked: boolean) => {
      setPipelineConfig((prev) => {
        if (!prev.enabled && checked) {
          return { ...prev, enabled: true, binaryAlpha: true };
        }
        return { ...prev, binaryAlpha: checked };
      });
    },
    [setPipelineConfig],
  );

  const handleToggleDebuggerPivotNormalize = useCallback(
    (checked: boolean) => {
      setPipelineConfig((prev) => ({ ...prev, pivotNormalize: checked }));
    },
    [setPipelineConfig],
  );

  const handleApplyRecoveryPreset = useCallback(
    (method: GridRecoveryMethod) => {
      setPipelineConfig((prev) => ({
        ...prev,
        enabled: true,
        recoveryMethod: method,
        binaryAlpha: true,
      }));
    },
    [setPipelineConfig],
  );

  const handleEnablePipeline = useCallback(() => {
    setPipelineConfig((prev) => ({ ...prev, enabled: true }));
  }, [setPipelineConfig]);

  const handleEnableBinaryAlpha = useCallback(() => {
    setPipelineConfig((prev) => ({ ...prev, binaryAlpha: true }));
  }, [setPipelineConfig]);

  return {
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
  };
}
