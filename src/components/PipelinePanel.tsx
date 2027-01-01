import { useRef, useState } from 'react';
import { PALETTE_PRESETS, parsePaletteTextDetailed } from '../lib/oklab.ts';
import type {
  DitherMode,
  GridRecoveryMethod,
  OutlineMode,
  PalettePresetId,
  PipelineQaReport,
  PixelPipelineConfig,
  PixelResolution,
  StageRenderMode,
} from '../types.ts';

type PipelineTab = 'grid' | 'palette' | 'alpha' | 'normals';

const RESOLUTIONS: readonly PixelResolution[] = [16, 24, 32, 48, 64];

const RECOVERY_OPTIONS: readonly {
  id: GridRecoveryMethod;
  label: string;
  hint: string;
}[] = [
  {
    id: 'shared-mesh',
    label: 'Uniform Median',
    hint: 'Uniform grid cell sampling using luminance-median pixel selection to avoid muddy edge blending.',
  },
  {
    id: 'structure-vote',
    label: 'Bucket Mode + Glint',
    hint: '4-bit RGB bucket majority voting per cell with bright specular/eye glint preservation.',
  },
  {
    id: 'outline-expand',
    label: 'Edge Darken + Median',
    hint: 'Expands high-contrast dark edges before uniform median downsampling for crisp 16–32px readability.',
  },
  {
    id: 'nearest-snap',
    label: 'Center-Pixel Snap',
    hint: 'Direct cell-center nearest-neighbor sample; pair with Binary 1-Bit Alpha to avoid fringe.',
  },
];

const DITHER_OPTIONS: readonly { id: DitherMode; label: string }[] = [
  { id: 'none', label: 'Off' },
  { id: 'bayer2', label: 'Bayer 2×2' },
  { id: 'bayer4', label: 'Bayer 4×4' },
];

const OUTLINE_OPTIONS: readonly { id: OutlineMode; label: string }[] = [
  { id: 'none', label: 'Off' },
  { id: 'ink', label: 'Ink' },
  { id: 'tinted', label: 'Tinted' },
];

interface PipelinePanelProps {
  config: PixelPipelineConfig;
  qa: PipelineQaReport;
  disabled: boolean;
  hasPixelEdits: () => boolean;
  onChangeConfig: (updater: (prev: PixelPipelineConfig) => PixelPipelineConfig) => void;
  onChangeStageRenderMode: (mode: StageRenderMode) => void;
  onDownloadHex: () => void;
  onDownloadGpl: () => void;
}

