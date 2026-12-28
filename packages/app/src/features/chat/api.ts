import { apiFetch } from 'exo-shared/api';
import { normalizePinColor } from './inlineTags/pinColors';
import { normalizeInlineAuthor, normalizeInlineSpeakAttempt, normalizeInlineSpeakList } from './inlineTags/speakContract';
import { normalizeVoiceToolErrorList } from './voice/contract';
import { normalizeMessageAttachments } from './attachments/projection';
import { normalizePresentations } from './presentations/projection';
import { readTagNames } from '../tags/rules';
import { normalizeRuntimeTelemetry } from './runtime/events';
import type { RuntimeTelemetry } from './runtime/types';
import type {
  AgentPresetRow,
  ConversationBlockView,
  ConversationDetail,
  ConversationPinView,
  DeliveryState,
  FailedTimerView,
  InlineRollView,
  InlineSpeakAttemptView,
  InlineStateView,
  AssistantRunTraceItem,
  AssistantRunTraceProjection,
  ConversationRow,
  ConversationSettingsInput,
  ConversationSummary,
  ConversationTimerView,
  CreateConversationInput,
  CreateConversationResult,
  InitEnvelope,
  MessagePage,
  MessagePageEnvelope,
  MessageRow,
  MessageView,
  PresentationView,
  ProjectRow,
  SessionPromptRevisionView,
  SessionReloadView,
  TheaterDocumentsState,
  TheaterDocumentView,
  VoiceProjection,
} from './types';

/**
 * Typed V4 adapters over the generic exo-shared transport (Plan Task 3).
 *
 * - `exo-shared/api` is used unmodified (CSRF, credentials, JSON, non-2xx);
 * - every top-level envelope is guarded here — a malformed response must
 *   surface as an error, never as an empty success;
 * - normalization happens only at this boundary and never mutates rows.
 */

/** UI-safe error carrying status + raw body + optional field map. */
export class AppApiError extends Error {
  readonly status: number | null;
  readonly body: unknown;
  readonly code: string;
  /** First message per field for DRF-style 400 bodies: {field: message}. */
  readonly fieldErrors: Record<string, string>;
  /** True when a 2xx write was accepted but its envelope was malformed —
   *  the write outcome is unknown and retrying could duplicate state. */
  readonly ambiguousWrite: boolean;

  constructor(
    message: string,
    options: {
      status?: number | null;
      body?: unknown;
      code?: string;
      fieldErrors?: Record<string, string>;
      ambiguousWrite?: boolean;
    } = {},
  ) {
    super(message);
    this.name = 'AppApiError';
    this.status = options.status ?? null;
    this.body = options.body;
    this.code = options.code ?? 'ERROR';
    this.fieldErrors = options.fieldErrors ?? {};
    this.ambiguousWrite = options.ambiguousWrite ?? false;
  }
}

/** Shared guarded-envelope error factory for feature adapters (chat + agents). */
export function contractError(message: string, body: unknown): AppApiError {
  return new AppApiError(message, { body, code: 'CONTRACT' });
}

/** Map a thrown transport error into AppApiError (network, HTTP, malformed). */
export function toAppApiError(cause: unknown): AppApiError {
  if (cause instanceof AppApiError) return cause;
  const err = cause as { message?: string; status?: unknown; body?: unknown };
  const status = typeof err?.status === 'number' ? err.status : null;
  if (status !== null) {
    const body = err?.body;
    return new AppApiError(err?.message ?? `请求失败 (${status})`, {
      status,
      body,
      fieldErrors: extractFieldErrors(body),
    });
  }
  if (err instanceof TypeError || cause instanceof TypeError) {
    return new AppApiError('网络连接失败，请检查后端服务', { status: null });
  }
  return new AppApiError(err?.message ?? '请求失败', { status: null });
}

/** DRF-style bodies: {"field": ["msg"]} or {"non_field_errors": [...]}. */
export function extractFieldErrors(body: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof body !== 'object' || body === null) return out;
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (Array.isArray(value) && typeof value[0] === 'string') {
      out[key] = value[0];
    } else if (typeof value === 'string') {
      out[key] = value;
    }
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeConversationRow(rawRow: unknown): ConversationSummary {
  if (!isRecord(rawRow)) {
    throw contractError('会话数据格式异常', rawRow);
  }
  const row = rawRow as unknown as ConversationRow;
  if (typeof row.is_prime !== 'boolean') {
    throw contractError('会话数据缺少有效的主会话标记', row);
  }
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    projectId: row.project === 0 ? null : row.project,
    projectName: row.project_name,
    agentType: row.agent_type,
    agentPresetId: row.agent_preset_id,
    lastMessageAt: row.last_message_at,
    thinkingLevel: typeof row.thinking_level === 'string' ? row.thinking_level : null,
    memoryInjectionEnabled:
      typeof row.memory_injection_enabled === 'boolean' ? row.memory_injection_enabled : null,
    isPrime: row.is_prime,
    tags: readTagNames(row.tags),
    sessionPrompt: typeof row.session_prompt === 'string' ? row.session_prompt : '',
    sessionPromptRevision: normalizeSessionPromptRevision(rawRow.session_prompt_revision),
    sessionReload: normalizeSessionReload(rawRow.session_reload),
    lastTurnTelemetry: normalizePersistedTelemetry(rawRow.last_turn_telemetry),
  };
}

