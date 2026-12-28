import type {
  InlineSpeakAttemptView,
  InlineSpeakStatus,
  MessageRole,
  MessageView,
  PresentationView,
} from '../types';

/**
 * Wire rules of inline `<speak>` attempts and inline-tag authors (#176, contract
 * v2 §9, §11.1, §12.1). Pure: no requests, no state.
 */

export type InlineAuthor = 'human' | 'ai';

/** What this page alone knows about one speak: its own request and how long it has waited. */
export interface SpeakUiState {
  /** A retry sent from here has not been answered yet. */
  pending: boolean;
  /** The backend has been `retrying` longer than this page waits. */
  staleRetrying: boolean;
  /** The last request or read failed; `code` is a diagnostic, shown apart from the text. */
  transientError: { message: string; code: string | null } | null;
}

/**
 * Inline tags name their author `human` / `ai`; `Message.role` is another domain
 * and keeps `user` / `assistant`. The two old names are read until Phase D has
 * rewritten the historical rows and passed acceptance; remove them then.
 */
export function normalizeInlineAuthor(raw: unknown): InlineAuthor | null {
  if (raw === 'human' || raw === 'user') return 'human';
  if (raw === 'ai' || raw === 'assistant') return 'ai';
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `error_code` and `retryable` are the ones this status may carry (contract §9.1). */
function readStatus(status: unknown, errorCode: unknown, retryable: boolean): InlineSpeakStatus | null {
  switch (status) {
    case 'failed':
      return typeof errorCode === 'string' && errorCode !== '' ? status : null;
    case 'unrendered':
      return errorCode === null && retryable ? status : null;
    case 'rendered':
    case 'retrying':
      return errorCode === null && !retryable ? status : null;
    default:
      return null;
  }
}

export function normalizeInlineSpeakAttempt(raw: unknown): InlineSpeakAttemptView | null {
  if (!isRecord(raw)) return null;
  const { tag_index: tagIndex, error_code: errorCode, retryable } = raw;
  if (typeof tagIndex !== 'number' || !Number.isInteger(tagIndex) || tagIndex < 0) return null;
  if (typeof retryable !== 'boolean') return null;
  const status = readStatus(raw.status, errorCode, retryable);
  if (status === null) return null;
  return { tagIndex, status, errorCode: status === 'failed' ? (errorCode as string) : null, retryable };
}

/** `inline_speaks[]`: malformed items are dropped one by one, the first of an index wins. */
export function normalizeInlineSpeakList(raw: unknown, role: MessageRole): InlineSpeakAttemptView[] {
  if (role !== 'assistant' || !Array.isArray(raw)) return [];
  const byIndex = new Map<number, InlineSpeakAttemptView>();
  for (const candidate of raw) {
    const attempt = normalizeInlineSpeakAttempt(candidate);
    if (attempt && !byIndex.has(attempt.tagIndex)) byIndex.set(attempt.tagIndex, attempt);
  }
  return [...byIndex.values()].sort((a, b) => a.tagIndex - b.tagIndex);
}

/** The message with one speak's new state; its voice is `presentation`, or none. The rest is untouched. */
export function withSpeakAttempt(
  message: MessageView,
  attempt: InlineSpeakAttemptView,
  presentation: PresentationView | null,
): MessageView {
  const { tagIndex } = attempt;
  const isOwnVoice = (item: PresentationView) => item.surface === 'voice' && item.inlineTagIndex === tagIndex;
  const others = (message.presentations ?? []).filter((item) => !isOwnVoice(item));
  return {
    ...message,
    inlineSpeaks: [...(message.inlineSpeaks ?? []).filter((item) => item.tagIndex !== tagIndex), attempt].sort(
      (a, b) => a.tagIndex - b.tagIndex,
    ),
    presentations: presentation ? [...others, presentation] : others,
  };
}

const FAILURE_MESSAGES: ReadonlyMap<string, string> = new Map([
  ['generation_timeout', '语音合成超时，可点击重试'],
  ['runtime_unavailable', '语音服务暂时不可用，请稍后重试'],
  ['engine_unavailable', '语音服务暂时不可用，请稍后重试'],
  ['voice_not_configured', '当前角色未配置可用声线'],
  ['artifact_publish_failed', '音频保存失败，可点击重试'],
  ['speak_content_changed', '消息内容已修改，请重新合成'],
]);

/** Main text of a failed speak. The code itself is only ever a secondary diagnostic line. */
export function speakFailureMessage(errorCode: string | null): string {
  return FAILURE_MESSAGES.get(errorCode ?? '') ?? '语音合成失败，可点击重试';
}
