import { useCallback, useState } from 'react';

export type StudioTheme = 'studio' | 'retro';

const STORAGE_KEY = 'sprite-hop-theme';

function readSavedTheme(): StudioTheme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'retro' ? 'retro' : 'studio';
  } catch {
    // Storage can be blocked, for example inside a sandboxed preview
    return 'studio';
  }
}

/** Call once before the first render, so a saved theme never flashes. */
export function applySavedTheme(): void {
  document.documentElement.dataset.theme = readSavedTheme();
}

export function useTheme(): { theme: StudioTheme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<StudioTheme>(readSavedTheme);

  const toggleTheme = useCallback(() => {
    const next: StudioTheme = theme === 'studio' ? 'retro' : 'studio';
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The theme still applies for this visit
    }
  }, [theme]);

  return { theme, toggleTheme };
}
