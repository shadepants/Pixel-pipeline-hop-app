import { useState } from 'react';
import { formatCallCost, getGridSpec, shouldWarnGridBleed } from '../lib/sheet2x2.ts';
import type { GridAdherenceReport, PipelineQaReport } from '../types.ts';

interface PipelineQaBarProps {
  qa: PipelineQaReport;
  gridAdherence?: GridAdherenceReport | null;
  pipelineEnabled: boolean;
  hasManualEdits: boolean;
  isBusy?: boolean;
  retryCountdownSec?: number;
  /** Whether the metrics start open. The status chip always shows. */
  defaultExpanded: boolean;
  /** Omitted while Pixel Studio is already open. */
  onOpenPixelEditor?: () => void;
  onResetManualEdits: () => void;
  onEnableBinaryAlpha: () => void;
  onFallbackChaining?: () => void;
}

export function PipelineQaBar({
  qa,
  gridAdherence,
  pipelineEnabled,
  hasManualEdits,
  isBusy = false,
  retryCountdownSec = 0,
  defaultExpanded,
  onOpenPixelEditor,
  onResetManualEdits,
  onEnableBinaryAlpha,
  onFallbackChaining,
}: PipelineQaBarProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (qa.frameCount === 0 && qa.status !== 'error' && qa.status !== 'fail') {
    return null;
  }

  const badgeLabel =
    qa.status === 'pass'
      ? 'QA PASS'
      : qa.status === 'warn'
        ? 'QA PASS — WARNING'
      : qa.status === 'fail'
        ? 'QA FAIL'
        : qa.status === 'error'
          ? 'QA ERROR'
          : `RAW ${qa.resolution || 256}px`;

  const hasColorOverflow =
    pipelineEnabled && qa.paletteCap !== null && qa.uniqueColors > qa.paletteCap;
  const hasJitterFail = pipelineEnabled && qa.footJitterPx > 1;
  const hasFringeFail = pipelineEnabled && qa.fringePixels > 0;
  const adherenceSpec = gridAdherence ? getGridSpec(gridAdherence.gridSize) : null;
  const hasBleedWarning = Boolean(
    gridAdherence && shouldWarnGridBleed(gridAdherence),
  );

  const issueCount =
    qa.warnings.length + (gridAdherence?.warnings.length ?? 0);

  return (
    <div
      className="qa-bar"
      role={qa.status === 'error' || qa.status === 'fail' ? 'alert' : 'status'}
      aria-label="Sprite pipeline QA metrics"
    >
      <div className="qa-bar-main">
        <div className="qa-metrics">
          <button
            type="button"
            className="qa-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span className={`qa-badge qa-badge-${qa.status}`}>
              {badgeLabel}
            </span>
            {issueCount > 0 && (
              <span className="qa-stat qa-stat-warn">
                {issueCount} {issueCount === 1 ? 'note' : 'notes'}
              </span>
            )}
            <span className="qa-chevron" aria-hidden="true">
              {expanded ? '▴' : '▾'}
            </span>
          </button>
          {qa.status === 'error' ? (
            <span className="qa-stat qa-stat-warn">
              {qa.errorMessage || 'Pipeline execution failed.'}
            </span>
          ) : expanded && (
            <>
              <span className="qa-stat">
                <strong>
                  {qa.resolution}×{qa.resolution}
                </strong>{' '}
                {pipelineEnabled ? '1×' : 'raw'}
              </span>
              <span className="qa-dot" aria-hidden="true">
                ·
              </span>
              <span
                className={`qa-stat ${hasFringeFail ? 'qa-stat-warn' : ''}`}
                title="Exact count and percentage of visible pixels with semi-transparent alpha (0 < alpha < 255)"
              >
                <strong>{qa.fringePixels}px</strong> ({qa.fringePercent.toFixed(1)}%) fringe
              </span>
              <span className="qa-dot" aria-hidden="true">
                ·
              </span>
              <span className={`qa-stat ${hasColorOverflow ? 'qa-stat-warn' : ''}`}>
                <strong>{qa.uniqueColors}</strong>
                {qa.paletteCap !== null ? `/${qa.paletteCap}` : ''} colors
              </span>
              <span className="qa-dot" aria-hidden="true">
                ·
              </span>
              <span
                className={`qa-stat ${hasJitterFail ? 'qa-stat-warn' : ''}`}
                title="Max vertical bottom-edge drift across grounded frames"
              >
                <strong>{qa.footJitterPx}px</strong> foot jitter
              </span>
            </>
          )}
        </div>

        <div className="qa-actions">
          {pipelineEnabled && qa.fringePixels > 0 && qa.status !== 'error' && (
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={onEnableBinaryAlpha}
            >
              Fix Alpha Fringe
            </button>
          )}
          {onOpenPixelEditor && pipelineEnabled && qa.status !== 'error' && qa.frameCount > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={onOpenPixelEditor}
            >
              Edit 1× Pixels
            </button>
          )}
          {hasManualEdits && (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={onResetManualEdits}
            >
              Reset edits
            </button>
          )}
        </div>
      </div>

      {/* Phase 3 & 4: N×N Grid-Adherence Warning Telemetry (warning only, never hard-fails QA) */}
      {(expanded || hasBleedWarning) && gridAdherence && adherenceSpec && qa.status !== 'error' && (
        <div
          className={`qa-adherence-row ${hasBleedWarning ? 'has-bleed' : ''}`}
          role={hasBleedWarning ? 'alert' : undefined}
        >
          <div className="qa-adherence-metrics">
            <span
              className={`qa-adherence-pill ${hasBleedWarning ? 'is-warn' : ''}`}
            >
              {adherenceSpec.label} Grid {hasBleedWarning ? 'WARN' : 'OK'}
            </span>
            <span className={`qa-stat ${hasBleedWarning ? 'qa-stat-warn' : ''}`}>
              <strong>{gridAdherence.bleedCellCount}</strong> bleed cells
            </span>
            <span className="qa-dot" aria-hidden="true">
              ·
            </span>
            <span
              className="qa-stat"
              title="Raw bottom-edge variance across grounded cells only (excludes airborne jump, fall, and action)"
            >
              <strong>{gridAdherence.baselineVariancePx}px</strong> grounded baseline drift
            </span>
            <span className="qa-dot" aria-hidden="true">
              ·
            </span>
            <span
              className="qa-stat"
              title={`Bounding-box area spread across cells in the ${adherenceSpec.label} sheet`}
            >
              <strong>{gridAdherence.occupancySpreadPct.toFixed(1)}%</strong> occupancy spread
            </span>
          </div>

          {hasBleedWarning && onFallbackChaining && (
            <button
              type="button"
              className="btn btn-secondary btn-xs qa-fallback-btn"
              disabled={isBusy || retryCountdownSec > 0}
              onClick={onFallbackChaining}
            >
              {retryCountdownSec > 0
                ? `Retry in ${retryCountdownSec}s`
                : `Fallback to ${adherenceSpec.label} Chaining (${formatCallCost(adherenceSpec.chainingCallCount)})`}
            </button>
          )}
        </div>
      )}

      {expanded && qa.status !== 'error' &&
        (qa.warnings.length > 0 || (gridAdherence?.warnings.length ?? 0) > 0) && (
          <ul className="qa-warnings-list" aria-label="QA warnings and failed checks">
            {qa.warnings.map((warning) => (
              <li key={warning} className="qa-warning-item">
                {warning}
              </li>
            ))}
            {gridAdherence?.warnings.map((warning) => (
              <li key={`grid-${warning}`} className="qa-warning-item qa-warning-soft">
                {warning}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
