import { apiFetch } from 'exo-shared/api';
import { AppApiError, contractError, extractFieldErrors } from '../chat/api';
import type {
  ArchivedRegisterItem,
  ArchivedRegistersResponse,
  MaintenanceDiffRecord,
  MaintenanceEventDetail,
  MaintenanceEventListItem,
  MaintenanceEventsResponse,
  MaintenanceMode,
  MaintenanceNoteStatus,
  MaintenanceOperationCounts,
  MaintenanceStatus,
  RegisterSnapshotItem,
} from './types';

export const VALID_MAINTENANCE_MODES = new Set<string>(['ordinary', 'deep']);
export const VALID_MAINTENANCE_STATUSES = new Set<string>(['running', 'succeeded', 'failed']);
export const VALID_NOTE_STATUSES = new Set<string>(['pending', 'written', 'missing']);

/** Canonical 8-char lowercase hex run_id accepted by `/api/agents/maintenance/events/<run_id>/`. */
const MAINTENANCE_RUN_ID_PATTERN = /^[0-9a-f]{8}$/;

export function isValidMaintenanceRunId(value: string | null | undefined): value is string {
  return typeof value === 'string' && MAINTENANCE_RUN_ID_PATTERN.test(value);
}

/**
 * UI-safe Maintenance error carrying HTTP status, parsed body, and server error code
 * (aligns with HeartbeatApiError: preserves `invalid_run_id`, `event_not_found`,
 * `not_archived`, `register_not_found`, etc.).
 */
export class MaintenanceApiError extends AppApiError {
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
    super(message, options);
    this.name = 'MaintenanceApiError';
  }
}

export function toMaintenanceApiError(cause: unknown): MaintenanceApiError {
  if (cause instanceof MaintenanceApiError) return cause;
  if (cause instanceof AppApiError) {
    let code = cause.code;
    let message = cause.message;
    if (typeof cause.body === 'object' && cause.body !== null) {
      const raw = cause.body as Record<string, unknown>;
      if (typeof raw.code === 'string') code = raw.code;
      if (typeof raw.error === 'string') message = raw.error;
      else if (typeof raw.detail === 'string') message = raw.detail;
    }
    return new MaintenanceApiError(message, {
      status: cause.status,
      body: cause.body,
      code,
      fieldErrors: cause.fieldErrors,
      ambiguousWrite: cause.ambiguousWrite,
    });
  }

  const err = cause as { message?: string; status?: unknown; body?: unknown };
  const status = typeof err?.status === 'number' ? err.status : null;
  const body = err?.body;

  if (typeof body === 'object' && body !== null) {
    const raw = body as Record<string, unknown>;
    const code =
      typeof raw.code === 'string' ? raw.code : status !== null ? `HTTP_${status}` : 'ERROR';
    const msg =
      typeof raw.error === 'string'
        ? raw.error
        : typeof raw.detail === 'string'
          ? raw.detail
          : err?.message ?? `请求失败 (${status})`;
    return new MaintenanceApiError(msg, {
      status,
      body,
      code,
      fieldErrors: extractFieldErrors(body),
    });
  }

  if (status !== null) {
    return new MaintenanceApiError(err?.message ?? `请求失败 (${status})`, {
      status,
      body,
      code: `HTTP_${status}`,
      fieldErrors: extractFieldErrors(body),
    });
  }

  if (err instanceof TypeError || cause instanceof TypeError) {
    return new MaintenanceApiError('网络连接失败，请检查后端服务', {
      status: null,
      code: 'NETWORK_ERROR',
    });
  }

  return new MaintenanceApiError(err?.message ?? '请求失败', {
    status: null,
    code: 'ERROR',
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireObject(raw: unknown, label: string): Record<string, unknown> {
  if (!isRecord(raw)) {
    throw contractError(`${label} 返回格式异常`, raw);
  }
  return raw;
}

function requireString(value: unknown, field: string, parent: unknown): string {
  if (typeof value !== 'string') {
    throw contractError(`字段 ${field} 类型异常`, parent);
  }
  return value;
}

function requireNullableString(value: unknown, field: string, parent: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw contractError(`字段 ${field} 类型异常`, parent);
  }
  return value;
}

function requireNumber(value: unknown, field: string, parent: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw contractError(`字段 ${field} 数值异常`, parent);
  }
  return value;
}

function requireBoolean(value: unknown, field: string, parent: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw contractError(`字段 ${field} 布尔值异常`, parent);
  }
  return value;
}