/** Detail row (#176): the 7-key `inline_state` is mandatory, so its absence is a contract error. */
function normalizeConversationDetail(rawRow: Record<string, unknown>): ConversationDetail {
  return { ...normalizeConversationRow(rawRow), inlineState: normalizeInlineState(rawRow.inline_state) };
}

/** `last_turn_telemetry` (#164): persisted last-turn snapshot, null when absent or malformed. */
export function normalizePersistedTelemetry(raw: unknown): RuntimeTelemetry | null {
  if (raw === null || raw === undefined) return null;
  const normalized = normalizeRuntimeTelemetry(raw);
  if (!normalized || Object.keys(normalized).length === 0) return null;
  return normalized;
}

const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/** `session_prompt_revision` (#122): latest prompt edit metadata, null when absent or malformed. */
export function normalizeSessionPromptRevision(raw: unknown): SessionPromptRevisionView | null {
  if (!isRecord(raw)) return null;
  if (
    !isInt(raw.id) ||
    typeof raw.modified_by !== 'string' ||
    typeof raw.modified_at !== 'string' ||
    typeof raw.before !== 'string'
  ) {
    return null;
  }
  return {
    id: raw.id,
    modifiedBy: raw.modified_by,
    modifiedAt: raw.modified_at,
    before: raw.before,
  };
}

/** `session_reload` (#122): pending reload reservation, null when absent or malformed. */
export function normalizeSessionReload(raw: unknown): SessionReloadView | null {
  if (!isRecord(raw)) return null;
  if (
    !isInt(raw.id) ||
    !isInt(raw.version) ||
    typeof raw.status !== 'string' ||
    typeof raw.requested_by !== 'string' ||
    typeof raw.requested_at !== 'string' ||
    typeof raw.created_at !== 'string'
  ) {
    return null;
  }
  return {
    id: raw.id,
    version: raw.version,
    status: raw.status,
    reason: typeof raw.reason === 'string' ? raw.reason : null,
    requestedBy: raw.requested_by,
    requestedAt: raw.requested_at,
    createdAt: raw.created_at,
    cancelledAt: typeof raw.cancelled_at === 'string' ? raw.cancelled_at : null,
    consumedAt: typeof raw.consumed_at === 'string' ? raw.consumed_at : null,
    consumedPath: typeof raw.consumed_path === 'string' ? raw.consumed_path : null,
    oldGeneration: isInt(raw.old_generation) ? raw.old_generation : null,
    newGeneration: isInt(raw.new_generation) ? raw.new_generation : null,
    instructionsChanged: typeof raw.instructions_changed === 'boolean' ? raw.instructions_changed : null,
    lastFailureCode: typeof raw.last_failure_code === 'string' ? raw.last_failure_code : null,
    lastFailedAt: typeof raw.last_failed_at === 'string' ? raw.last_failed_at : null,
  };
}

/** `inline_state.pins` (#130 CP2); malformed items are dropped, absent state = no pins. */
export function normalizePins(state: unknown): ConversationPinView[] {
  if (!isRecord(state) || !Array.isArray(state.pins)) return [];
  return state.pins.flatMap((pin: unknown) => {
    if (!isRecord(pin)) return [];
    const author = normalizeInlineAuthor(pin.author);
    return isInt(pin.id) && typeof pin.content === 'string' && author !== null && typeof pin.created_at === 'string'
      ? [
          {
            id: pin.id,
            content: pin.content,
            author,
            color: normalizePinColor(pin.color),
            createdAt: pin.created_at,
          },
        ]
      : [];
  });
}

/**
 * `inline_state` (#176, contract v1 §3). Fail-closed: whatever decides sending,
 * and every failed timer the user must act on, is either exact or an error —
 * never a guess that sending is allowed. Malformed pins / timers rows are
 * display-only and still dropped one by one.
 */