export function PipelinePanel({
  config,
  qa,
  disabled,
  hasPixelEdits,
  onChangeConfig,
  onChangeStageRenderMode,
  onDownloadHex,
  onDownloadGpl,
}: PipelinePanelProps) {
  const [activeTab, setActiveTab] = useState<PipelineTab>('grid');
  const paletteFileRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importInfo, setImportInfo] = useState<string | null>(null);
  const [pendingResolution, setPendingResolution] =
    useState<PixelResolution | null>(null);

  const applyResolution = (resolution: PixelResolution) => {
    setPendingResolution(null);
    onChangeConfig((prev) => ({ ...prev, resolution }));
  };

  const handlePickResolution = (resolution: PixelResolution) => {
    if (resolution === config.resolution) {
      setPendingResolution(null);
    } else if (hasPixelEdits()) {
      setPendingResolution(resolution);
    } else {
      applyResolution(resolution);
    }
  };

  const selectedRecovery =
    RECOVERY_OPTIONS.find((r) => r.id === config.recoveryMethod) ??
    RECOVERY_OPTIONS[0];

  const handleImportPaletteFile = async (file: File) => {
    try {
      const text = await file.text();
      const { colors, ignoredLines } = parsePaletteTextDetailed(text);
      if (colors.length < 2) {
        setImportInfo(null);
        setImportError(
          ignoredLines > 0
            ? `File needs at least 2 valid .hex or .gpl colors (${ignoredLines} line${ignoredLines === 1 ? '' : 's'} ignored).`
            : 'File needs at least 2 valid .hex or .gpl colors.',
        );
        return;
      }
      setImportError(null);
      if (ignoredLines > 0) {
        const msg = `Imported ${Math.min(colors.length, 64)} colors (${ignoredLines} unparseable line${ignoredLines === 1 ? '' : 's'} ignored).`;
        setImportInfo(msg);
        console.info(`[palette-import] ${msg}`);
      } else {
        setImportInfo(`Imported ${Math.min(colors.length, 64)} colors.`);
      }
      onChangeConfig((prev) => ({
        ...prev,
        enabled: true,
        paletteId: 'custom',
        customPaletteHex: colors.slice(0, 64),
      }));
    } catch {
      setImportInfo(null);
      setImportError('Could not read palette file.');
    }
  };

  return (
    <section className="panel pipeline-card" aria-label="Pixel pipeline controls">
      <div className="panel-head pipeline-head">
        <div>
          <h2 className="panel-title">Pixel Pipeline</h2>
          <span className="panel-submeta">Local CPU · $0 post-process</span>
        </div>
        <div
          className="segmented segmented-mini"
          role="group"
          aria-label="Pipeline mode"
        >
          <button
            type="button"
            className={`seg-btn ${!config.enabled ? 'is-active' : ''}`}
            disabled={disabled}
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onChangeConfig((prev) => ({ ...prev, enabled: false }));
            }}
          >
            Raw
          </button>
          <button
            type="button"
            className={`seg-btn ${config.enabled ? 'is-active' : ''}`}
            disabled={disabled}
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onChangeConfig((prev) => ({ ...prev, enabled: true }));
            }}
          >
            1× Pixel
          </button>
        </div>
      </div>

      {!config.enabled ? (
        <div className="pipeline-bypass-box">
          <p className="pipeline-bypass-text">
            Enable <strong>1× Pixel</strong> to snap painterly 256px sprites onto a
            true 1× grid with binary alpha, shared OKLab palette lock, and
            pixel-exact normal maps.
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-compact pipeline-enable-btn"
            disabled={disabled}
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onChangeConfig((prev) => ({ ...prev, enabled: true }));
            }}
          >
            Snap to {config.resolution}×{config.resolution} true 1×
          </button>
        </div>
      ) : (
        <div className="pipeline-body">
          <div
            className="pipeline-tabs"
            role="tablist"
            aria-label="Pipeline stage tabs"
          >
            {(
              [
                ['grid', 'Grid'],
                ['palette', 'Palette'],
                ['alpha', 'Alpha'],
                ['normals', 'Normals'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={activeTab === tabId}
                className={`pipeline-tab-btn ${activeTab === tabId ? 'is-active' : ''}`}
                onClick={(e: { currentTarget: HTMLButtonElement }) => {
                  e.currentTarget.blur();
                  setActiveTab(tabId);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'grid' && (
            <div className="pipeline-tab-panel" role="tabpanel">
              <div className="pipe-field">
                <div className="pipe-field-row">
                  <span className="pipe-label">1× Grid Size</span>
                  <span className="panel-meta">
                    {config.resolution}×{config.resolution} px
                  </span>
                </div>
                <div
                  className="segmented segmented-5"
                  role="group"
                  aria-label="Target pixel resolution"
                >
                  {RESOLUTIONS.map((res) => (
                    <button
                      key={res}
                      type="button"
                      className={`seg-btn ${config.resolution === res ? 'is-active' : ''}`}
                      onClick={(e: { currentTarget: HTMLButtonElement }) => {
                        e.currentTarget.blur();
                        handlePickResolution(res);
                      }}
                    >
                      {res}
                    </button>
                  ))}
                </div>
                {pendingResolution !== null && (
                  <div className="inline-notice resolution-confirm" role="alert">
                    <p>
                      Switching to {pendingResolution}×{pendingResolution}{' '}
                      clears your manual pixel edits. To get them back, switch
                      back to {config.resolution}×{config.resolution}, then
                      press Undo.
                    </p>
                    <div className="resolution-confirm-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        onClick={() => setPendingResolution(null)}
                      >
                        Keep edits
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-compact"
                        onClick={() => applyResolution(pendingResolution)}
                      >
                        Switch and clear
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="pipe-field">
                <label className="pipe-label" htmlFor="recovery-method-select">
                  Grid Recovery
                </label>
                <select
                  id="recovery-method-select"
                  className="pipe-select"
                  value={config.recoveryMethod}
                  onChange={(e: { target: HTMLSelectElement }) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      recoveryMethod: e.target.value as GridRecoveryMethod,
                    }))
                  }
                >
                  {RECOVERY_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="field-hint">{selectedRecovery.hint}</p>
              </div>

              <div className="pipe-field">
                <span className="pipe-label">1px Outer Outline</span>
                <div className="segmented" role="group" aria-label="Outline mode">
                  {OUTLINE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`seg-btn ${config.outlineMode === opt.id ? 'is-active' : ''}`}
                      onClick={(e: { currentTarget: HTMLButtonElement }) => {
                        e.currentTarget.blur();
                        onChangeConfig((prev) => ({
                          ...prev,
                          outlineMode: opt.id,
                        }));
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'palette' && (
            <div className="pipeline-tab-panel" role="tabpanel">
              <div className="pipe-field">
                <label className="pipe-label" htmlFor="palette-preset-select">
                  OKLab Palette Lock
                </label>
                <select
                  id="palette-preset-select"
                  className="pipe-select"
                  value={config.paletteId}
                  onChange={(e: { target: HTMLSelectElement }) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      paletteId: e.target.value as PalettePresetId,
                    }))
                  }
                >
                  {PALETTE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {config.paletteId === 'auto' && (
                <div className="pipe-field">
                  <div className="pipe-field-row">
                    <label className="pipe-label" htmlFor="auto-colors-range">
                      Shared Colors
                    </label>
                    <span className="panel-meta">{config.autoColorCount} max</span>
                  </div>
                  <input
                    id="auto-colors-range"
                    type="range"
                    min={4}
                    max={32}
                    step={1}
                    value={config.autoColorCount}
                    className="pipe-range"
                    onChange={(e: { target: HTMLInputElement }) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        autoColorCount: Number(e.target.value),
                      }))
                    }
                  />
                </div>
              )}

              <div className="pipe-field">
                <span className="pipe-label">Ordered Dithering</span>
                <div className="segmented" role="group" aria-label="Dither mode">
                  {DITHER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`seg-btn ${config.ditherMode === opt.id ? 'is-active' : ''}`}
                      onClick={(e: { currentTarget: HTMLButtonElement }) => {
                        e.currentTarget.blur();
                        onChangeConfig((prev) => ({
                          ...prev,
                          ditherMode: opt.id,
                        }));
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {config.ditherMode !== 'none' && (
                <div className="pipe-field">
                  <div className="pipe-field-row">
                    <label className="pipe-label" htmlFor="dither-strength-range">
                      Dither Strength
                    </label>
                    <span className="panel-meta">
                      {Math.round(config.ditherStrength * 100)}%
                    </span>
                  </div>
                  <input
                    id="dither-strength-range"
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={Math.round(config.ditherStrength * 100)}
                    className="pipe-range"
                    onChange={(e: { target: HTMLInputElement }) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        ditherStrength: Number(e.target.value) / 100,
                      }))
                    }
                  />
                </div>
              )}

              {qa.activePalette.length > 0 && (
                <div className="pipe-field">
                  <div className="pipe-field-row">
                    <span className="pipe-label">Active Swatches</span>
                    <span className="panel-meta">
                      {qa.uniqueColors} used
                    </span>
                  </div>
                  <div className="palette-chip-grid" aria-label="Active sprite palette">
                    {qa.activePalette.slice(0, 32).map((hex) => (
                      <span
                        key={hex}
                        className="palette-chip"
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="pipe-inline-actions">
                <input
                  ref={paletteFileRef}
                  type="file"
                  aria-label="Import palette file"
                  accept=".hex,.gpl,.txt"
                  className="sr-only"
                  onChange={(e: { target: HTMLInputElement }) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportPaletteFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-xs"
                  onClick={() => paletteFileRef.current?.click()}
                >
                  Import .hex/.gpl
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={qa.activePalette.length === 0}
                  onClick={onDownloadHex}
                >
                  .hex
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  disabled={qa.activePalette.length === 0}
                  onClick={onDownloadGpl}
                >
                  .gpl
                </button>
              </div>
              {importInfo && <p className="pipe-inline-info">{importInfo}</p>}
              {importError && <p className="pipe-inline-err">{importError}</p>}
            </div>
          )}

          {activeTab === 'alpha' && (
            <div className="pipeline-tab-panel" role="tabpanel">
              <label className="pipe-toggle-row">
                <span>
                  <strong>Binary 1-Bit Alpha</strong>
                  <small className="pipe-toggle-hint">
                    Eliminates semi-transparent fringe before engine import
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={config.binaryAlpha}
                  onChange={(e: { target: HTMLInputElement }) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      binaryAlpha: e.target.checked,
                    }))
                  }
                />
              </label>

              {config.binaryAlpha && (
                <div className="pipe-field">
                  <div className="pipe-field-row">
                    <label className="pipe-label" htmlFor="alpha-thresh-range">
                      Alpha Threshold
                    </label>
                    <span className="panel-meta">{config.alphaThreshold} / 255</span>
                  </div>
                  <input
                    id="alpha-thresh-range"
                    type="range"
                    min={16}
                    max={240}
                    step={4}
                    value={config.alphaThreshold}
                    className="pipe-range"
                    onChange={(e: { target: HTMLInputElement }) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        alphaThreshold: Number(e.target.value),
                      }))
                    }
                  />
                </div>
              )}

              <label className="pipe-toggle-row">
                <span>
                  <strong>Clean 1px Orphans</strong>
                  <small className="pipe-toggle-hint">
                    Removes isolated detached halo specks
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={config.cleanOrphans}
                  onChange={(e: { target: HTMLInputElement }) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      cleanOrphans: e.target.checked,
                    }))
                  }
                />
              </label>

              <label className="pipe-toggle-row">
                <span>
                  <strong>Flat-BG Chroma Key</strong>
                  <small className="pipe-toggle-hint">
                    Border flood-fill key (e.g. #FF00FF or solid photo bg)
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={config.chromaKeyEnabled}
                  onChange={(e: { target: HTMLInputElement }) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      chromaKeyEnabled: e.target.checked,
                    }))
                  }
                />
              </label>

              {config.chromaKeyEnabled && (
                <div className="pipe-chroma-box">
                  <div className="pipe-field-row">
                    <label className="pipe-label" htmlFor="chroma-color-input">
                      Key Color
                    </label>
                    <div className="chroma-picker-cluster">
                      <input
                        id="chroma-color-input"
                        type="color"
                        value={config.chromaKeyHex}
                        className="chroma-color-input"
                        onChange={(e: { target: HTMLInputElement }) =>
                          onChangeConfig((prev) => ({
                            ...prev,
                            chromaKeyHex: e.target.value.toUpperCase(),
                          }))
                        }
                      />
                      <span className="panel-meta">{config.chromaKeyHex}</span>
                    </div>
                  </div>
                  <div className="pipe-field">
                    <div className="pipe-field-row">
                      <label className="pipe-label" htmlFor="chroma-tol-range">
                        Tolerance
                      </label>
                      <span className="panel-meta">{config.chromaKeyTolerance}</span>
                    </div>
                    <input
                      id="chroma-tol-range"
                      type="range"
                      min={4}
                      max={96}
                      step={2}
                      value={config.chromaKeyTolerance}
                      className="pipe-range"
                      onChange={(e: { target: HTMLInputElement }) =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          chromaKeyTolerance: Number(e.target.value),
                        }))
                      }
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                className="btn btn-secondary btn-xs pipeline-inspect-btn"
                onClick={() => onChangeStageRenderMode('alpha')}
              >
                Inspect Alpha Fringe Mask on Stage
              </button>
            </div>
          )}

          {activeTab === 'normals' && (
            <div className="pipeline-tab-panel" role="tabpanel">
              <label className="pipe-toggle-row">
                <span>
                  <strong>Pixel-Exact Normal Map (_n)</strong>
                  <small className="pipe-toggle-hint">
                    Tangent-space normals for 2.5D lighting in Godot/Unity
                  </small>
                </span>
                <input
                  type="checkbox"
                  checked={config.normalsEnabled}
                  onChange={(e: { target: HTMLInputElement }) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      normalsEnabled: e.target.checked,
                    }))
                  }
                />
              </label>

              {config.normalsEnabled && (
                <>
                  <div className="pipe-field">
                    <div className="pipe-field-row">
                      <label className="pipe-label" htmlFor="bevel-depth-range">
                        Volume Bevel
                      </label>
                      <span className="panel-meta">
                        {Math.round(config.normalBevel * 100)}%
                      </span>
                    </div>
                    <input
                      id="bevel-depth-range"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(config.normalBevel * 100)}
                      className="pipe-range"
                      onChange={(e: { target: HTMLInputElement }) =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          normalBevel: Number(e.target.value) / 100,
                        }))
                      }
                    />
                  </div>

                  <div className="pipe-field">
                    <div className="pipe-field-row">
                      <label className="pipe-label" htmlFor="surface-detail-range">
                        Surface Relief
                      </label>
                      <span className="panel-meta">
                        {Math.round(config.normalDetail * 100)}%
                      </span>
                    </div>
                    <input
                      id="surface-detail-range"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(config.normalDetail * 100)}
                      className="pipe-range"
                      onChange={(e: { target: HTMLInputElement }) =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          normalDetail: Number(e.target.value) / 100,
                        }))
                      }
                    />
                  </div>

                  <div className="pipe-field">
                    <span className="pipe-label">Y-Axis Convention</span>
                    <div className="segmented segmented-2" role="group" aria-label="Normal map Y convention">
                      <button
                        type="button"
                        className={`seg-btn ${!config.normalInvertY ? 'is-active' : ''}`}
                        onClick={() =>
                          onChangeConfig((prev) => ({
                            ...prev,
                            normalInvertY: false,
                          }))
                        }
                      >
                        Godot / GL (+Y)
                      </button>
                      <button
                        type="button"
                        className={`seg-btn ${config.normalInvertY ? 'is-active' : ''}`}
                        onClick={() =>
                          onChangeConfig((prev) => ({
                            ...prev,
                            normalInvertY: true,
                          }))
                        }
                      >
                        Unity / DX (-Y)
                      </button>
                    </div>
                  </div>

                  <div className="pipe-inline-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs"
                      onClick={() => onChangeStageRenderMode('lit')}
                    >
                      Preview 2.5D Relight
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs"
                      onClick={() => onChangeStageRenderMode('normals')}
                    >
                      View _n Map
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
