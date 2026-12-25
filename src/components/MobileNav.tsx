import type { ReactNode } from 'react';
import type { InspectorTab, InspectorTabInfo } from './InspectorHost.tsx';

interface MobileNavProps {
  tabs: readonly InspectorTabInfo[];
  /** The open sheet, or null while the stage is in view. */
  openTab: InspectorTab | null;
  onShowStage: () => void;
  onOpenTab: (tab: InspectorTab) => void;
}

const ICON_PATHS: Record<InspectorTab | 'stage', ReactNode> = {
  stage: <path d="M4.5 3.2L12.5 8L4.5 12.8V3.2Z" />,
  create: <path d="M8 3V13M3 8H13" />,
  pipeline: <path d="M2.5 2.5H13.5V13.5H2.5V2.5ZM8 2.5V13.5M2.5 8H13.5" />,
  export: <path d="M8 2.5V10M8 10L5 7M8 10L11 7M2.75 13H13.25" />,
};

function NavIcon({ id }: { id: InspectorTab | 'stage' }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICON_PATHS[id]}
    </svg>
  );
}

export function MobileNav({
  tabs,
  openTab,
  onShowStage,
  onOpenTab,
}: MobileNavProps) {
  return (
    <nav className="mobile-nav" aria-label="Workbench">
      <button
        type="button"
        className={`mobile-nav-btn ${openTab === null ? 'is-active' : ''}`}
        aria-current={openTab === null ? 'page' : undefined}
        onClick={onShowStage}
      >
        <NavIcon id="stage" />
        <span>Stage</span>
      </button>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`mobile-nav-btn ${openTab === tab.id ? 'is-active' : ''}`}
          aria-expanded={openTab === tab.id}
          aria-controls="inspector"
          disabled={tab.disabled}
          onClick={() => onOpenTab(tab.id)}
        >
          <NavIcon id={tab.id} />
          <span>{tab.label}</span>
          {tab.badge && <span className="mobile-nav-badge">{tab.badge}</span>}
        </button>
      ))}
    </nav>
  );
}