export function normalizeInlineState(raw: unknown): InlineStateView {
  if (
    !isRecord(raw) ||
    !isInt(raw.pending_queue_count) ||
    raw.pending_queue_count < 0 ||
    typeof raw.backend_turn_running !== 'boolean' ||
    typeof raw.runtime_recovery_pending !== 'boolean' ||
    (raw.backend_turn_running && raw.runtime_recovery_pending) ||
    !Array.isArray(raw.pins) ||
    !Array.isArray(raw.timers) ||
    !Array.isArray(raw.failed_timers)
  ) {
    throw contractError('会话状态数据异常', raw);
  }
  return {
    block: readBlock(raw.block),
    pendingQueueCount: raw.pending_queue_count,
    backendTurnRunning: raw.backend_turn_running,
    runtimeRecoveryPending: raw.runtime_recovery_pending,
    pins: normalizePins(raw),
    timers: normalizeTimers(raw),
    failedTimers: raw.failed_timers.map(readFailedTimer),
  };
}

function readBlock(raw: unknown): ConversationBlockView | null {
  if (raw === null) return null;
  if (!isRecord(raw) || typeof raw.unblock_at !== 'string' || Number.isNaN(Date.parse(raw.unblock_at))) {
    throw contractError('会话禁言状态数据异常', raw);
  }
  return { unblockAt: raw.unblock_at };
}

function readFailedTimer(raw: unknown): FailedTimerView {
  if (
    !isRecord(raw) ||
    !isInt(raw.id) ||
    typeof raw.title !== 'string' ||
    typeof raw.fire_at !== 'string' ||
    typeof raw.failed_at !== 'string' ||
    typeof raw.failure_code !== 'string' ||
    raw.failure_code === ''
  ) {
    throw contractError('失败定时数据异常', raw);
  }
  return {
    id: raw.id,
    title: raw.title,
    fireAt: raw.fire_at,
    failedAt: raw.failed_at,
    failureCode: raw.failure_code,
  };
}

/** `delivery_state` (#176); absent on rows of older backends, unknown values are errors. */
export function normalizeDeliveryState(raw: unknown): DeliveryState {
  if (raw === undefined || raw === '') return '';
  if (raw === 'queued' || raw === 'admitted') return raw;
  throw contractError('消息投递状态异常', raw);
}

/** `inline_state.timers`; malformed items are dropped, absent state = no timers. */
export function normalizeTimers(state: unknown): ConversationTimerView[] {
  if (!isRecord(state) || !Array.isArray(state.timers)) return [];
  return state.timers.flatMap((timer: unknown) =>
    isRecord(timer) &&
    isInt(timer.id) &&
    typeof timer.title === 'string' &&
    typeof timer.fire_at === 'string' &&
    typeof timer.created_at === 'string'
      ? [
          {
            id: timer.id,
            title: timer.title,
            fireAt: timer.fire_at,
            createdAt: timer.created_at,
          },
        ]
      : [],
  );
}

/** `inline_rolls[]` (#130 CP2); malformed items are dropped. */
export function normalizeInlineRolls(value: unknown): InlineRollView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((roll: unknown) =>
    isRecord(roll) &&
    isInt(roll.tag_index) &&
    typeof roll.expression === 'string' &&
    Array.isArray(roll.dice) &&
    roll.dice.every(isInt) &&
    isInt(roll.total)
      ? [{ tagIndex: roll.tag_index, expression: roll.expression, dice: [...roll.dice], total: roll.total }]
      : [],
  );
}

const TRACE_ID_MAX = 128;
const TRACE_ARGUMENT_MAX = 500;
const TRACE_RESULT_MAX = 1000;
const TRACE_ERROR_MAX = 500;
const TRACE_TOOL_LIFECYCLES = new Set(['started', 'succeeded', 'failed', 'incomplete']);

function validTraceIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Array.from(value).length <= TRACE_ID_MAX;
}

function optionalBoundedText(
  row: Record<string, unknown>,
  key: string,
  limit: number,
): { valid: boolean; value?: string | null } {
  if (!(key in row)) return { valid: true };
  const value = row[key];
  if (value === null) return { valid: true, value: null };
  return typeof value === 'string' && Array.from(value).length <= limit
    ? { valid: true, value }
    : { valid: false };
}

/**
 * Fail-closed history trace normalization. A malformed additive field cannot
 * block or alter canonical message content; callers receive `null` instead.
 */
