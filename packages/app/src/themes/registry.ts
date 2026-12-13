import type { ThemePackDefinition } from './types';
import { NATURALIST_THEME_PACK } from './naturalist';

export const DEFAULT_THEME_PACK: ThemePackDefinition = {
  id: 'none',
  label: '默认白板基准 (Default Clean)',
};

export const BLOODBORNE_THEME_PACK: ThemePackDefinition = {
  id: 'bloodborne',
  label: '血源诅咒 · 亚楠工坊 (Bloodborne)',
};

export const THEME_PACKS: readonly ThemePackDefinition[] = [
  DEFAULT_THEME_PACK,
  BLOODBORNE_THEME_PACK,
  NATURALIST_THEME_PACK,
];

const PACK_BY_ID = new Map<string, ThemePackDefinition>(
  THEME_PACKS.map((pack) => [pack.id, pack]),
);

export function getThemePack(id: string | null | undefined): ThemePackDefinition {
  if (!id) return DEFAULT_THEME_PACK;
  return PACK_BY_ID.get(id) ?? DEFAULT_THEME_PACK;
}
