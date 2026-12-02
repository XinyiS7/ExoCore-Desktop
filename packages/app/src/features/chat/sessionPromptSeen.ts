import type { SessionPromptRevisionView } from './types';

const SEEN_STORAGE_KEY = 'exo_v4_session_prompt_seen_v1';

type SeenMap = Record<string, number>;

function readSeenMap(): SeenMap {
  try {
    const raw = window.localStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: SeenMap = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'number' && Number.isInteger(val) && val > 0) {
        out[key] = val;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeSeenMap(map: SeenMap): void {
  try {
    window.localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Private mode / quota exceeded: degrade gracefully without breaking settings UI.
  }
}

export function getSeenSessionPromptRevision(conversationId: number): number | null {
  const map = readSeenMap();
  const value = map[String(conversationId)];
  return typeof value === 'number' ? value : null;
}

export function markSessionPromptRevisionSeen(conversationId: number, revisionId: number): void {
  if (!Number.isInteger(revisionId) || revisionId <= 0) return;
  const map = readSeenMap();
  const key = String(conversationId);
  if ((map[key] ?? 0) >= revisionId) return;
  map[key] = revisionId;
  writeSeenMap(map);
}

/**
 * Whether the hanging "设" tag should light up its unread dot for this revision.
 *
 * - No revision => never unread.
 * - Already seen (`revision.id <= seenId`) => read.
 * - Unseen revision authored by an agent / non-Alicia actor => always unread,
 *   even on first visit before a local baseline exists.
 * - Unseen revision authored by Alicia => unread only when a prior local baseline
 *   exists and moved forward (e.g. edited from another tab/CLI), avoiding false
 *   historical dots on first load.
 */
export function isSessionPromptRevisionUnread(
  revision: SessionPromptRevisionView | null | undefined,
  seenRevisionId: number | null,
): boolean {
  if (!revision) return false;
  if (seenRevisionId !== null) {
    return revision.id > seenRevisionId;
  }
  return revision.modifiedBy.trim().toLowerCase() !== 'alicia';
}

export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/**
 * Lightweight line-based LCS diff between `before` and `after` for revision preview.
 * Falls back to whole-block removed/added when line counts are unusually large.
 */
export function computePromptDiffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split(/\r?\n/);
  const b = after === '' ? [] : after.split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  if (n * m > 40_000) {
    return [
      ...a.map((text) => ({ kind: 'removed' as const, text })),
      ...b.map((text) => ({ kind: 'added' as const, text })),
    ];
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'removed', text: a[i] });
      i += 1;
    } else {
      lines.push({ kind: 'added', text: b[j] });
      j += 1;
    }
  }
  while (i < n) {
    lines.push({ kind: 'removed', text: a[i] });
    i += 1;
  }
  while (j < m) {
    lines.push({ kind: 'added', text: b[j] });
    j += 1;
  }
  return lines;
}