export function normalizeAssistantRunTrace(value: unknown): AssistantRunTraceProjection | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (value.availability === 'legacy_unavailable') {
    return value.reason === 'ordering_unavailable'
      ? { version: 1, availability: 'legacy_unavailable', reason: 'ordering_unavailable' }
      : null;
  }
  if (value.availability !== 'available' || !Array.isArray(value.items)) return null;
  if (
    value.items.length > 200 ||
    new TextEncoder().encode(JSON.stringify(value)).byteLength > 64 * 1024 ||
    ('truncated' in value && typeof value.truncated !== 'boolean')
  ) return null;

  const items: AssistantRunTraceItem[] = [];
  const itemIds = new Set<string>();
  const callIds = new Set<string>();
  let priorOrder = -1;
  for (const candidate of value.items) {
    if (!isRecord(candidate)) return null;
    const { item_id: itemId, order, kind } = candidate;
    if (
      !validTraceIdentity(itemId) ||
      itemIds.has(itemId) ||
      !Number.isInteger(order) ||
      (order as number) < 0 ||
      (order as number) <= priorOrder
    ) return null;
    itemIds.add(itemId);
    priorOrder = order as number;

    if (kind === 'thinking') {
      if (typeof candidate.text !== 'string' || candidate.text.length === 0) return null;
      items.push({ itemId, order: order as number, kind: 'thinking', text: candidate.text });
      continue;
    }
    if (kind !== 'tool') return null;
    const callId = candidate.call_id;
    const toolName = candidate.tool_name;
    const lifecycle = candidate.lifecycle;
    const argument = optionalBoundedText(candidate, 'argument_preview', TRACE_ARGUMENT_MAX);
    const result = optionalBoundedText(candidate, 'result_summary', TRACE_RESULT_MAX);
    const error = optionalBoundedText(candidate, 'error_summary', TRACE_ERROR_MAX);
    const duration = candidate.duration_ms;
    if (
      !validTraceIdentity(callId) || callIds.has(callId) ||
      !validTraceIdentity(toolName) ||
      typeof lifecycle !== 'string' || !TRACE_TOOL_LIFECYCLES.has(lifecycle) ||
      !argument.valid || !result.valid || !error.valid ||
      ('duration_ms' in candidate && duration !== null &&
        (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0))
    ) return null;
    callIds.add(callId);
    items.push({
      itemId,
      order: order as number,
      kind: 'tool',
      callId,
      lifecycle: lifecycle as 'started' | 'succeeded' | 'failed' | 'incomplete',
      toolName,
      ...('argument_preview' in candidate ? { argumentPreview: argument.value } : {}),
      ...('result_summary' in candidate ? { resultSummary: result.value } : {}),
      ...('error_summary' in candidate ? { errorSummary: error.value } : {}),
      ...('duration_ms' in candidate ? { durationMs: duration as number | null } : {}),
    });
  }
  return {
    version: 1,
    availability: 'available',
    items,
    ...('truncated' in value ? { truncated: value.truncated as boolean } : {}),
  };
}

/**
 * Fail-closed message voice projection (CP-B B5 read model). Only the two
 * strict booleans the backend emits survive; unknown extra keys are ignored
 * and malformed additive data returns `null` without ever touching canonical
 * content. The former `directed` flag was removed with the CP-B read model.
 */
export function normalizeVoiceProjection(value: unknown): VoiceProjection | null {
  if (!isRecord(value)) return null;
  const { available, cached } = value;
  if (typeof available !== 'boolean' || typeof cached !== 'boolean') {
    return null;
  }
  return { available, cached };
}

/** Canonical UUID string (case-insensitive; backend emits lowercase). */
const CLIENT_TURN_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A+ wire validity predicate; shared by the read normalizer and the POST builder. */
export function isValidClientTurnId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_TURN_ID_PATTERN.test(value);
}

/**
 * A+ ordinary-send correlation, fail-closed: an absent/null row stays `null`
 * and a malformed value never participates in the optimistic-row handoff
 * (exact non-null equality is the only accepted proof).
 */
export function normalizeClientTurnId(value: unknown): string | null {
  return isValidClientTurnId(value) ? value : null;
}

export function normalizeMessageRow(row: MessageRow): MessageView {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    reasoningContent: row.reasoning_content,
    assistantRunTrace:
      row.role === 'assistant' ? normalizeAssistantRunTrace(row.assistant_run_trace) : null,
    voice: row.role === 'assistant' ? normalizeVoiceProjection(row.voice) : null,
    voiceToolErrors:
      row.role === 'assistant' ? normalizeVoiceToolErrorList(row.voice_tool_errors) : [],
    clientTurnId: normalizeClientTurnId(row.client_turn_id),
    platform: row.platform,
    modelVersion: row.model_version,
    tokenCount: row.token_count,
    indexInSession: row.index_in_session,
    attachmentIds: row.attachment_ids,
    attachmentsMeta: row.attachments_meta,
    attachments: normalizeMessageAttachments(row.attachments, row.attachments_meta),
    presentations: normalizePresentations(row.presentations),
    inlineRolls: row.role === 'assistant' ? normalizeInlineRolls(row.inline_rolls) : [],
    inlineSpeaks: normalizeInlineSpeakList(row.inline_speaks, row.role),
    deliveryState: normalizeDeliveryState(row.delivery_state),
    createdAt: row.created_at,
  };
}

