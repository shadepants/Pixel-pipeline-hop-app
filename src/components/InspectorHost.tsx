import { useEffect, useRef, type ReactNode } from 'react';

export type InspectorTab = 'create' | 'pipeline' | 'export';

export interface InspectorTabInfo {
  id: InspectorTab;
  label: string;
  /** Live value shown next to the label, such as "32px". */
  badge?: string;
  disabled?: boolean;
}

interface InspectorHostProps {
  tabs: readonly InspectorTabInfo[];
  activeTab: InspectorTab;
  isNarrow: boolean;
  sheetOpen: boolean;
  /** False while a drawer or modal is on top, so Escape closes only that. */
  closeOnEscape: boolean;
  onSelectTab: (tab: InspectorTab) => void;
  onCloseSheet: () => void;
  children: ReactNode;
}

const SWIPE_CLOSE_PX = 48;

/**
 * One set of controls, two layouts: a docked rail on wide screens and a
 * slide-up sheet on narrow ones. CSS does the positioning.
 */
export function InspectorHost({
  tabs,
  activeTab,
  isNarrow,
  sheetOpen,
  closeOnEscape,
  onSelectTab,
  onCloseSheet,
  children,
}: InspectorHostProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const swipeStartRef = useRef<number | null>(null);
  const isSheet = isNarrow && sheetOpen;
  const activeLabel = tabs.find((tab) => tab.id === activeTab)?.label ?? '';

  useEffect(() => {
    if (!isSheet) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    return () => opener?.focus({ preventScroll: true });
  }, [isSheet]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  useEffect(() => {
    if (!isSheet || !closeOnEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseSheet();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeOnEscape, isSheet, onCloseSheet]);

  return (
    <>
      <div
        className={`sheet-scrim ${sheetOpen ? 'is-open' : ''}`}
        aria-hidden="true"
        onClick={onCloseSheet}
      />
      <aside
        id="inspector"
        className={`controls-col inspector ${sheetOpen ? 'is-open' : ''}`}
        role={isNarrow ? 'dialog' : undefined}
        aria-label={isNarrow ? activeLabel : 'Sprite and pipeline controls'}
      >
        <div
          className="sheet-head"
          onPointerDown={(e: {
            clientY: number;
            pointerId: number;
            target: EventTarget;
            currentTarget: HTMLDivElement;
          }) => {
            if ((e.target as HTMLElement).closest('button')) return;
            // Keep receiving moves once the finger leaves this short header
            e.currentTarget.setPointerCapture(e.pointerId);
            swipeStartRef.current = e.clientY;
          }}
          onPointerMove={(e: { clientY: number }) => {
            const start = swipeStartRef.current;
            if (start !== null && e.clientY - start > SWIPE_CLOSE_PX) {
              swipeStartRef.current = null;
              onCloseSheet();
            }
          }}
          onPointerUp={() => {
            swipeStartRef.current = null;
          }}
          onPointerCancel={() => {
            swipeStartRef.current = null;
          }}
        >
          <span className="sheet-handle" aria-hidden="true" />
          <h2 className="sheet-title">{activeLabel}</h2>
          <button
            ref={closeRef}
            type="button"
            className="btn btn-ghost btn-compact"
            onClick={onCloseSheet}
          >
            Close
          </button>
        </div>

        <div
          className="segmented rail-tabs"
          role="tablist"
          aria-label="Inspector"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              disabled={tab.disabled}
              className={`seg-btn ${activeTab === tab.id ? 'is-active' : ''}`}
              onClick={() => onSelectTab(tab.id)}
            >
              {tab.label}
              {tab.badge && <span className="rail-tab-badge">{tab.badge}</span>}
            </button>
          ))}
        </div>

        <div ref={bodyRef} className="inspector-body">
          {children}
        </div>
      </aside>
    </>
  );
}
