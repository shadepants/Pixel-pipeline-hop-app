interface TopBarProps {
  hasCharacter: boolean;
  onReturnHome: () => void;
  onOpenExamples: () => void;
  onOpenGuide: () => void;
}

export function TopBar({
  hasCharacter,
  onReturnHome,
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
          fill="#FFFDF9"
          stroke="#1F2024"
          strokeWidth="1.65"
        />
        <path
          d="M6.5 18.5C8.5 11.5 12.2 8.5 15.8 8.5C18.2 8.5 19.6 10.1 20.2 12.6"
          stroke="#C93B1E"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        <circle cx="19.6" cy="15.8" r="2.5" fill="#C93B1E" />
        <line
          x1="5.5"
          y1="20.2"
          x2="13.5"
          y2="20.2"
          stroke="#1F2024"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
      <span className="brand-title">Sprite Hop</span>
    </>
  );

  return (
    <header className="topbar">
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
            <span>Tools Guide</span>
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
            <span>Examples</span>
          </button>
        </div>
      </div>
    </header>
  );
}
