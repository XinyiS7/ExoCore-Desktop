/**
 * LifeUp one-time claim links (#138).
 *
 * Repeatable methods (`goto`, `toast`, `query*`) render as plain links. All other
 * `lifeup://api/<method>` links on persisted assistant messages are claimed once
 * per message + scope + occurrence + href hash and stored in `localStorage`.
 */

export const LIFEUP_CLAIMS_STORAGE_KEY = 'exo:v4:lifeup-claims';
export const MAX_LIFEUP_CLAIMS = 2000;
export const LIFEUP_OCC_ATTR = 'data-lifeup-occ';

export const REPEATABLE_LIFEUP_METHODS: ReadonlySet<string> = new Set([
  'goto',
  'toast',
  'query',
  'query_skill',
  'query_skill_group',
]);

const LIFEUP_API_METHOD_RE = /^lifeup:\/\/api\/([^?#]+)/i;

/** Extract normalized `lifeup://api/<method>` name (e.g. `reward`, `loot_box/v2`), or null. */
export function parseLifeUpApiMethod(href: string): string | null {
  const match = LIFEUP_API_METHOD_RE.exec(href.trim());
  if (!match) return null;
  const method = match[1].replace(/\/+$/, '').toLowerCase();
  return method || null;
}

/** True when `href` is a LifeUp API link that should be tracked as one-time claimable. */
export function isClaimableLifeUpHref(href: string | undefined | null): boolean {
  if (!href) return false;
  const method = parseLifeUpApiMethod(href);
  return method !== null && !REPEATABLE_LIFEUP_METHODS.has(method);
}

// ── Rehype occurrence-indexing plugin ──────────────────────────────────────

interface HastNode {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function indexLifeUpAnchors(node: HastNode, counts: Map<string, number>): void {
  if (node.type === 'element' && node.tagName === 'a') {
    const href = node.properties?.href;
    if (typeof href === 'string' && isClaimableLifeUpHref(href)) {
      const occ = counts.get(href) ?? 0;
      counts.set(href, occ + 1);
      node.properties = { ...node.properties, [LIFEUP_OCC_ATTR]: String(occ) };
    }
  }
  node.children?.forEach((child) => indexLifeUpAnchors(child, counts));
}

/** Stamp per-href occurrence index (`data-lifeup-occ`) after sanitization. */
export function rehypeLifeUpIndex() {
  return (tree: HastNode) => {
    indexLifeUpAnchors(tree, new Map<string, number>());
  };
}

// ── Claim identity ─────────────────────────────────────────────────────────

/** Deterministic 32-bit FNV-1a hex digest for compact localStorage keys. */
export function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildLifeUpClaimKey(
  messageId: number,
  href: string,
  occurrence = 0,
  scope = '',
): string {
  return `${messageId}|${scope}|${occurrence}|${fnv1a32(href)}`;
}

// ── Best-effort localStorage store ─────────────────────────────────────────

interface ClaimsEnvelope {
  v: 1;
  items: Record<string, string>;
}

const listeners = new Set<() => void>();
let windowListenerBound = false;
let memoryFallback: Record<string, string> = {};
let storageDegraded = false;
let cachedRaw: string | null = null;
let cachedItems: Record<string, string> = {};
let warnedCorruptRaw: string | null = null;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseClaimsEnvelope(raw: string): Record<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainRecord(parsed) || parsed.v !== 1 || !isPlainRecord(parsed.items)) {
    return null;
  }
  const valid: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.items)) {
    if (typeof k === 'string' && typeof v === 'string' && !Number.isNaN(Date.parse(v))) {
      valid[k] = v;
    }
  }
  return valid;
}

function readClaimsMap(): Record<string, string> | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(LIFEUP_CLAIMS_STORAGE_KEY);
  } catch (err) {
    console.warn('[LifeUpClaims] Failed to read localStorage', err);
    return null;
  }
  if (raw === null) {
    cachedRaw = null;
    cachedItems = {};
    return cachedItems;
  }
  if (raw === cachedRaw) {
    return cachedItems;
  }
  const parsed = parseClaimsEnvelope(raw);
  if (parsed === null) {
    if (warnedCorruptRaw !== raw) {
      warnedCorruptRaw = raw;
      console.warn('[LifeUpClaims] Ignoring malformed claim store in localStorage');
    }
    cachedRaw = raw;
    cachedItems = {};
    return cachedItems;
  }
  cachedRaw = raw;
  cachedItems = parsed;
  return cachedItems;
}

export function pruneClaims(
  items: Record<string, string>,
  max = MAX_LIFEUP_CLAIMS,
): Record<string, string> {
  const entries = Object.entries(items);
  if (entries.length <= max) return items;
  entries.sort((a, b) => {
    const ta = Date.parse(a[1]);
    const tb = Date.parse(b[1]);
    return (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
  });
  const kept = entries.slice(-max);
  const out: Record<string, string> = {};
  for (const [k, v] of kept) {
    out[k] = v;
  }
  return out;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function onStorageEvent(e: StorageEvent): void {
  if (e.key === null || e.key === LIFEUP_CLAIMS_STORAGE_KEY) {
    notifyListeners();
  }
}

export function getLifeUpClaim(key: string): string | null {
  const map = readClaimsMap();
  if (map === null) {
    return memoryFallback[key] ?? null;
  }
  return map[key] ?? (storageDegraded ? memoryFallback[key] : undefined) ?? null;
}

export function recordLifeUpClaim(key: string, now?: Date): string {
  const claimedAt = (now ?? new Date()).toISOString();
  const disk = readClaimsMap();
  const base = storageDegraded ? { ...(disk ?? {}), ...memoryFallback } : (disk ?? memoryFallback);
  const next = { ...base, [key]: claimedAt };
  const pruned = pruneClaims(next, MAX_LIFEUP_CLAIMS);
  const envelope: ClaimsEnvelope = { v: 1, items: pruned };

  try {
    const serialized = JSON.stringify(envelope);
    window.localStorage.setItem(LIFEUP_CLAIMS_STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedItems = pruned;
    memoryFallback = {};
    storageDegraded = false;
  } catch (err) {
    console.warn('[LifeUpClaims] Failed to write localStorage, falling back to memory', err);
    memoryFallback = pruned;
    storageDegraded = true;
  }

  notifyListeners();
  return claimedAt;
}

export function subscribeLifeUpClaims(listener: () => void): () => void {
  listeners.add(listener);
  if (!windowListenerBound && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorageEvent);
    windowListenerBound = true;
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && windowListenerBound && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorageEvent);
      windowListenerBound = false;
    }
  };
}

export function clearLifeUpClaimFallbackForTests(): void {
  memoryFallback = {};
  storageDegraded = false;
  cachedRaw = null;
  cachedItems = {};
  warnedCorruptRaw = null;
}
