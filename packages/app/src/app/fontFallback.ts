export const V4_GBOARD_FALLBACK =
  "'ExoCore Kaomoji', 'Noto Sans Symbols', 'Noto Sans Symbols 2', 'ExoCore Desktop Emoji', 'Apple Color Emoji', 'Segoe UI Emoji'";

const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
]);

const SARASA_GOTHIC_MONO_RE = /^['"]?Sarasa Gothic Mono['"]?$/i;
const SARASA_TERM_SC_RE = /^['"]?Sarasa Term SC['"]?$/i;

function expandSarasaAliases(parts: string[]): string[] {
  if (parts.some((part) => SARASA_TERM_SC_RE.test(part))) {
    return parts;
  }
  const expanded: string[] = [];
  for (const part of parts) {
    if (SARASA_GOTHIC_MONO_RE.test(part)) {
      expanded.push("'Sarasa Gothic Mono'", "'Sarasa Term SC'", "'Sarasa Mono SC'", "'Sarasa UI SC'");
    } else {
      expanded.push(part);
    }
  }
  return expanded;
}

/**
 * Expands Windows/Linux Sarasa family aliases (e.g. locally installed
 * 'Sarasa Term SC') and inserts Gboard-aligned symbol & color emoji fallbacks
 * immediately before the first CSS generic font-family keyword.
 */
export function withGboardFontFallback(stack: string): string {
  const trimmed = stack.trim();
  if (!trimmed) {
    return V4_GBOARD_FALLBACK;
  }

  const rawParts = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const parts = expandSarasaAliases(rawParts);
  const normalized = parts.join(', ');

  if (/['"]ExoCore Desktop Emoji['"]/i.test(normalized)) {
    return normalized;
  }

  const genericIdx = parts.findIndex((part) => GENERIC_FAMILIES.has(part.toLowerCase()));
  if (genericIdx === -1) {
    return [...parts, V4_GBOARD_FALLBACK].join(', ');
  }

  return [
    ...parts.slice(0, genericIdx),
    V4_GBOARD_FALLBACK,
    ...parts.slice(genericIdx),
  ].join(', ');
}