// ── Conversations ─────────────────────────────────────────────────────────

/** GET /api/agents/conversations/ — bare array; order is authoritative. */
export async function listConversations(): Promise<ConversationSummary[]> {
  const raw = await apiFetch('/api/agents/conversations/');
  if (!Array.isArray(raw)) throw contractError('会话列表接口返回格式异常', raw);
  // Normalize into new objects; never mutate the server DTO array.
  return raw.map((row: unknown) => normalizeConversationRow(row));
}

/** GET /api/agents/conversations/<id>/ */
export async function getConversation(id: number): Promise<ConversationDetail> {
  const raw = await apiFetch(`/api/agents/conversations/${id}/`);
  if (!isRecord(raw) || typeof (raw as Record<string, unknown>).id !== 'number') {
    throw contractError('会话详情接口返回格式异常', raw);
  }
  return normalizeConversationDetail(raw);
}

/**
 * PATCH /api/agents/conversations/<id>/ with { is_prime: true } (Gate 0 / CP-C).
 * Atomically transfers Prime to this conversation within the G045 preset.
 */
export async function setPrimeConversation(id: number): Promise<ConversationSummary> {
  let raw: unknown;
  try {
    raw = await apiFetch(`/api/agents/conversations/${id}/`, {
      method: 'PATCH',
      body: { is_prime: true },
    });
  } catch (cause) {
    const appErr = toAppApiError(cause);
    const isAmbiguous =
      appErr.status === null || (typeof appErr.status === 'number' && appErr.status >= 500);
    if (isAmbiguous) {
      throw new AppApiError(appErr.message, {
        status: appErr.status,
        body: appErr.body,
        code: appErr.code,
        fieldErrors: appErr.fieldErrors,
        ambiguousWrite: true,
      });
    }
    throw appErr;
  }

  if (
    !isRecord(raw) ||
    typeof raw.id !== 'number' ||
    raw.id !== id ||
    typeof raw.is_prime !== 'boolean'
  ) {
    throw new AppApiError('设置主会话接口返回格式异常', {
      body: raw,
      code: 'CONTRACT',
      ambiguousWrite: true,
    });
  }

  return normalizeConversationRow(raw);
}

/** PATCH /api/agents/conversations/<id>/ with { tags, session_prompt } (#96, #122). */
export async function updateConversationSettings(
  id: number,
  input: ConversationSettingsInput,
): Promise<ConversationDetail> {
  const raw = await apiFetch(`/api/agents/conversations/${id}/`, {
    method: 'PATCH',
    body: { tags: input.tags, session_prompt: input.sessionPrompt },
  });
  if (!isRecord(raw) || raw.id !== id) {
    throw contractError('会话设定接口返回格式异常', raw);
  }
  return normalizeConversationDetail(raw);
}

// ── Session reload reservation (#122) ────────────────────────────────────

const sessionReloadPath = (id: number) => `/api/agents/conversations/${id}/session-reload/`;

/** POST /api/agents/conversations/<id>/session-reload/ — book next-turn reload. */
export async function requestSessionReload(
  id: number,
  reason?: string | null,
): Promise<{ reload: SessionReloadView; created: boolean }> {
  const body = reason !== undefined && reason !== null && reason.trim() !== '' ? { reason } : {};
  const raw = await apiFetch(sessionReloadPath(id), {
    method: 'POST',
    body,
  });
  const reload = isRecord(raw) ? normalizeSessionReload(raw.reload) : null;
  if (!isRecord(raw) || !reload || typeof raw.created !== 'boolean') {
    throw contractError('会话重载预约接口返回格式异常', raw);
  }
  return { reload, created: raw.created };
}

/** DELETE /api/agents/conversations/<id>/session-reload/ — cancel pending reload. */
export async function cancelSessionReload(id: number): Promise<{ cancelled: SessionReloadView }> {
  const raw = await apiFetch(sessionReloadPath(id), { method: 'DELETE' });
  const cancelled = isRecord(raw) ? normalizeSessionReload(raw.cancelled) : null;
  if (!isRecord(raw) || !cancelled) {
    throw contractError('撤回会话重载接口返回格式异常', raw);
  }
  return { cancelled };
}

