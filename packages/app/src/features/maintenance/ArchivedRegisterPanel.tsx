import { useState } from 'react';
import { ArchiveRestore } from 'lucide-react';
import { formatDateTime } from '../chat/time';
import { EmptyState, ErrorState, LoadingState } from '../../shared/AsyncState';
import { toMaintenanceApiError } from './api';
import {
  useArchivedRegistersQuery,
  useRestoreArchivedRegisterMutation,
} from './queries';
import type { ArchivedRegisterItem } from './types';

interface ArchivedRegisterPanelProps {
  presetId: number;
}

function formatRestoreErrorMessage(cause: unknown): string {
  const err = toMaintenanceApiError(cause);
  if (err.status === 404 || err.code === 'register_not_found') {
    return '该归档锚点不存在或已被删除（404）。列表已刷新。';
  }
  if (err.status === 409 || err.code === 'not_archived') {
    return '该锚点已不处于归档状态，无法重复恢复（409）。列表已刷新。';
  }
  return err.message || '恢复归档锚点失败，请稍后重试。';
}

export function ArchivedRegisterPanel({ presetId }: ArchivedRegisterPanelProps) {
  const archivedQuery = useArchivedRegistersQuery(presetId);
  const restoreMutation = useRestoreArchivedRegisterMutation(presetId);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const handleRestore = async (item: ArchivedRegisterItem) => {
    setNotice(null);
    try {
      await restoreMutation.mutateAsync(item.id);
      setNotice({
        kind: 'success',
        text: `已将归档锚点 #${item.id} 恢复为长期 Register。`,
      });
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: formatRestoreErrorMessage(cause),
      });
    }
  };

  const registers = archivedQuery.data?.registers ?? [];

  return (
    <section className="maintenance-section" aria-labelledby="archived-register-title">
      <div className="maintenance-section-heading">
        <div>
          <h2 id="archived-register-title" className="app-h2">
            归档锚点（Archived Register）
          </h2>
          <p className="app-muted maintenance-section-sub">
            超出长期上限被系统自动归档的 Register，可随时恢复至活跃长期锚点。
          </p>
        </div>
        {registers.length > 0 ? (
          <span className="app-muted maintenance-ledger-count">共 {registers.length} 条</span>
        ) : null}
      </div>

      {notice ? (
        <div
          className={`app-banner ${
            notice.kind === 'error' ? 'app-banner--error' : 'app-banner--success'
          }`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
        >
          {notice.text}
        </div>
      ) : null}

      {archivedQuery.isPending ? (
        <LoadingState label="正在加载归档锚点…" />
      ) : archivedQuery.isError ? (
        <ErrorState
          title="归档锚点加载失败"
          detail={toMaintenanceApiError(archivedQuery.error).message}
          onRetry={() => void archivedQuery.refetch()}
        />
      ) : registers.length === 0 ? (
        <EmptyState
          title="暂无归档锚点"
          hint="系统自动归档超额长期 Register 后，会按最后修改时间顺序列在这里。"
        />
      ) : (
        <ul className="maintenance-archived-list" aria-label="归档锚点列表">
          {registers.map((item) => {
            const restoring =
              restoreMutation.isPending && restoreMutation.variables === item.id;
            return (
              <li key={item.id} className="maintenance-archived-card">
                <div className="maintenance-archived-body">
                  <div className="maintenance-archived-meta">
                    <span className="maintenance-run-id">#{item.id}</span>
                    <span className="maintenance-archived-time">
                      最后修改：{formatDateTime(item.lastModifiedAt) || item.lastModifiedAt}
                    </span>
                  </div>
                  <p className="maintenance-archived-content">{item.content}</p>
                </div>
                <button
                  type="button"
                  className="app-btn app-btn-ghost maintenance-restore-btn"
                  disabled={restoreMutation.isPending}
                  onClick={() => void handleRestore(item)}
                  aria-label={`恢复锚点 #${item.id}`}
                >
                  <ArchiveRestore size={14} aria-hidden="true" />
                  {restoring ? '恢复中…' : '恢复'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
