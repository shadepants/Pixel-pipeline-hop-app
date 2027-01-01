import { createFocusTrap } from 'focus-trap';

// React 19 ref cleanup also runs when a conditional dialog unmounts.
export function trapDialogFocus(dialog: HTMLElement | null) {
  if (!dialog) return;
  const trap = createFocusTrap(dialog, {
    fallbackFocus: dialog,
    allowOutsideClick: ({ target }) =>
      target instanceof Element && target.matches(".drawer-scrim, .sheet-scrim"),
    escapeDeactivates: false,
    delayInitialFocus: false,
    preventScroll: true,
  });
  trap.activate();
  return () => {
    trap.deactivate();
  };
}