export function sessionReloadErrorMessage(body: unknown): string | null {
  if (!isRecord(body)) return null;
  if (typeof body.message === 'string' && body.message.trim()) return body.message;
  if (typeof body.error === 'string' && body.error.trim()) return body.error;
  return null;
}

// ── Theater documents (#128, ReactSheet §1.2.1) ──────────────────────────

const theaterDocumentsPath = (id: number) => `/api/agents/conversations/${id}/theater-documents/`;

function normalizeTheaterDocument(raw: unknown): TheaterDocumentView | null {
  if (!isRecord(raw)) return null;
  const { id, filename, char_count, position, created_at } = raw;
  if (
    typeof id !== 'number' ||
    typeof filename !== 'string' ||
    typeof char_count !== 'number' ||
    typeof position !== 'number' ||
    typeof created_at !== 'string'
  ) {
    return null;
  }
  return { id, filename, charCount: char_count, position, createdAt: created_at };
}

function normalizeTheaterDocumentsState(raw: unknown): TheaterDocumentsState {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.documents) ||
    typeof raw.total_chars !== 'number' ||
    typeof raw.limit !== 'number' ||
    typeof raw.injected !== 'boolean'
  ) {
    throw contractError('剧本文档接口返回格式异常', raw);
  }
  const documents = raw.documents.map(normalizeTheaterDocument);
  if (documents.some((doc) => doc === null)) {
    throw contractError('剧本文档接口返回格式异常', raw);
  }
  return {
    documents: documents as TheaterDocumentView[],
    totalChars: raw.total_chars,
    limit: raw.limit,
    injected: raw.injected,
  };
}

/** GET .../theater-documents/ */
export async function getTheaterDocuments(id: number): Promise<TheaterDocumentsState> {
  return normalizeTheaterDocumentsState(await apiFetch(theaterDocumentsPath(id)));
}

/** POST .../theater-documents/ — one multipart batch (`files`), all-or-nothing. */
export async function uploadTheaterDocuments(id: number, files: File[]): Promise<TheaterDocumentsState> {
  const form = new FormData();
  for (const file of files) form.append('files', file);
  return normalizeTheaterDocumentsState(
    await apiFetch(theaterDocumentsPath(id), { method: 'POST', body: form }),
  );
}

/** DELETE /api/agents/conversations/<id>/pins/<pinId>/ — sticky-note × (204; 404 = already gone). */
export async function deleteConversationPin(id: number, pinId: number): Promise<void> {
  await apiFetch(`/api/agents/conversations/${id}/pins/${pinId}/`, { method: 'DELETE' });
}

/** DELETE /api/agents/conversations/<id>/timers/<timerId>/ — a failed timer ×; 404 = already dismissed (#176). */
export async function dismissFailedTimer(id: number, timerId: number): Promise<void> {
  try {
    await apiFetch(`/api/agents/conversations/${id}/timers/${timerId}/`, { method: 'DELETE' });
  } catch (cause) {
    if (toAppApiError(cause).status !== 404) throw cause;
  }
}

/** DELETE .../theater-documents/<docId>/ */
export async function deleteTheaterDocument(id: number, docId: number): Promise<TheaterDocumentsState> {
  return normalizeTheaterDocumentsState(
    await apiFetch(`${theaterDocumentsPath(id)}${docId}/`, { method: 'DELETE' }),
  );
}

/** Backend `{code, message, filename?}` → one Chinese line; null for other errors. */
export function theaterDocumentErrorMessage(body: unknown): string | null {
  if (!isRecord(body) || typeof body.code !== 'string' || typeof body.message !== 'string') return null;
  if (!body.code.startsWith('theater_document_')) return null;
  return typeof body.filename === 'string' ? `「${body.filename}」${body.message}` : body.message;
}

/** PATCH /api/agents/conversations/<id>/messages/<messageId>/ — replaces the body only (#107). */
export async function editAssistantMessage(
  conversationId: number,
  messageId: number,
  content: string,
): Promise<MessageView> {
  const raw = await apiFetch(`/api/agents/conversations/${conversationId}/messages/${messageId}/`, {
    method: 'PATCH',
    body: { content },
  });
  if (!isRecord(raw) || raw.id !== messageId) {
    throw contractError('消息编辑接口返回格式异常', raw);
  }
  return normalizeMessageRow(raw as unknown as MessageRow);
}

