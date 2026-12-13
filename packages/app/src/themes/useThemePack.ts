import { useContext } from 'react';
import type { Theme } from 'exo-shared/hooks/useTheme';
import { AppearanceContext } from '../app/appearanceContext';
import { DEFAULT_THEME_PACK, getThemePack } from './registry';
import type { ThemePackDefinition } from './types';

/**
 * Returns the active ThemePackDefinition, safely falling back to
 * DEFAULT_THEME_PACK when a component is mounted outside AppearanceProvider
 * (e.g., isolated unit tests).
 */
export function useThemePack(): ThemePackDefinition {
  const ctx = useContext(AppearanceContext);
  if (!ctx) return DEFAULT_THEME_PACK;
  return getThemePack(ctx.themePack);
}

/**
 * Returns the effective light/dark base theme taking any active theme pack's
 * forcedTheme into account, safely defaulting to 'dark' outside provider.
 */
export function useEffectiveTheme(): Theme {
  const ctx = useContext(AppearanceContext);
  if (!ctx) return 'dark';
  return ctx.effectiveTheme;
}
