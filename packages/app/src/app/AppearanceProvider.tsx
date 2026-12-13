import { useState, useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useTheme } from 'exo-shared/hooks/useTheme';
import { useFont } from 'exo-shared/hooks/useFont';
import { AppearanceContext, type AppearanceContextValue } from './appearanceContext';
import { withGboardFontFallback } from './fontFallback';
import { getThemePack } from '../themes/registry';

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const themeState = useTheme();
  const fontState = useFont();

  const [themePack, setThemePackState] = useState<string>(() => {
    try {
      return localStorage.getItem('exo_theme_pack') || 'none';
    } catch {
      return 'none';
    }
  });

  const setThemePack = useCallback((pack: string) => {
    setThemePackState(pack);
    try {
      if (pack && pack !== 'none') {
        localStorage.setItem('exo_theme_pack', pack);
        document.documentElement.setAttribute('data-theme-pack', pack);
      } else {
        localStorage.removeItem('exo_theme_pack');
        document.documentElement.removeAttribute('data-theme-pack');
      }
    } catch {
      // ignore
    }
  }, []);

  const activePack = useMemo(() => getThemePack(themePack), [themePack]);
  const effectiveTheme = activePack.forcedTheme ?? themeState.theme;

  useEffect(() => {
    if (themePack && themePack !== 'none') {
      document.documentElement.setAttribute('data-theme-pack', themePack);
    } else {
      document.documentElement.removeAttribute('data-theme-pack');
    }
  }, [themePack]);

  // Apply effective data-theme without overwriting user's stored light/dark preference
  // when an active visual theme pack locks its base tone.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', effectiveTheme);
  }, [effectiveTheme]);

  // Keep <meta name="theme-color"> strictly in sync with active theme pack or V4 --v4-bg.
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        activePack.themeColor ?? (effectiveTheme === 'light' ? '#f8f9fb' : '#0a0a0c'),
      );
    }
  }, [activePack.themeColor, effectiveTheme]);

  // Keep data-font-* attributes in sync on root document element
  useEffect(() => {
    document.documentElement.setAttribute('data-font-system', fontState.systemFont);
    document.documentElement.setAttribute('data-font-message', fontState.messageFont);
    document.documentElement.setAttribute('data-font-code', fontState.codeFont);
  }, [fontState.systemFont, fontState.messageFont, fontState.codeFont]);

  // Enrich shared useFont() inline variables with V4 Gboard symbol/emoji fallbacks
  useEffect(() => {
    const root = document.documentElement;
    for (const prop of ['--font-system', '--font-message', '--font-code', '--font-body'] as const) {
      const current = root.style.getPropertyValue(prop);
      if (current) {
        root.style.setProperty(prop, withGboardFontFallback(current));
      }
    }
  }, [fontState.systemFont, fontState.messageFont, fontState.codeFont]);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      theme: themeState.theme,
      effectiveTheme,
      setTheme: themeState.setTheme,
      toggleTheme: themeState.toggleTheme,
      themePack,
      activePack,
      setThemePack,
      systemFont: fontState.systemFont,
      messageFont: fontState.messageFont,
      codeFont: fontState.codeFont,
      fontScale: fontState.fontScale,
      setSystemFont: fontState.setSystemFont,
      setMessageFont: fontState.setMessageFont,
      setCodeFont: fontState.setCodeFont,
      setFontScale: fontState.setFontScale,
      availableFonts: fontState.availableFonts,
      scaleConfig: fontState.scaleConfig,
    }),
    [
      themeState.theme,
      effectiveTheme,
      themeState.setTheme,
      themeState.toggleTheme,
      themePack,
      activePack,
      setThemePack,
      fontState.systemFont,
      fontState.messageFont,
      fontState.codeFont,
      fontState.fontScale,
      fontState.setSystemFont,
      fontState.setMessageFont,
      fontState.setCodeFont,
      fontState.setFontScale,
      fontState.availableFonts,
      fontState.scaleConfig,
    ]
  );

  return (
    <AppearanceContext.Provider value={value}>
      {children}
    </AppearanceContext.Provider>
  );
}
