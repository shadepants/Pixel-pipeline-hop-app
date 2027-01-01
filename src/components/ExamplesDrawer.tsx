import { trapDialogFocus } from './trapDialogFocus';
import { useEffect } from 'react';
import { PRELOADED_EXAMPLES } from '../data/examples.ts';
import { VIEW_LABELS, type ExamplePack } from '../types.ts';

interface ExamplesDrawerProps {
  open: boolean;
  activeExampleId?: string;
  onClose: () => void;
  onSelectExample: (example: ExamplePack) => void;
}

export function ExamplesDrawer({
  open,
  activeExampleId,
  onClose,
  onSelectExample,
}: ExamplesDrawerProps) {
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
        className="drawer-panel"
        ref={open ? trapDialogFocus : undefined}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Examples"
      >
        <div className="drawer-head">
          <h2 className="drawer-title">Examples</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close examples"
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

        <div className="drawer-list">
          {PRELOADED_EXAMPLES.map((example) => {
            const isSelected = example.id === activeExampleId;
            return (
              <button
                key={example.id}
                type="button"
                className={`example-card ${isSelected ? 'is-selected' : ''}`}
                onClick={() => {
                  onSelectExample(example);
                  onClose();
                }}
              >
                <div className="example-thumbs">
                  <div className="example-thumb-box">
                    <img
                      src={example.paths.source}
                      alt={`${example.name} source artwork`}
                      width={144}
                      height={144}
                      loading="lazy"
                      crossOrigin="anonymous"
                      className="example-thumb-img"
                    />
                  </div>
                  <div className="example-arrow" aria-hidden="true">
                    →
                  </div>
                  <div className="example-thumb-box backdrop-checker">
                    <img
                      src={example.paths.idle}
                      alt={`${example.name} transparent sprite`}
                      width={144}
                      height={144}
                      loading="lazy"
                      crossOrigin="anonymous"
                      className="example-thumb-img"
                    />
                  </div>
                </div>
                <div className="example-card-foot">
                  <span className="example-name">{example.name}</span>
                  <span className="example-view">
                    {VIEW_LABELS[example.view]}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
