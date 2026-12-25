interface RunStatusBarProps {
  isBusy: boolean;
  phaseLabel: string;
  retryCountdownSec: number;
  errorMessage: string | null;
  onCancel: () => void;
}

/**
 * Progress, Cancel and errors for when the Create panel, which normally shows
 * them, is out of view.
 */
export function RunStatusBar({
  isBusy,
  phaseLabel,
  retryCountdownSec,
  errorMessage,
  onCancel,
}: RunStatusBarProps) {
  if (!isBusy && retryCountdownSec <= 0 && !errorMessage) return null;

  return (
    <div className="run-status">
      {isBusy && (
        <div className="run-status-row" role="status">
          <span className="spinner spinner-ink" aria-hidden="true" />
          <span className="run-status-label">
            {phaseLabel || 'Generating sprites...'}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      )}
      {retryCountdownSec > 0 && (
        <div className="retry-countdown-banner" role="status">
          <strong>Quota cooldown: {retryCountdownSec}s remaining.</strong>
        </div>
      )}
      {errorMessage && (
        <div className="inline-notice notice-error" role="alert">
          <p>{errorMessage}</p>
        </div>
      )}
    </div>
  );
}
