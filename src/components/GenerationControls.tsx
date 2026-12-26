import type { GenerationCostSummary } from '../hooks/useSpriteGeneration.ts';
import { MAX_ACTION_LENGTH } from '../lib/prompts.ts';
import {
  AVAILABLE_GRID_SIZES,
  CELL_REGEN_CALL_COUNT,
  formatCallCost,
  getGridSpec,
} from '../lib/sheet2x2.ts';
import {
  VIEW_LABELS,
  type GameView,
  type GenerationMode,
  type GridSize,
} from '../types.ts';

const VIEWS: readonly GameView[] = ['platformer', 'isometric', 'top-down'];

export interface GenerationControlsProps {
  view: GameView;
  actionInput: string;
  gridSize: GridSize;
  generationMode: GenerationMode;
  isBusy: boolean;
  phaseLabel: string;
  retryCountdownSec: number;
  lastGenerationCost: GenerationCostSummary | null;
  errorMessage: string | null;
  onChangeView: (view: GameView) => void;
  onChangeActionInput: (value: string) => void;
  onChangeGridSize: (size: GridSize) => void;
  onChangeGenerationMode: (mode: GenerationMode) => void;
  onGeneratePrimary: () => void;
  onCancelGeneration: () => void;
}

export function GenerationControls({
  view,
  actionInput,
  gridSize,
  generationMode,
  isBusy,
  phaseLabel,
  retryCountdownSec,
  lastGenerationCost,
  errorMessage,
  onChangeView,
  onChangeActionInput,
  onChangeGridSize,
  onChangeGenerationMode,
  onGeneratePrimary,
  onCancelGeneration,
}: GenerationControlsProps) {
  const activeGridSpec = getGridSpec(gridSize);

  return (
    <>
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
                  onChangeView(v);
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
              onChangeActionInput(e.target.value)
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
              {activeGridSpec.frameCount} frames · ~
              {activeGridSpec.rawCellPxOn1024}px/cell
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
                    onChangeGridSize(sz);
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
            Sheet: {formatCallCost(activeGridSpec.sheetCallCount)} · Cell regen:{' '}
            {formatCallCost(CELL_REGEN_CALL_COUNT)} · Chaining:{' '}
            {formatCallCost(activeGridSpec.chainingCallCount)}.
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
              onChangeGenerationMode('sheet-2x2');
            }}
          >
            {activeGridSpec.label} Sheet (
            {formatCallCost(activeGridSpec.sheetCallCount)})
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={generationMode === 'chaining'}
            className={`seg-btn ${generationMode === 'chaining' ? 'is-active' : ''}`}
            disabled={isBusy}
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onChangeGenerationMode('chaining');
            }}
          >
            Chaining ({formatCallCost(activeGridSpec.chainingCallCount)})
          </button>
        </div>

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
            {lastGenerationCost.upstreamAttempts === 1 ? '' : 's'} (includes
            server retries
            {lastGenerationCost.cancelledAttempts > 0
              ? ` and ${lastGenerationCost.cancelledAttempts} cancelled`
              : ''}
            )
          </p>
        )}

        {errorMessage && (
          <div className="inline-notice notice-error" role="alert">
            <p>{errorMessage}</p>
          </div>
        )}
      </div>

      <div className="cta-action-row">
        <button
          type="button"
          className="btn btn-primary btn-generate"
          disabled={isBusy || retryCountdownSec > 0}
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onGeneratePrimary();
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
              Generate {activeGridSpec.label} sheet (
              {formatCallCost(activeGridSpec.sheetCallCount)})
            </span>
          ) : (
            <span>
              Generate {activeGridSpec.label} chained (
              {formatCallCost(activeGridSpec.chainingCallCount)})
            </span>
          )}
        </button>

        {isBusy && (
          <button
            type="button"
            className="btn btn-secondary btn-cancel-gen"
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onCancelGeneration();
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </>
  );
}
