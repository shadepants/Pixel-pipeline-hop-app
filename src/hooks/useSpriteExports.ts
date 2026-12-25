import { useCallback } from 'react';
import {
  downloadAsepriteJson,
  downloadGodotTres,
  downloadPaletteGpl,
  downloadPaletteHex,
  downloadPipelineRecipe,
  downloadPipelineSheetPng,
  downloadScaledAtlasJson,
  type ExportScale,
} from '../lib/engineExporters.ts';
import { downloadAnimatedGif } from '../lib/gifExporter.ts';
import { ensureNormalsForFrameItems } from '../lib/pixelPipeline.ts';
import { downloadSpriteZipBundle } from '../lib/zipExporter.ts';
import type {
  GameView,
  PipelineQaReport,
  PixelPipelineConfig,
  SourceInput,
  SpriteFrameItem,
} from '../types.ts';

export interface UseSpriteExportsArgs {
  source: SourceInput | null;
  hasAnySprite: boolean;
  displayFrames: SpriteFrameItem[];
  displayActionLabel: string;
  view: GameView;
  fps: number;
  activeFrameSize: number;
  effectiveExportScale: ExportScale;
  pipelineConfig: PixelPipelineConfig;
  qaReport: PipelineQaReport;
  setErrorNotice: (message: string | null) => void;
}

export function useSpriteExports({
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
}: UseSpriteExportsArgs) {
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
      setErrorNotice('Could not pack transparent PNG sprite sheet.');
    }
  }, [
    activeFrameSize,
    displayFrames,
    effectiveExportScale,
    hasAnySprite,
    pipelineConfig.enabled,
    setErrorNotice,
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
      setErrorNotice('Could not pack pixel-exact normal map sheet.');
    }
  }, [
    activeFrameSize,
    displayFrames,
    effectiveExportScale,
    hasAnySprite,
    pipelineConfig,
    setErrorNotice,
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
      setErrorNotice('Could not encode transparent animated GIF.');
    }
  }, [
    activeFrameSize,
    displayFrames,
    effectiveExportScale,
    fps,
    hasAnySprite,
    pipelineConfig.alphaThreshold,
    pipelineConfig.enabled,
    setErrorNotice,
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
      setErrorNotice('Could not pack ZIP sprite bundle.');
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
    setErrorNotice,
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

  return {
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
  };
}