function requireEnum<T extends string>(
  value: unknown,
  allowed: Set<string>,
  field: string,
  parent: unknown,
): T {
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw contractError(`未知的枚举值 ${field}: ${String(value)}`, parent);
  }
  return value as T;
}

function normalizeOperationCounts(raw: unknown, parent: unknown): MaintenanceOperationCounts {
  if (!isRecord(raw)) {
    throw contractError('字段 operation_counts 类型异常', parent);
  }
  const out: MaintenanceOperationCounts = {};
  for (const [table, actions] of Object.entries(raw)) {
    if (!isRecord(actions)) {
      throw contractError(`字段 operation_counts.${table} 类型异常`, parent);
    }
    const actionCounts: Record<string, number> = {};
    for (const [action, count] of Object.entries(actions)) {
      if (typeof count !== 'number' || !Number.isFinite(count)) {
        throw contractError(`字段 operation_counts.${table}.${action} 数值异常`, parent);
      }
      actionCounts[action] = count;
    }
    out[table] = actionCounts;
  }
  return out;
}

function normalizeDiffRecord(raw: unknown): MaintenanceDiffRecord {
  const r = requireObject(raw, 'diff_record');
  const idVal = r.id;
  if (idVal !== null && idVal !== undefined && (typeof idVal !== 'number' || !Number.isInteger(idVal))) {
    throw contractError('字段 diff_record.id 类型异常', r);
  }
  const before = r.before === null || r.before === undefined ? null : requireObject(r.before, 'diff_record.before');
  const after = r.after === null || r.after === undefined ? null : requireObject(r.after, 'diff_record.after');
  return {
    seq: requireNumber(r.seq, 'seq', r),
    phase: requireString(r.phase, 'phase', r),
    table: requireString(r.table, 'table', r),
    target: requireNullableString(r.target, 'target', r),
    action: requireString(r.action, 'action', r),
    id: idVal ?? null,
    before,
    after,
    at: requireString(r.at, 'at', r),
  };
}

function normalizeRegisterSnapshotItem(raw: unknown): RegisterSnapshotItem {
  const r = requireObject(raw, 'register_snapshot');
  return {
    id: requireNumber(r.id, 'id', r),
    content: requireString(r.content, 'content', r),
    modifiedAt: requireString(r.modified_at, 'modified_at', r),
  };
}

export function normalizeMaintenanceEventListItem(raw: unknown): MaintenanceEventListItem {
  const r = requireObject(raw, 'maintenance_event');
  return {
    runId: requireString(r.run_id, 'run_id', r),
    presetId: requireNumber(r.preset_id, 'preset_id', r),
    mode: requireEnum<MaintenanceMode>(r.mode, VALID_MAINTENANCE_MODES, 'mode', r),
    status: requireEnum<MaintenanceStatus>(r.status, VALID_MAINTENANCE_STATUSES, 'status', r),
    noteStatus: requireEnum<MaintenanceNoteStatus>(r.note_status, VALID_NOTE_STATUSES, 'note_status', r),
    moltNote: requireString(r.molt_note, 'molt_note', r),
    operationCounts: normalizeOperationCounts(r.operation_counts, r),
    startedAt: requireString(r.started_at, 'started_at', r),
    completedAt: requireNullableString(r.completed_at, 'completed_at', r),
  };
}

export function normalizeMaintenanceEventsResponse(raw: unknown): MaintenanceEventsResponse {
  const r = requireObject(raw, 'maintenance_events');
  if (!Array.isArray(r.events)) {
    throw contractError('字段 events 不是数组', r);
  }
  return {
    events: r.events.map(normalizeMaintenanceEventListItem),
    totalCount: requireNumber(r.total_count, 'total_count', r),
    hasMore: requireBoolean(r.has_more, 'has_more', r),
  };
}

export function normalizeMaintenanceEventDetail(raw: unknown): MaintenanceEventDetail {
  const base = normalizeMaintenanceEventListItem(raw);
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.diff_records)) {
    throw contractError('字段 diff_records 不是数组', r);
  }
  if (!Array.isArray(r.register_before)) {
    throw contractError('字段 register_before 不是数组', r);
  }
  if (!Array.isArray(r.register_after)) {
    throw contractError('字段 register_after 不是数组', r);
  }
  return {
    ...base,
    diffRecords: r.diff_records.map(normalizeDiffRecord),
    registerBefore: r.register_before.map(normalizeRegisterSnapshotItem),
    registerAfter: r.register_after.map(normalizeRegisterSnapshotItem),
    errorSummary: requireString(r.error_summary, 'error_summary', r),
    curationWindowStart: requireNullableString(r.curation_window_start, 'curation_window_start', r),
    windowEnd: requireString(r.window_end, 'window_end', r),
  };
}

