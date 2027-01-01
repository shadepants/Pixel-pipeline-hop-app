import { trapDialogFocus } from './trapDialogFocus';
import { useEffect, useMemo, useState } from 'react';
import {
  GRID_RECOVERY_BENCHMARKS,
  LICENSE_LANDMINES,
  PIXEL_TOOLS_CATALOG,
  TIER_LABELS,
  ZERO_COST_STACKS,
  type CommercialStatus,
  type ToolTier,
} from '../data/pixelToolsCatalog.ts';
import type { GridRecoveryMethod } from '../types.ts';

type GuideTab = 'directory' | 'benchmarks' | 'stacks';

interface PipelineGuideDrawerProps {
  open: boolean;
  onClose: () => void;
  onApplyRecoveryPreset: (method: GridRecoveryMethod) => void;
}

const TIERS: readonly ('all' | ToolTier)[] = ['all', '1A', '1B', '2', '3', '4', '5'];

function commercialBadgeLabel(status: CommercialStatus): string {
  switch (status) {
    case 'safe':
      return 'Commercial OK';
    case 'public':
      return 'Public Gallery';
    case 'non-commercial':
      return 'NC Trap';
    default:
      return 'Unverified';
  }
}

export function PipelineGuideDrawer({
  open,
  onClose,
  onApplyRecoveryPreset,
}: PipelineGuideDrawerProps) {
  const [tab, setTab] = useState<GuideTab>('directory');
  const [tierFilter, setTierFilter] = useState<'all' | ToolTier>('all');
  const [cpuOnly, setCpuOnly] = useState(true);
  const [commercialSafeOnly, setCommercialSafeOnly] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PIXEL_TOOLS_CATALOG.filter((tool) => {
      if (tierFilter !== 'all' && tool.tier !== tierFilter) return false;
      if (cpuOnly && !tool.cpuRunnable) return false;
      if (commercialSafeOnly && tool.commercialStatus !== 'safe') return false;
      if (q) {
        const hay =
          `${tool.name} ${tool.capability} ${tool.gridIntegrity} ${tool.accessModel} ${tool.commercialNote}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tierFilter, cpuOnly, commercialSafeOnly, query]);

  return (
    <div
      className={`drawer-root ${open ? 'is-open' : ''}`}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="drawer-scrim" onClick={onClose} />
      <aside
        className="drawer-panel drawer-panel-wide"
        ref={open ? trapDialogFocus : undefined}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Master Pixel Tools v2 Pipeline Guide"
      >
        <div className="drawer-head">
          <div>
            <h2 className="drawer-title">Pixel Pipeline Guide (v2)</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close pipeline guide"
            onClick={onClose}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="guide-subhead">
          <div className="segmented" role="tablist" aria-label="Guide sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'directory'}
              className={`seg-btn ${tab === 'directory' ? 'is-active' : ''}`}
              onClick={() => setTab('directory')}
            >
              Tools ({PIXEL_TOOLS_CATALOG.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'benchmarks'}
              className={`seg-btn ${tab === 'benchmarks' ? 'is-active' : ''}`}
              onClick={() => setTab('benchmarks')}
            >
              Grid Bench
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'stacks'}
              className={`seg-btn ${tab === 'stacks' ? 'is-active' : ''}`}
              onClick={() => setTab('stacks')}
            >
              Stacks &amp; Rights
            </button>
          </div>
        </div>

        <div className="drawer-list guide-body">
          {tab === 'directory' && (
            <>
              <div className="guide-filters">
                <input
                  type="search"
                  aria-label="Filter pipeline tools"
                  className="action-input guide-search"
                  placeholder="Filter tools, Godot, OKLab, MCP, matting..."
                  value={query}
                  onChange={(e: { target: HTMLInputElement }) =>
                    setQuery(e.target.value)
                  }
                />
                <div className="guide-filter-pills" role="group" aria-label="Filter by tier">
                  {TIERS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`guide-pill ${tierFilter === t ? 'is-active' : ''}`}
                      onClick={() => setTierFilter(t)}
                    >
                      {t === 'all' ? 'All' : `T${t}`}
                    </button>
                  ))}
                </div>
                <div className="guide-filter-checks">
                  <label className="guide-check">
                    <input
                      type="checkbox"
                      checked={cpuOnly}
                      onChange={(e: { target: HTMLInputElement }) =>
                        setCpuOnly(e.target.checked)
                      }
                    />
                    <span>CPU-only (hide CUDA/MLX)</span>
                  </label>
                  <label className="guide-check">
                    <input
                      type="checkbox"
                      checked={commercialSafeOnly}
                      onChange={(e: { target: HTMLInputElement }) =>
                        setCommercialSafeOnly(e.target.checked)
                      }
                    />
                    <span>Commercial-safe only</span>
                  </label>
                </div>
              </div>

              {filteredTools.length === 0 ? (
                <p className="guide-empty">
                  No tools match these filters. Try disabling CPU-only or clearing the search.
                </p>
              ) : (
                <div className="guide-card-list">
                  {filteredTools.map((tool) => (
                    <article key={tool.id} className="guide-tool-card">
                      <div className="guide-tool-head">
                        <div className="guide-tool-title-row">
                          <h3 className="guide-tool-name">
                            {tool.url ? (
                              <a
                                href={tool.url}
                                target="_blank"
                                rel="noreferrer"
                                className="guide-tool-link"
                              >
                                {tool.name}
                              </a>
                            ) : (
                              tool.name
                            )}
                          </h3>
                          <span className="guide-tier-tag">
                            {TIER_LABELS[tool.tier]}
                          </span>
                        </div>
                        <div className="guide-badges">
                          {tool.inSpine && (
                            <span className="guide-badge guide-badge-spine">
                              In Spine
                            </span>
                          )}
                          <span
                            className={`guide-badge guide-badge-${tool.commercialStatus}`}
                          >
                            {commercialBadgeLabel(tool.commercialStatus)}
                          </span>
                          {!tool.cpuRunnable && (
                            <span className="guide-badge guide-badge-gpu">
                              Not CPU
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="guide-tool-cap">{tool.capability}</p>

                      <dl className="guide-tool-meta">
                        <div>
                          <dt>Grid</dt>
                          <dd>{tool.gridIntegrity}</dd>
                        </div>
                        <div>
                          <dt>Access</dt>
                          <dd>{tool.accessModel}</dd>
                        </div>
                        <div>
                          <dt>Rights</dt>
                          <dd>{tool.commercialNote}</dd>
                        </div>
                        <div>
                          <dt>Runtime</dt>
                          <dd>{tool.hardwareNote}</dd>
                        </div>
                      </dl>

                      {tool.inAppPreset && (
                        <div className="guide-tool-foot">
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            onClick={() => {
                              onApplyRecoveryPreset(tool.inAppPreset!);
                              onClose();
                            }}
                          >
                            Use in Studio Pipeline
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'benchmarks' && (
            <div className="guide-section-stack">
              <p className="guide-intro">
                Tier 4 deterministic grid-recovery benchmark summary (Audit §10).
                Animation rule: per-frame static snapping causes pixel boiling —
                use shared-mesh snapping for walk &amp; action loops.
              </p>

              {GRID_RECOVERY_BENCHMARKS.map((row) => (
                <article key={row.tool} className="guide-tool-card">
                  <div className="guide-tool-head">
                    <h3 className="guide-tool-name">{row.tool}</h3>
                    {row.inAppPreset && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => {
                          onApplyRecoveryPreset(row.inAppPreset!);
                          onClose();
                        }}
                      >
                        Apply Preset
                      </button>
                    )}
                  </div>
                  {row.warning && (
                    <div className="guide-warn-strip">{row.warning}</div>
                  )}
                  <dl className="guide-tool-meta">
                    <div>
                      <dt>Strength</dt>
                      <dd>{row.strength}</dd>
                    </div>
                    <div>
                      <dt>Weakness</dt>
                      <dd>{row.weakness}</dd>
                    </div>
                    <div>
                      <dt>Pick for</dt>
                      <dd>{row.pickFor}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          )}

          {tab === 'stacks' && (
            <div className="guide-section-stack">
              <h3 className="guide-section-heading">
                Zero-Cost End-to-End Stacks (§13)
              </h3>
              {ZERO_COST_STACKS.map((stack) => (
                <article key={stack.id} className="guide-tool-card">
                  <h4 className="guide-tool-name">{stack.title}</h4>
                  <p className="guide-tool-cap">{stack.verdict}</p>
                  <dl className="guide-tool-meta">
                    {stack.stages.map((s) => (
                      <div key={s.stage}>
                        <dt>{s.stage}</dt>
                        <dd>{s.tools}</dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}

              <h3 className="guide-section-heading">
                Commercial-Safety Landmines (§12)
              </h3>
              {LICENSE_LANDMINES.map((mine) => (
                <article
                  key={mine.title}
                  className="guide-tool-card guide-landmine-card"
                >
                  <h4 className="guide-tool-name">{mine.title}</h4>
                  <p className="guide-tool-cap">{mine.summary}</p>
                  <p className="guide-safe-alt">
                    <strong>Safe path:</strong> {mine.safeAlternative}
                  </p>
                </article>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
