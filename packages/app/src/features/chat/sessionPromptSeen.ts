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
