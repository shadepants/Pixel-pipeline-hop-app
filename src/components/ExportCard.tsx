import type { ExportScale } from '../lib/engineExporters.ts';

const SCALES: readonly ExportScale[] = [1, 2, 4, 8];

interface ExportCardProps {
  baseFrameSize: number;
  enabledFrameCount?: number;
  fps?: number;
  exportScale: ExportScale;
  hasNormals: boolean;
  pipelineEnabled: boolean;
  disabled: boolean;
  onChangeScale: (scale: ExportScale) => void;
  onDownloadSheetPng: () => void;
  onDownloadNormalsPng: () => void;
  onDownloadGif: () => void;
  onDownloadZip: () => void;
  onDownloadGodotTres: () => void;
  onDownloadAtlasJson: () => void;
  onDownloadAsepriteJson: () => void;
  onDownloadHex: () => void;
  onDownloadGpl: () => void;
  onDownloadRecipe: () => void;
}

export function ExportCard({
  baseFrameSize,
  enabledFrameCount = 4,
  fps = 8,
  exportScale,
  hasNormals,
  pipelineEnabled,
  disabled,
  onChangeScale,
  onDownloadSheetPng,
  onDownloadNormalsPng,
  onDownloadGif,
  onDownloadZip,
  onDownloadGodotTres,
  onDownloadAtlasJson,
  onDownloadAsepriteJson,
  onDownloadHex,
  onDownloadGpl,
  onDownloadRecipe,
}: ExportCardProps) {
  const effectiveScale = pipelineEnabled ? exportScale : 1;
  const frameCount = Math.max(1, enabledFrameCount);
  const outW = baseFrameSize * effectiveScale * frameCount;
  const outH = baseFrameSize * effectiveScale;

  return (
    <section className="panel export-card" aria-label="Export game assets">
      <div className="panel-head">
        <h2 className="panel-title">Engine Export</h2>
        <span className="panel-meta">
          {outW} × {outH} RGBA · {fps} FPS
        </span>
      </div>

      {pipelineEnabled && (
        <div className="pipe-field export-scale-row">
          <span className="pipe-label">Integer Scale</span>
          <div className="segmented segmented-mini" role="group" aria-label="Export integer scale">
            {SCALES.map((s) => (
              <button
                key={s}
                type="button"
                className={`seg-btn ${exportScale === s ? 'is-active' : ''}`}
                disabled={disabled}
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  onChangeScale(s);
                }}
              >
                {s}×
              </button>
            ))}
          </div>
        </div>
      )}

      <h3 className="export-group-title">Image &amp; animation</h3>
      <div className="export-actions">
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={disabled}
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onDownloadSheetPng();
          }}
        >
          Sheet PNG
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={disabled || !hasNormals}
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onDownloadNormalsPng();
          }}
        >
          Normals _n.png
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={disabled}
          title="Export transparent animated GIF89a (infinite loop, disposal 2)"
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onDownloadGif();
          }}
        >
          Animated GIF
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={disabled}
          title="Export ZIP bundle (individual frame PNGs, packed sheet PNG, Atlas JSON, palette.hex)"
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onDownloadZip();
          }}
        >
          ZIP Bundle
        </button>
      </div>

      <h3 className="export-group-title">Game engines</h3>
      <div className="export-engine-grid">
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={disabled}
          title="Export Godot 4 SpriteFrames .tres (sheet PNG must be placed at res://assets/sprites/ — not engine-validated)"
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onDownloadGodotTres();
          }}
        >
          Godot 4 .tres
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={disabled}
          title="Export PixiJS Atlas JSON (animations + anchors)"
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onDownloadAtlasJson();
          }}
        >
          PixiJS JSON
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={disabled}
          title="Export Aseprite JSON (array format, frameTags)"
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onDownloadAsepriteJson();
          }}
        >
          Aseprite JSON
        </button>
      </div>

      <h3 className="export-group-title">Palette &amp; recipe</h3>
      <div className="export-meta-row">
        <button
          type="button"
          className="quiet-action-link"
          disabled={disabled}
          onClick={onDownloadHex}
        >
          palette.hex
        </button>
        <button
          type="button"
          className="quiet-action-link"
          disabled={disabled}
          onClick={onDownloadGpl}
        >
          palette.gpl
        </button>
        <button
          type="button"
          className="quiet-action-link"
          disabled={disabled}
          onClick={onDownloadRecipe}
        >
          CLI Recipe
        </button>
      </div>
    </section>
  );
}
