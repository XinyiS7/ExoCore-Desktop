import { useMemo, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { computePromptDiffLines } from '../../lib/lineDiff';
import { formatDateTime } from '../chat/time';
import { ErrorState, LoadingState } from '../../shared/AsyncState';
import {
  formatMaintenanceMode,
  formatOperationCountChips,
  maintenanceNoteStatusClass,
  maintenanceNoteStatusLabel,
  maintenanceStatusBadgeClass,
  toMaintenanceApiError,
} from './api';
import {
  useMaintenanceEventDetailQuery,
  useRestoreArchivedRegisterMutation,
} from './queries';
import type { MaintenanceDiffRecord } from './types';

interface MaintenanceEventDetailProps {
  presetId: number;
  runId: string;
  onClose: () => void;
}

const PHASE_ORDER = ['phase1', 'branch1', 'branch2', 'archive', 'molt'] as const;

const PHASE_LABELS: Record<string, string> = {
  phase1: 'Phase 1 · 策展梳理',
  branch1: 'Branch 1 · Register 整理',
  branch2: 'Branch 2 · 近期画像更新',
  archive: 'Archive · 超额归档',
  molt: 'Molt · 蜕皮手记',
};

const ACTION_LABELS: Record<string, string> = {
  add: '新增',
  edit: '修改',
  delete: '删除',
  archive: '归档',
};

function groupDiffRecordsByPhase(
  records: readonly MaintenanceDiffRecord[],
): { phase: string; label: string; items: MaintenanceDiffRecord[] }[] {
  const buckets = new Map<string, MaintenanceDiffRecord[]>();
  const sorted = [...records].sort((a, b) => a.seq - b.seq);
  for (const record of sorted) {
    const list = buckets.get(record.phase) ?? [];
    list.push(record);
    buckets.set(record.phase, list);
  }

  const orderedPhases: string[] = [];
  for (const known of PHASE_ORDER) {
    if (buckets.has(known)) orderedPhases.push(known);
  }
  for (const phase of buckets.keys()) {
    if (!orderedPhases.includes(phase)) orderedPhases.push(phase);
  }

  return orderedPhases.map((phase) => ({
    phase,
    label: PHASE_LABELS[phase] ?? phase,
    items: buckets.get(phase) ?? [],
  }));
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) return '（无）';
  if (typeof value === 'string') return value || '（空）';
  if (Array.isArray(value)) return value.length === 0 ? '[]' : value.join(', ');
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

function extractTextDiffPair(record: MaintenanceDiffRecord): {
  fieldName: string;
  beforeText: string;
  afterText: string;
} | null {
  if (record.table === 'recent_alicia') {
    const beforeText = typeof record.before?.text === 'string' ? record.before.text : '';
    const afterText = typeof record.after?.text === 'string' ? record.after.text : '';
    if (record.before !== null || record.after !== null) {
      return { fieldName: 'text', beforeText, afterText };
    }
    return null;
  }

  const hasBeforeContent = typeof record.before?.content === 'string';
  const hasAfterContent = typeof record.after?.content === 'string';
  if (hasBeforeContent || hasAfterContent) {
    return {
      fieldName: 'content',
      beforeText: hasBeforeContent ? (record.before!.content as string) : '',
      afterText: hasAfterContent ? (record.after!.content as string) : '',
    };
  }
  return null;
}

function extractOtherFields(
  record: MaintenanceDiffRecord,
  excludedField: string | null,
): { key: string; beforeVal: string; afterVal: string }[] {
  const keys = new Set<string>();
  if (record.before) {
    for (const k of Object.keys(record.before)) {
      if (k !== excludedField) keys.add(k);
    }
  }
  if (record.after) {
    for (const k of Object.keys(record.after)) {
      if (k !== excludedField) keys.add(k);
    }
  }

  const rows: { key: string; beforeVal: string; afterVal: string }[] = [];
  for (const key of keys) {
    rows.push({
      key,
      beforeVal: formatFieldValue(record.before?.[key]),
      afterVal: formatFieldValue(record.after?.[key]),
    });
  }
  return rows;
}

function formatRestoreError(cause: unknown): string {
  const err = toMaintenanceApiError(cause);
  if (err.status === 404 || err.code === 'register_not_found') {
    return '该归档锚点不存在（404）。';
  }
  if (err.status === 409 || err.code === 'not_archived') {
    return '该锚点当前不处于归档状态，无需重复恢复（409）。';
  }
  return err.message || '恢复失败，请稍后重试。';
}

export function MaintenanceEventDetail({
  presetId,
  runId,
  onClose,
}: MaintenanceEventDetailProps) {
  const detailQuery = useMaintenanceEventDetailQuery(presetId, runId);
  const restoreMutation = useRestoreArchivedRegisterMutation(presetId);
  const [restoreFeedback, setRestoreFeedback] = useState<
    Record<number, { kind: 'ok' | 'error'; text: string }>
  >({});

  const detailError = detailQuery.isError ? toMaintenanceApiError(detailQuery.error) : null;
  const detail = detailQuery.data;

  const phaseGroups = useMemo(
    () => (detail ? groupDiffRecordsByPhase(detail.diffRecords) : []),
    [detail],
  );
  const opChips = useMemo(
    () => (detail ? formatOperationCountChips(detail.operationCounts) : []),
    [detail],
  );

  const handleRestoreFromCard = async (registerId: number) => {
    setRestoreFeedback((prev) => {
      const next = { ...prev };
      delete next[registerId];
      return next;
    });
    try {
      await restoreMutation.mutateAsync(registerId);
      setRestoreFeedback((prev) => ({
        ...prev,
        [registerId]: { kind: 'ok', text: `已恢复 Register #${registerId} 至长期锚点。` },
      }));
    } catch (cause) {
      setRestoreFeedback((prev) => ({
        ...prev,
        [registerId]: { kind: 'error', text: formatRestoreError(cause) },
      }));
    }
  };

  return (
    <aside className="maintenance-detail-panel" role="region" aria-label="自检记录详情">
      <div className="maintenance-detail-header">
        <div className="maintenance-detail-title-group">
          <h3 className="maintenance-detail-title">自检记录详情</h3>
          <span className="maintenance-detail-runid" title={runId}>
            run #{runId}
          </span>
        </div>
        <button
          type="button"
          className="app-btn app-btn-ghost maintenance-detail-close"
          onClick={onClose}
          aria-label="关闭详情"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="maintenance-detail-scroll">
        {detailQuery.isPending ? (
          <LoadingState label="正在加载自检记录详情…" />
        ) : detailError ? (
          <ErrorState
            title={detailError.status === 404 ? '自检记录不存在' : '自检记录详情加载失败'}
            detail={
              detailError.status === 404
                ? '该 run_id 在自检账本中没有对应记录。'
                : detailError.message
            }
            onRetry={() => void detailQuery.refetch()}
          />
        ) : detail && detail.presetId === presetId ? (
          <div className="maintenance-detail-content">
            {/* Meta badges + facts */}
            <div className="maintenance-detail-meta">
              <div className="maintenance-meta-row">
                <span className={maintenanceStatusBadgeClass(detail.status)}>{detail.status}</span>
                <span className={maintenanceNoteStatusClass(detail.noteStatus)}>
                  {maintenanceNoteStatusLabel(detail.noteStatus)}
                </span>
                <span className="app-chip app-chip--subtle">
                  {formatMaintenanceMode(detail.mode)}
                </span>
              </div>

              {detail.errorSummary ? (
                <div className="app-banner app-banner--error" role="alert">
                  失败原因：{detail.errorSummary}
                </div>
              ) : null}

              <dl className="agent-facts maintenance-detail-facts">
                <div className="agent-fact">
                  <dt className="agent-fact-label">开始时间</dt>
                  <dd className="agent-fact-value">
                    {formatDateTime(detail.startedAt) || '未记录'}
                  </dd>
                </div>
                <div className="agent-fact">
                  <dt className="agent-fact-label">完成时间</dt>
                  <dd className="agent-fact-value">
                    {formatDateTime(detail.completedAt) || '运行中 / 未完成'}
                  </dd>
                </div>
                <div className="agent-fact">
                  <dt className="agent-fact-label">整理窗口</dt>
                  <dd className="agent-fact-value">
                    {detail.curationWindowStart
                      ? `${formatDateTime(detail.curationWindowStart)} → ${formatDateTime(detail.windowEnd)}`
                      : `起始不限 → ${formatDateTime(detail.windowEnd)}`}
                  </dd>
                </div>
                <div className="agent-fact">
                  <dt className="agent-fact-label">Register 长期锚点</dt>
                  <dd className="agent-fact-value">
                    前 {detail.registerBefore.length} 条 → 后 {detail.registerAfter.length} 条
                    {detail.status !== 'succeeded' && detail.registerAfter.length === 0
                      ? '（未成功收口）'
                      : ''}
                  </dd>
                </div>
              </dl>

              {opChips.length > 0 ? (
                <div className="maintenance-op-chips" aria-label="操作计数统计">
                  {opChips.map((chip) => (
                    <span key={chip} className="maintenance-op-chip">
                      {chip}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Molt Note */}
            <section className="maintenance-detail-section" aria-labelledby="maintenance-molt-title">
              <h4 id="maintenance-molt-title" className="maintenance-detail-section-title">
                Molt Note（自检手记）
              </h4>
              <div className="maintenance-molt-body">
                {detail.moltNote.trim()
                  ? detail.moltNote
                  : detail.noteStatus === 'pending'
                    ? '自检尚在进行中，手记尚未生成。'
                    : '本趟自检未生成 Molt Note。'}
              </div>
            </section>

            {/* Phase-grouped diff cards */}
            <section className="maintenance-detail-section" aria-labelledby="maintenance-diff-title">
              <h4 id="maintenance-diff-title" className="maintenance-detail-section-title">
                变更账本（共 {detail.diffRecords.length} 条）
              </h4>
              {phaseGroups.length === 0 ? (
                <p className="app-muted maintenance-empty-inline">本趟自检未产生落库变更。</p>
              ) : (
                <div className="maintenance-phase-list">
                  {phaseGroups.map((group) => (
                    <div
                      key={group.phase}
                      className="maintenance-phase-group"
                      data-phase={group.phase}
                    >
                      <h5 className="maintenance-phase-heading">
                        <span>{group.label}</span>
                        <span className="app-muted">{group.items.length} 条</span>
                      </h5>
                      <div className="maintenance-diff-cards">
                        {group.items.map((record) => (
                          <DiffRecordCard
                            key={`${record.phase}-${record.seq}`}
                            record={record}
                            restoring={
                              restoreMutation.isPending && restoreMutation.variables === record.id
                            }
                            feedback={record.id !== null ? restoreFeedback[record.id] : undefined}
                            onRestore={handleRestoreFromCard}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : (
          <ErrorState
            title="记录不属于当前 Taxon"
            detail="该自检记录属于其他 Taxon，无法在此处展示。"
            onRetry={() => void detailQuery.refetch()}
          />
        )}
      </div>
    </aside>
  );
}

function DiffRecordCard({
  record,
  restoring,
  feedback,
  onRestore,
}: {
  record: MaintenanceDiffRecord;
  restoring: boolean;
  feedback?: { kind: 'ok' | 'error'; text: string };
  onRestore: (registerId: number) => Promise<void>;
}) {
  const textPair = extractTextDiffPair(record);
  const diffLines = useMemo(
    () => (textPair ? computePromptDiffLines(textPair.beforeText, textPair.afterText) : []),
    [textPair],
  );
  const otherFields = useMemo(
    () => extractOtherFields(record, textPair?.fieldName ?? null),
    [record, textPair?.fieldName],
  );

  const canRestoreArchive =
    record.action === 'archive' && record.table === 'Register' && record.id !== null;
  const targetLabel =
    record.id !== null
      ? `#${record.id}`
      : record.target
        ? record.target
        : `seq ${record.seq}`;

  return (
    <article
      className="maintenance-diff-card"
      data-table={record.table}
      data-action={record.action}
    >
      <div className="maintenance-diff-card-head">
        <span className="app-chip app-chip--subtle">{record.table}</span>
        <span className={`maintenance-action-badge maintenance-action-badge--${record.action}`}>
          {ACTION_LABELS[record.action] ?? record.action}
        </span>
        <span className="maintenance-diff-target">{targetLabel}</span>
        <span className="maintenance-diff-time">{formatDateTime(record.at)}</span>
        {canRestoreArchive && record.id !== null ? (
          <button
            type="button"
            className="app-btn app-btn-ghost maintenance-inline-restore-btn"
            disabled={restoring}
            onClick={() => void onRestore(record.id!)}
          >
            <RotateCcw size={13} aria-hidden="true" />
            {restoring ? '恢复中…' : '恢复'}
          </button>
        ) : null}
      </div>

      {feedback ? (
        <div
          className={`app-banner ${
            feedback.kind === 'error' ? 'app-banner--error' : 'app-banner--success'
          }`}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          {feedback.text}
        </div>
      ) : null}

      {textPair ? (
        <div
          className="maintenance-line-diff"
          aria-label={`${record.table} ${targetLabel} 文本变更对比`}
        >
          {diffLines.length === 0 ? (
            <div className="maintenance-diff-line maintenance-diff-line--same">
              <span className="maintenance-diff-mark" aria-hidden="true">
                {' '}
              </span>
              <span className="maintenance-diff-text">（空）</span>
            </div>
          ) : (
            diffLines.map((line, idx) => (
              <div
                key={idx}
                className={`maintenance-diff-line maintenance-diff-line--${line.kind}`}
              >
                <span className="maintenance-diff-mark" aria-hidden="true">
                  {line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}
                </span>
                <span className="maintenance-diff-text">{line.text || ' '}</span>
              </div>
            ))
          )}
        </div>
      ) : null}

      {otherFields.length > 0 ? (
        <div className="maintenance-fields-grid" aria-label="其他字段前后对比">
          <div className="maintenance-fields-header">
            <span>字段</span>
            <span>修改前</span>
            <span>修改后</span>
          </div>
          {otherFields.map((row) => (
            <div key={row.key} className="maintenance-field-row">
              <span className="maintenance-field-key">{row.key}</span>
              <span className="maintenance-field-val maintenance-field-val--before">
                {row.beforeVal}
              </span>
              <span className="maintenance-field-val maintenance-field-val--after">
                {row.afterVal}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}
