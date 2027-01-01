import { useRef, useState } from 'react';
import type { SourceInput } from '../types.ts';
import { MediaUploadDisclaimer } from './MediaUploadDisclaimer.tsx';

interface UploadCardProps {
  source: SourceInput;
  disabled: boolean;
  onSelectFile: (file: File) => void;
  onOpenSketch: () => void;
  onOpenInputEditor: () => void;
  onClear: () => void;
}

export function UploadCard({
  source,
  disabled,
  onSelectFile,
  onOpenSketch,
  onOpenInputEditor,
  onClear,
}: UploadCardProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = Array.from(files).find((f) => f.type.startsWith('image/'));
    if (file) {
      onSelectFile(file);
    }
  };

  return (
    <section className="panel upload-card" aria-label="Character">
      <div className="panel-head">
        <div className="upload-title-cluster">
          <h2 className="panel-title">Character</h2>
          {source.hasInputEdits && (
            <span className="input-edited-badge">Edited</span>
          )}
        </div>
        <button
          type="button"
          className="quiet-action-link"
          disabled={disabled}
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onClear();
          }}
        >
          New
        </button>
      </div>

      <div
        role="button"
        tabIndex={0}
        className={`character-preview-box ${dragging ? 'is-dragging' : ''}`}
        aria-label="Replace character image"
        onClick={(e: { currentTarget: HTMLDivElement }) => {
          e.currentTarget.blur();
          if (!disabled) inputRef.current?.click();
        }}
        onKeyDown={(e: { key: string; preventDefault: () => void }) => {
          if ((e.key === 'Enter' || e.key === ' ') && !disabled) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e: { preventDefault: () => void }) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e: {
          preventDefault: () => void;
          dataTransfer: DataTransfer;
        }) => {
          e.preventDefault();
          setDragging(false);
          if (!disabled) handleFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          aria-label="Replace source image"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(e: { target: HTMLInputElement }) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <img
          src={source.previewUrl}
          alt={source.name || 'Character source'}
          width={240}
          height={240}
          crossOrigin="anonymous"
          className="character-preview-img"
        />
      </div>

      <div className="upload-actions upload-actions-3">
        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={disabled}
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onOpenInputEditor();
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3 10.5V13H5.5L12.5 6L10 3.5L3 10.5Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="M9 4.5L11.5 7"
              stroke="currentColor"
              strokeWidth="1.4"
            />
          </svg>
          <span>Edit Input</span>
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={disabled}
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            inputRef.current?.click();
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M8 10.5V3M8 3L5 6M8 3L11 6"
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M2.75 10.75V12.25C2.75 12.8 3.2 13.25 3.75 13.25H12.25C12.8 13.25 13.25 12.8 13.25 12.25V10.75"
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinecap="round"
            />
          </svg>
          <span>Replace</span>
        </button>

        <button
          type="button"
          className="btn btn-secondary btn-compact"
          disabled={disabled}
          onClick={(e: { currentTarget: HTMLButtonElement }) => {
            e.currentTarget.blur();
            onOpenSketch();
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M11.3 2.4L13.6 4.7L5.6 12.7L2.5 13.5L3.3 10.4L11.3 2.4Z"
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinejoin="round"
            />
          </svg>
          <span>Sketch</span>
        </button>
      </div>

      <MediaUploadDisclaimer variant="rail" />
    </section>
  );
}
