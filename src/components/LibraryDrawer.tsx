import { trapDialogFocus } from './trapDialogFocus';
import { useEffect } from 'react';
import type { SavedSpriteProject } from '../lib/projectLibrary.ts';
import { VIEW_LABELS } from '../types.ts';

interface LibraryDrawerProps {
  open: boolean;
  projects: readonly SavedSpriteProject[];
  activeProjectId: string | null;
  hasActiveWorkspace: boolean;
  isSaving: boolean;
  onClose: () => void;
  onSaveCurrent: (overwriteId?: string) => void;
  onLoadProject: (project: SavedSpriteProject) => void;
  onDeleteProject: (projectId: string) => void;
}

function formatSavedTime(ts: number): string {
  try {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return 'Saved locally';
  }
}

export function LibraryDrawer({
  open,
  projects,
  activeProjectId,
  hasActiveWorkspace,
  isSaving,
  onClose,
  onSaveCurrent,
  onLoadProject,
  onDeleteProject,
}: LibraryDrawerProps) {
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

  return (
    <div
      className={`drawer-root ${open ? 'is-open' : ''}`}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="drawer-scrim" onClick={onClose} />
      <aside
        className="drawer-panel library-drawer-panel"
        ref={open ? trapDialogFocus : undefined}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Local Sprite Library"
      >
        <div className="drawer-head">
          <div>
            <h2 className="drawer-title">Local Library</h2>
            <p className="library-subtitle">
              Saved in this browser (IndexedDB)
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close library"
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

        {hasActiveWorkspace && (
          <div className="library-save-bar">
            <button
              type="button"
              className="btn btn-primary btn-compact"
              disabled={isSaving}
              onClick={() => onSaveCurrent(activeProjectId ?? undefined)}
            >
              {isSaving
                ? 'Saving...'
                : activeProjectId
                  ? 'Update Saved Project'
                  : 'Save Current Project'}
            </button>
            {activeProjectId && (
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                disabled={isSaving}
                onClick={() => onSaveCurrent(undefined)}
              >
                Save as Copy
              </button>
            )}
          </div>
        )}

        <div className="drawer-list library-list">
          {projects.length === 0 ? (
            <div className="library-empty">
              <p className="library-empty-title">No saved sprites yet</p>
              <p className="library-empty-note">
                Save your current character to keep frames, pixel edits,
                alignment nudges, FPS, and pipeline settings across refreshes.
              </p>
            </div>
          ) : (
            projects.map((project) => {
              const isSelected = project.id === activeProjectId;
              const gridLabel = `${project.gridSize}×${project.gridSize}`;
              return (
                <div
                  key={project.id}
                  className={`library-card ${isSelected ? 'is-selected' : ''}`}
                >
                  <button
                    type="button"
                    className="library-card-main"
                    onClick={() => {
                      onLoadProject(project);
                      onClose();
                    }}
                  >
                    <div className="library-thumb backdrop-checker">
                      {project.thumbnailDataUrl ? (
                        <img
                          src={project.thumbnailDataUrl}
                          alt={`${project.name} sprite preview`}
                          width={64}
                          height={64}
                          loading="lazy"
                          crossOrigin="anonymous"
                          className={`library-thumb-img ${project.pipelineConfig.enabled ? 'is-pixel-art' : ''}`}
                        />
                      ) : (
                        <span className="library-thumb-empty">—</span>
                      )}
                    </div>
                    <div className="library-meta">
                      <div className="library-name-row">
                        <span className="library-name">{project.name}</span>
                        <span className="library-grid-pill">{gridLabel}</span>
                      </div>
                      <span className="library-details">
                        {VIEW_LABELS[project.view]} ·{' '}
                        {project.enabledFrameCount}/{project.frameCount} frames
                        {' · '}
                        {project.fps} FPS
                        {project.pipelineConfig.enabled
                          ? ` · ${project.pipelineConfig.resolution}px`
                          : ' · Raw'}
                      </span>
                      <span className="library-date">
                        {formatSavedTime(project.savedAt)}
                      </span>
                    </div>
                  </button>
                  <div className="library-card-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      onClick={() => {
                        onLoadProject(project);
                        onClose();
                      }}
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-compact library-delete-btn"
                      aria-label={`Delete ${project.name}`}
                      onClick={() => onDeleteProject(project.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
