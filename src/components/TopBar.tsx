import type { StudioTheme } from '../hooks/useTheme.ts';

interface TopBarProps {
  theme: StudioTheme;
  onToggleTheme: () => void;
  hasCharacter: boolean;
  hasAnySprite: boolean;
  savedCount: number;
  isSavingProject: boolean;
  saveStatusLabel?: string | null;
  onReturnHome: () => void;
  onOpenLibrary: () => void;
  onQuickSaveProject: () => void;
  onOpenExamples: () => void;
  onOpenGuide: () => void;
}

export function TopBar({
  theme,
  onToggleTheme,
  hasCharacter,
  hasAnySprite,
  savedCount,
  isSavingProject,
  saveStatusLabel,
  onReturnHome,
  onOpenLibrary,
  onQuickSaveProject,
  onOpenExamples,
  onOpenGuide,
}: TopBarProps) {
  const brandMark = (
    <>
      <svg
        className="brand-mark"
        width="26"
        height="26"
        viewBox="0 0 26 26"
        fill="none"
        aria-hidden="true"
      >
        <rect
          x="1.5"
          y="1.5"
          width="23"
          height="23"
          rx="5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
        />
        <path
          d="M6.5 18.5C8.5 11.5 12.2 8.5 15.8 8.5C18.2 8.5 19.6 10.1 20.2 12.6"
          stroke="var(--accent)"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        <circle cx="19.6" cy="15.8" r="2.5" fill="var(--accent)" />
        <line
          x1="5.5"
          y1="20.2"
          x2="13.5"
          y2="20.2"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
      <span className="brand-title">Sprite Hop</span>
    </>
  );

  return (
    <header className={`topbar ${hasCharacter ? 'has-character' : ''}`}>
      <div className="topbar-inner">
        <div className="brand-cluster">
          {hasCharacter ? (
            <button
              type="button"
              className="brand brand-button"
              aria-label="Return to Sprite Hop start screen"
              onClick={(e: { currentTarget: HTMLButtonElement }) => {
                e.currentTarget.blur();
                onReturnHome();
              }}
            >
              {brandMark}
            </button>
          ) : (
            <div className="brand">{brandMark}</div>
          )}
          <span className="brand-divider" aria-hidden="true" />
          <span className="brand-model">Full Pixel Pipeline</span>
        </div>

        <div className="topbar-actions">
          {hasCharacter && hasAnySprite && (
            <button
              type="button"
              className="btn btn-secondary topbar-save-btn"
              disabled={isSavingProject}
              title="Save current sprite project to local browser library"
              onClick={(e: { currentTarget: HTMLButtonElement }) => {
                e.currentTarget.blur();
                onQuickSaveProject();
              }}
            >
              <svg
                className="topbar-btn-icon"
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M3 2.5H11L13.5 5V13.5H3V2.5Z"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
                <path
                  d="M5.5 2.5V6H10.5V2.5"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinejoin="round"
                />
                <rect
                  x="5.5"
                  y="9"
                  width="5"
                  height="4.5"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
              </svg>
              <span>
                {isSavingProject
                  ? 'Saving…'
                  : saveStatusLabel || 'Save'}
              </span>
            </button>
          )}

          <button
            type="button"
            className="btn btn-ghost"
            title={`Switch to the ${theme === 'studio' ? 'Retro' : 'Studio'} theme`}
            onClick={onToggleTheme}
          >
            <svg
              className="topbar-btn-icon"
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.35" />
              <path d="M8 2.5A5.5 5.5 0 0 1 8 13.5Z" fill="currentColor" />
            </svg>
            <span className="topbar-label">
              {theme === 'studio' ? 'Retro theme' : 'Studio theme'}
            </span>
          </button>

          <button
            type="button"
            className="btn btn-ghost topbar-library-btn"
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onOpenLibrary();
            }}
          >
            <svg
              className="topbar-btn-icon"
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2.5 3.5H6.2L7.6 5H13.5V12.5H2.5V3.5Z"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinejoin="round"
              />
            </svg>
            <span className="topbar-label">Library</span>
            {savedCount > 0 && (
              <span className="topbar-count-pill" aria-label={`${savedCount} saved projects`}>
                {savedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onOpenGuide();
            }}
          >
            <svg
              className="topbar-btn-icon"
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2.5 3.5H6.5C7.3 3.5 8 4.2 8 5V13C8 12.2 7.3 11.5 6.5 11.5H2.5V3.5Z"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinejoin="round"
              />
              <path
                d="M13.5 3.5H9.5C8.7 3.5 8 4.2 8 5V13C8 12.2 8.7 11.5 9.5 11.5H13.5V3.5Z"
                stroke="currentColor"
                strokeWidth="1.35"
                strokeLinejoin="round"
              />
            </svg>
            <span className="topbar-label">Tools Guide</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={(e: { currentTarget: HTMLButtonElement }) => {
              e.currentTarget.blur();
              onOpenExamples();
            }}
          >
            <svg
              className="topbar-btn-icon"
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <rect
                x="1.75"
                y="2.25"
                width="5"
                height="5"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <rect
                x="9.25"
                y="2.25"
                width="5"
                height="5"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <rect
                x="1.75"
                y="9.25"
                width="5"
                height="4.5"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <rect
                x="9.25"
                y="9.25"
                width="5"
                height="4.5"
                rx="1"
                stroke="currentColor"
                strokeWidth="1.4"
              />
            </svg>
            <span className="topbar-label">Examples</span>
          </button>
        </div>
      </div>
    </header>
  );
}
