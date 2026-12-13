import type { ComponentType } from 'react';
import type { Theme } from 'exo-shared/hooks/useTheme';

export type ThemeIconSlot =
  | 'back'
  | 'newChat'
  | 'projectFiles'
  | 'minimap'
  | 'sessionSetting'
  | 'sessionPrompt'
  | 'sessionPromptStamp'
  | 'attach'
  | 'send'
  | 'stop'
  | 'folioExpand'
  | 'folioCollapse'
  | 'caseExpand'
  | 'pinFolded';

export interface ThemeSlotIconProps {
  size?: number;
  className?: string;
}

export interface ThemePackAssets {
  /** Pure background artwork rendered behind the Chat header (pointer-events: none). */
  headerBanner?: string;
  /** Optional vertically-repeating page background tile aligned to headerBanner. */
  pageBodyTile?: string;
  /** Optional transparent ornamental corner patches for user bubbles. */
  userBubbleTopCorner?: string;
  userBubbleBottomCorner?: string;
}

export interface ThemePackDecor {
  /** Optional decorative underline rendered beneath the header Taxon name. */
  taxonUnderline?: ComponentType<{ className?: string }>;
  /** Hide default radial Aura stage when the theme uses a dedicated surface. */
  hideAura?: boolean;
  /** Visual variant for folded persisted pins ('default' pill/tab vs 'scroll'). */
  foldedPinStyle?: 'default' | 'scroll';
  /** Whether ObservationCase uses theme-provided custom frame styling. */
  observationCaseFrame?: 'default' | 'themed';
  /** Presentation mode for Session Setting & Session Prompt panels (default: 'top-drop'). */
  sheetPresentation?: 'top-drop' | 'right-drawer' | 'bottom-sheet';
}

export interface ThemePackDefinition {
  /** Stable ID persisted to localStorage ('exo_theme_pack') & data-theme-pack. */
  id: string;
  /** Human-readable label shown in AppearancePanel. */
  label: string;
  /** Optional locked base light/dark tone; omitted means user toggle applies. */
  forcedTheme?: Theme;
  /** Optional <meta name="theme-color"> override while this pack is active. */
  themeColor?: string;
  /** Optional static artwork paths (missing slots fall back to neutral CSS). */
  assets?: ThemePackAssets;
  /** Optional per-slot SVG icon overrides (missing slots fall back to defaults). */
  icons?: Partial<Record<ThemeIconSlot, ComponentType<ThemeSlotIconProps>>>;
  /** Optional decorative slot hooks. */
  decor?: ThemePackDecor;
}