/** What one retry of a `<speak>` came to (#176, contract v2 §10.1). `message` is ready to show. */
export type InlineSpeakRetryOutcome =
  | { kind: 'rendered'; attempt: InlineSpeakAttemptView; presentation: PresentationView }
  /** The backend recorded this failure. */
  | { kind: 'failed'; attempt: InlineSpeakAttemptView }
  /** It could not even record it (Erratum E1): the state must be read again. */
  | { kind: 'failed_unpersisted'; code: string }
  | {
      kind:
        | 'stale_or_ineligible'
        | 'content_changed'
        | 'in_progress'
        | 'superseded'
        | 'rejected'
        | 'malformed_response'
        | 'transport_error';
      message: string;
    };

/**
 * POST .../messages/<messageId>/speak/<tagIndex>/retry/ — no body: the backend
 * speaks the persisted text. Resolves for every answer, and for none.
 */
export async function retryInlineSpeak(
  conversationId: number,
  messageId: number,
  tagIndex: number,
): Promise<InlineSpeakRetryOutcome> {
  let raw: unknown;
  try {
    raw = await apiFetch(
      `/api/agents/conversations/${conversationId}/messages/${messageId}/speak/${tagIndex}/retry/`,
      { method: 'POST' },
    );
  } catch (cause) {
    const { status, body } = toAppApiError(cause);
    return readSpeakRefusal(status, isRecord(body) ? body : {}, tagIndex);
  }
  const attempt = isRecord(raw) ? readSpeakAttempt(raw, tagIndex) : null;
  const [presentation] = isRecord(raw) ? normalizePresentations([raw.presentation]) : [];
  if (
    !isRecord(raw) ||
    raw.status !== 'rendered' ||
    attempt?.status !== 'rendered' ||
    presentation?.surface !== 'voice' ||
    presentation.inlineTagIndex !== tagIndex
  ) {
    return { kind: 'malformed_response', message: '语音响应格式异常，正在同步最新状态' };
  }
  return { kind: 'rendered', attempt, presentation };
}

function readSpeakAttempt(body: Record<string, unknown>, tagIndex: number): InlineSpeakAttemptView | null {
  const attempt = normalizeInlineSpeakAttempt(body.inline_speak);
  return attempt?.tagIndex === tagIndex ? attempt : null;
}

const SPEAK_FAILED_STATUSES: ReadonlySet<number | null> = new Set([422, 500, 502, 503, 504]);

function readSpeakRefusal(
  status: number | null,
  body: Record<string, unknown>,
  tagIndex: number,
): InlineSpeakRetryOutcome {
  const say = (fallback: string) => (typeof body.error === 'string' && body.error !== '' ? body.error : fallback);
  if (status === 404) return { kind: 'stale_or_ineligible', message: say('未找到对应的语音消息') };
  if (status === 409) {
    switch (body.code) {
      case 'speak_content_changed':
        return { kind: 'content_changed', message: say('消息内容已修改，请重新合成') };
      case 'speak_retry_in_progress':
        return { kind: 'in_progress', message: '该段语音仍在后台合成中，请稍后再试' };
      case 'speak_retry_superseded':
        return { kind: 'superseded', message: say('该次重试已被更新的请求接管') };
      default:
        return { kind: 'rejected', message: say('当前无法合成语音，请稍后再试') };
    }
  }
  if (SPEAK_FAILED_STATUSES.has(status)) {
    const attempt = readSpeakAttempt(body, tagIndex);
    if (attempt?.status === 'failed') return { kind: 'failed', attempt };
    if (status === 500 && body.inline_speak === null) {
      return { kind: 'failed_unpersisted', code: typeof body.code === 'string' ? body.code : 'artifact_publish_failed' };
    }
    if (status === 422 && !('inline_speak' in body)) {
      return { kind: 'stale_or_ineligible', message: say('该段语音当前无法合成') };
    }
  }
  return { kind: 'transport_error', message: '网络连接异常，请检查服务后重试' };
}

export interface LocalFilePreview {
  name: string;
  content: string;
  size: number;
  truncated: boolean;
}

/**
 * POST /api/agents/conversations/<id>/messages/<messageId>/local-file/ (#91).
 * `href` is the raw Markdown link target exactly as written in the message
 * (including any `#L` fragment). Failures keep the backend `error_code` on
 * `AppApiError.code`.
 */
