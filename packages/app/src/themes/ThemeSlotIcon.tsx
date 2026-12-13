import type { ReactNode } from 'react';
import type { ThemeIconSlot } from './types';
import { useThemePack } from './useThemePack';

interface ThemeSlotIconProps {
  slot: ThemeIconSlot;
  fallback: ReactNode;
  size?: number;
  className?: string;
}

/**
 * Renders the active theme pack's custom SVG for a named UI slot,
 * automatically falling back to the neutral default icon when the theme
 * pack does not supply one.
 */
export function ThemeSlotIcon({ slot, fallback, size, className }: ThemeSlotIconProps) {
  const pack = useThemePack();
  const CustomIcon = pack.icons?.[slot];
  if (CustomIcon) {
    return <CustomIcon size={size} className={className} />;
  }
  return <>{fallback}</>;
}