export function normalizeArchivedRegisterItem(raw: unknown): ArchivedRegisterItem {
  const r = requireObject(raw, 'archived_register');
  return {
    id: requireNumber(r.id, 'id', r),
    content: requireString(r.content, 'content', r),
    lastModifiedAt: requireString(r.last_modified_at, 'last_modified_at', r),
  };
}

export function normalizeArchivedRegistersResponse(raw: unknown): ArchivedRegistersResponse {
  const r = requireObject(raw, 'archived_registers');
  if (!Array.isArray(r.registers)) {
    throw contractError('字段 registers 不是数组', r);
  }
  return {
    registers: r.registers.map(normalizeArchivedRegisterItem),
  };
}

/** GET /api/agents/maintenance/events/?preset_id=<int>&limit=<int>&offset=<int> */
export async function fetchMaintenanceEvents(
  presetId: number,
  options: { limit?: number; offset?: number } = {},
): Promise<MaintenanceEventsResponse> {
  const params: Record<string, number> = { preset_id: presetId };
  if (options.limit !== undefined) params.limit = options.limit;
  if (options.offset !== undefined) params.offset = options.offset;
  try {
    const raw = await apiFetch('/api/agents/maintenance/events/', { params });
    return normalizeMaintenanceEventsResponse(raw);
  } catch (err) {
    throw toMaintenanceApiError(err);
  }
}

/** GET /api/agents/maintenance/events/<run_id>/ */
export async function fetchMaintenanceEventDetail(runId: string): Promise<MaintenanceEventDetail> {
  try {
    const raw = await apiFetch(`/api/agents/maintenance/events/${encodeURIComponent(runId)}/`);
    return normalizeMaintenanceEventDetail(raw);
  } catch (err) {
    throw toMaintenanceApiError(err);
  }
}

/** GET /api/agents/registers/archived/?preset_id=<int> */
export async function fetchArchivedRegisters(presetId: number): Promise<ArchivedRegistersResponse> {
  try {
    const raw = await apiFetch('/api/agents/registers/archived/', {
      params: { preset_id: presetId },
    });
    return normalizeArchivedRegistersResponse(raw);
  } catch (err) {
    throw toMaintenanceApiError(err);
  }
}

/** POST /api/agents/registers/<pk>/restore/ (no request body). */
export async function restoreArchivedRegister(registerId: number): Promise<ArchivedRegisterItem> {
  try {
    const raw = await apiFetch(`/api/agents/registers/${registerId}/restore/`, {
      method: 'POST',
    });
    return normalizeArchivedRegisterItem(raw);
  } catch (err) {
    throw toMaintenanceApiError(err);
  }
}

export function maintenanceStatusBadgeClass(status: string): string {
  switch (status.toLowerCase()) {
    case 'succeeded':
      return 'app-chip app-chip--success';
    case 'failed':
      return 'app-chip app-chip--danger';
    case 'running':
      return 'app-chip app-chip--accent';
    default:
      return 'app-chip app-chip--subtle';
  }
}

export function maintenanceNoteStatusLabel(noteStatus: string): string {
  switch (noteStatus) {
    case 'written':
      return '手记已成';
    case 'pending':
      return '待成文';
    case 'missing':
      return '未成手记';
    default:
      return noteStatus;
  }
}

export function maintenanceNoteStatusClass(noteStatus: string): string {
  switch (noteStatus) {
    case 'written':
      return 'app-chip app-chip--accent';
    case 'missing':
      return 'app-chip app-chip--danger';
    default:
      return 'app-chip app-chip--subtle';
  }
}

export function formatMaintenanceMode(mode: string): string {
  switch (mode) {
    case 'ordinary':
      return '常规自检';
    case 'deep':
      return '深度自检';
    default:
      return mode;
  }
}

export function formatOperationCountChips(counts: MaintenanceOperationCounts): string[] {
  const chips: string[] = [];
  for (const [table, actions] of Object.entries(counts)) {
    const parts = Object.entries(actions)
      .filter(([, n]) => n > 0)
      .map(([action, n]) => `${action}×${n}`);
    if (parts.length > 0) {
      chips.push(`${table} ${parts.join(' / ')}`);
    }
  }
  return chips;
}