export async function previewLocalFile(
  conversationId: number,
  messageId: number,
  href: string,
): Promise<LocalFilePreview> {
  let raw: unknown;
  try {
    raw = await apiFetch(`/api/agents/conversations/${conversationId}/messages/${messageId}/local-file/`, {
      method: 'POST',
      body: { href },
    });
  } catch (cause) {
    const error = toAppApiError(cause);
    const code = isRecord(error.body) && typeof error.body.error_code === 'string' ? error.body.error_code : null;
    if (code === null) throw error;
    throw new AppApiError(error.message, { status: error.status, body: error.body, code });
  }
  if (
    !isRecord(raw) ||
    typeof raw.name !== 'string' ||
    typeof raw.content !== 'string' ||
    typeof raw.size !== 'number' ||
    typeof raw.truncated !== 'boolean'
  ) {
    throw contractError('文件预览接口返回格式异常', raw);
  }
  return { name: raw.name, content: raw.content, size: raw.size, truncated: raw.truncated };
}

// ── Conversation create (canonical init only — never POST .../conversations/) ─

/** POST /api/agents/sessions/init/ */
export async function createConversation(input: CreateConversationInput): Promise<CreateConversationResult> {
  const body: Record<string, unknown> = {
    preset_id: input.presetId,
    project_id: input.projectId,
    thinking_level: 'auto',
  };
  if (input.name !== undefined && input.name.trim() !== '') body.name = input.name.trim();
  if (input.frozenProjectIds !== undefined) body.frozen_project_ids = input.frozenProjectIds;
  if (input.tags !== undefined && input.tags.length > 0) body.tags = input.tags;
  if (input.sessionPrompt !== undefined && input.sessionPrompt.trim() !== '') {
    body.session_prompt = input.sessionPrompt;
  }
  const raw: InitEnvelope = await apiFetch('/api/agents/sessions/init/', { method: 'POST', body });
  const conversationId = raw?.data?.conversation_id;
  const sessionName = raw?.data?.session_name;
  if (!Number.isInteger(conversationId) || (conversationId as number) <= 0 || typeof sessionName !== 'string') {
    // P1A-B0 (frozen 2026-09-02): init must return a POSITIVE INTEGER
    // canonical conversation_id. A malformed success envelope is a terminal
    // ambiguous-write: the server accepted the write (2xx) but its outcome is
    // unknown — the caller must lock resubmission and never infer the id from
    // a list/name lookup.
    throw new AppApiError('会话已创建，但返回缺少有效的会话编号；结果不确定。请关闭本窗口，从最近会话中打开（避免重复创建）。', {
      body: raw,
      code: 'CONTRACT',
      ambiguousWrite: true,
    });
  }
  return { conversationId: conversationId as number, sessionName };
}

// ── Agent presets & projects ──────────────────────────────────────────────

/** GET /api/agents/presets/ — backend already filters is_visible=True. */
export async function listVisiblePresets(): Promise<AgentPresetRow[]> {
  const raw = await apiFetch('/api/agents/presets/');
  if (!Array.isArray(raw)) throw contractError('预设列表接口返回格式异常', raw);
  return raw as AgentPresetRow[];
}

/**
 * GET /api/core/projects/ — the single canonical Projects-list owner (P2B §5.2).
 * Bare array; backend order is authoritative. Row guard: a row without a
 * positive integer id + string name cannot produce a valid card link and must
 * surface as an explicit contract error, never as broken UI (P2B §5.3 — "malformed
 * success" is distinguishable from empty/error). This is the minimum identity
 * guard, not a general project validation framework.
 */
export async function listProjects(): Promise<ProjectRow[]> {
  const raw = await apiFetch('/api/core/projects/');
  if (!Array.isArray(raw)) throw contractError('项目列表接口返回格式异常', raw);
  for (const item of raw) {
    const row = item as Record<string, unknown> | null;
    if (
      typeof row !== 'object' ||
      row === null ||
      typeof row.id !== 'number' ||
      !Number.isInteger(row.id) ||
      (row.id as number) <= 0 ||
      typeof row.name !== 'string'
    ) {
      throw contractError('项目列表接口包含异常行', raw);
    }
  }
  return raw as ProjectRow[];
}

// ── Message history (offset counts back from the newest end) ──────────────

/** GET /api/agents/chat/<id>/?limit=<N>&offset=<N> */
export async function fetchMessagePage(
  conversationId: number,
  offset: number,
  limit = 50,
): Promise<MessagePage> {
  const raw: MessagePageEnvelope = await apiFetch(`/api/agents/chat/${conversationId}/`, {
    params: { limit, offset },
  });
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !Array.isArray(raw.messages) ||
    typeof raw.has_more !== 'boolean' ||
    typeof raw.total_count !== 'number'
  ) {
    throw contractError('消息历史接口返回格式异常', raw);
  }
  return {
    messages: raw.messages.map((row: MessageRow) => normalizeMessageRow(row)),
    totalCount: raw.total_count,
    hasMore: raw.has_more,
    offset,
  };
}
