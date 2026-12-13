import type { ModelCatalogEndpoint } from 'exo-shared/models';
import type { RuntimeTelemetry } from './runtime/types';

export type ContextMetricLabel = 'msg' | 'agy' | 'pi';

export interface HeaderTelemetryView {
  label: ContextMetricLabel;
  count: number | null;
  /** Left segment, e.g. "msg: 23" or "agy: 8" or "agy" when count unavailable. */
  leftText: string;
  /** Right segment (last-turn only), e.g. "in:23k/hit:12k(0.49)/out:1k", null on fresh reload. */
  rightText: string | null;
  /** Descriptive tooltip explaining the displayed fields. */
  tooltip: string;
}

export function formatCompactCount(value: number): string {
  const n = Math.max(0, Math.round(value));
  if (n < 1000) return String(n);
  if (n < 10_000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${Math.round(n / 1000)}k`;
}

export function resolveContextLabel(
  endpoint: Pick<ModelCatalogEndpoint, 'execution_type' | 'provider'> | undefined,
): ContextMetricLabel {
  if (endpoint?.execution_type === 'managed_runtime') {
    if (endpoint.provider === 'antigravity') return 'agy';
    if (endpoint.provider === 'pi') return 'pi';
  }
  return 'msg';
}

function parseRecordedAtMs(telemetry: RuntimeTelemetry | null | undefined): number | null {
  if (!telemetry?.recordedAt) return null;
  const ms = Date.parse(telemetry.recordedAt);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Pick the fresher last-turn telemetry between live runtime state and the
 * persisted Conversation detail snapshot (#164).
 *
 * - Both carry valid timestamps: newer wins; equal timestamps prefer live.
 * - Missing or invalid timestamp on either side: safe fallback prefers live
 *   when present, otherwise persisted, otherwise null.
 */
export function resolveHeaderLastTurn(
  live: RuntimeTelemetry | null | undefined,
  persisted: RuntimeTelemetry | null | undefined,
): RuntimeTelemetry | null {
  if (!live) return persisted ?? null;
  if (!persisted) return live;
  const liveMs = parseRecordedAtMs(live);
  const persistedMs = parseRecordedAtMs(persisted);
  if (liveMs !== null && persistedMs !== null && persistedMs > liveMs) {
    return persisted;
  }
  return live;
}

export function formatLastTurnTelemetry(lastTurn: RuntimeTelemetry | null): string | null {
  if (!lastTurn) return null;
  // Prefer canonical token counts when backend provides them (avoids mixing
  // cache_read_tokens against char-based input_chars on Vertex/Gemini).
  const hasTokenStats =
    (lastTurn.inputTokens !== undefined && lastTurn.inputTokens > 0) ||
    (lastTurn.outputTokens !== undefined && lastTurn.outputTokens > 0);
  const inputVal = hasTokenStats ? lastTurn.inputTokens : lastTurn.inputChars;
  const hitVal = hasTokenStats
    ? (lastTurn.cacheReadTokens ?? lastTurn.cachedInputChars)
    : lastTurn.cachedInputChars;
  const outputVal = hasTokenStats ? lastTurn.outputTokens : lastTurn.outputChars;

  const parts: string[] = [];
  if (inputVal !== undefined) {
    parts.push(`in:${formatCompactCount(inputVal)}`);
  }
  if (hitVal !== undefined) {
    const ratio =
      inputVal !== undefined && inputVal > 0
        ? `(${Math.min(1, hitVal / inputVal).toFixed(2)})`
        : '';
    parts.push(`hit:${formatCompactCount(hitVal)}${ratio}`);
  }
  if (outputVal !== undefined) {
    parts.push(`out:${formatCompactCount(outputVal)}`);
  }
  return parts.length > 0 ? parts.join('/') : null;
}

export function buildHeaderTelemetry(params: {
  endpoint: Pick<ModelCatalogEndpoint, 'execution_type' | 'provider'> | undefined;
  /** Retained for caller compatibility; per ReactSheet §5.0 never used as a fallback for context_count. */
  totalCount?: number;
  lastTurn: RuntimeTelemetry | null;
  sessionType: 'full' | 'lite';
}): HeaderTelemetryView {
  const label = resolveContextLabel(params.endpoint);
  const exactCount = params.lastTurn?.contextCount;
  // Per ReactSheet §5.0: when context_count is absent or null, hide the number
  // and keep only the channel label; never fall back to DB total message count.
  const count = typeof exactCount === 'number' ? exactCount : null;

  const leftText = count !== null ? `${label}: ${count}` : label;
  const rightText = formatLastTurnTelemetry(params.lastTurn);
  const modeNote =
    label === 'msg'
      ? `直连上下文（${params.sessionType}）`
      : `托管运行时（${label}）`;
  const tooltip = rightText ? `${modeNote} · 上轮 ${rightText}` : modeNote;

  return { label, count, leftText, rightText, tooltip };
}
