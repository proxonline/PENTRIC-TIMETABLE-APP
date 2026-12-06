import { useState, useEffect, useCallback } from 'react';

export type ColorMode = 'light' | 'dark';

export const COLOR_MODE_STORAGE_KEY = 'ota_color_mode';
const COLOR_MODE_EVENT = 'ota-color-mode-change';

// Strictly in-memory color mode state (zero localStorage/sessionStorage persistence).
// Authenticated teacher themes continue to sync to Cloud Firestore via teacher.uiTheme.
let inMemoryColorMode: ColorMode = 'light';

export function getSavedColorMode(): ColorMode {
  return inMemoryColorMode;
}

export function applyColorModeToDocument(mode: ColorMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', mode === 'dark');
  root.style.colorScheme = mode;
  root.setAttribute('data-color-mode', mode);
  const metaColorScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaColorScheme) {
    metaColorScheme.setAttribute('content', mode);
  }
}

export function setGlobalColorMode(mode: ColorMode, _persist = false): void {
  inMemoryColorMode = mode === 'dark' ? 'dark' : 'light';
  applyColorModeToDocument(inMemoryColorMode);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ColorMode>(COLOR_MODE_EVENT, { detail: inMemoryColorMode }));
  }
}

export function toggleGlobalColorMode(): ColorMode {
  const next: ColorMode = getSavedColorMode() === 'dark' ? 'light' : 'dark';
  setGlobalColorMode(next);
  return next;
}

export function useThemeMode() {
  const [mode, setModeState] = useState<ColorMode>(() => getSavedColorMode());

  useEffect(() => {
    const initial = getSavedColorMode();
    applyColorModeToDocument(initial);
    setModeState(initial);

    const handleCustom = (e: Event) => {
      const detail = (e as CustomEvent<ColorMode>).detail;
      if (detail === 'dark' || detail === 'light') {
        setModeState(detail);
      } else {
        setModeState(getSavedColorMode());
      }
    };

    window.addEventListener(COLOR_MODE_EVENT, handleCustom);
    return () => {
      window.removeEventListener(COLOR_MODE_EVENT, handleCustom);
    };
  }, []);

  const setMode = useCallback((next: ColorMode) => {
    setGlobalColorMode(next);
    setModeState(next);
  }, []);

  const toggleMode = useCallback(() => {
    const next: ColorMode = mode === 'dark' ? 'light' : 'dark';
    setGlobalColorMode(next);
    setModeState(next);
  }, [mode]);

  return {
    mode,
    isDark: mode === 'dark',
    setMode,
    toggleMode,
  };
}
