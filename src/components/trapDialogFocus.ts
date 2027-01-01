import { createFocusTrap } from 'focus-trap';

// React 19 ref cleanup also runs when a conditional dialog unmounts.
export function trapDialogFocus(dialog: HTMLElement | null) {
  if (!dialog) return;
  // The mobile inspector and its navigation are siblings in the workbench.
  const nav = dialog.id === 'inspector'
    ? dialog.closest('main')?.querySelector<HTMLElement>('.mobile-nav')
    : null;
  const trap = createFocusTrap(nav ? [dialog, nav] : dialog, {
    initialFocus: nav ? dialog.querySelector<HTMLButtonElement>('.sheet-head button') ?? dialog : undefined,
    fallbackFocus: dialog,
    allowOutsideClick: ({ target }) =>
      target instanceof Element && target.matches('.drawer-scrim, .sheet-scrim'),
    escapeDeactivates: false,
    delayInitialFocus: false,
  });
  trap.activate();
  return () => {
    trap.deactivate();
  };
}
