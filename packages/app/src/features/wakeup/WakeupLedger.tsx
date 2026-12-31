import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDateTime } from '../chat/time';
import { EmptyState, ErrorState, LoadingState } from '../../shared/AsyncState';
import { toWakeupApiError } from './api';
import { useWakeupEventsQuery } from './queries';
import type { WakeupEventListItem } from './types';

interface WakeupLedgerProps {
  presetId: number;
  selectedSessionUuid: string | null;
  onSelectSession: (uuid: string) => void;
}

const PAGE_SIZE = 20;

function formatLaunchSource(source: string): string {
  switch (source) {
    case 'user':
      return '用户指定';
    case 'auto':
      return '自动唤醒';
    case 'agent':
      return 'Taxon 发起';
    case 'notification':
      return '通知唤醒';
    default:
      return source;
  }
}

function statusBadgeClass(status: string): string {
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

export function WakeupLedger({
  presetId,
  selectedSessionUuid,
  onSelectSession,
}: WakeupLedgerProps) {
  const [offset, setOffset] = useState(0);

  // Reset pagination if preset changes
  useEffect(() => {
    setOffset(0);
  }, [presetId]);

  const eventsQuery = useWakeupEventsQuery(presetId, PAGE_SIZE, offset);

  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;
  const totalCount = eventsQuery.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const hasMore = eventsQuery.data?.hasMore ?? false;
  const canPrev = offset > 0;
  const canNext = hasMore || offset + PAGE_SIZE < totalCount;

  return (
    <section className="wakeup-section" aria-labelledby="wakeup-ledger-title">
      <div className="wakeup-section-heading">
        <h2 id="wakeup-ledger-title" className="app-h2">
          唤醒账本
        </h2>
        {totalCount > 0 ? (
          <span className="app-muted wakeup-ledger-count">
            共 {totalCount} 条记录
          </span>
        ) : null}
      </div>

      {eventsQuery.isPending ? (
        <LoadingState label="正在加载唤醒记录…" />
      ) : eventsQuery.isError ? (
        <ErrorState
          title="唤醒账本加载失败"
          detail={toWakeupApiError(eventsQuery.error).message}
          onRetry={() => void eventsQuery.refetch()}
        />
      ) : eventsQuery.data.events.length === 0 ? (
        <EmptyState
          title="暂无唤醒记录"
          hint="唤醒任务触发执行后，执行记录会完整呈现在这里。"
        />
      ) : (
        <div className="wakeup-ledger-container">
          <ul className="wakeup-ledger-list" aria-label="唤醒事件记录列表">
            {eventsQuery.data.events.map((event: WakeupEventListItem) => {
              const isSelected = event.sessionUuid === selectedSessionUuid;
              return (
                <li key={event.sessionUuid} className="wakeup-ledger-item">
                  <button
                    type="button"
                    className={`wakeup-ledger-row ${
                      isSelected ? 'wakeup-ledger-row--selected' : ''
                    }`}
                    onClick={() => onSelectSession(event.sessionUuid)}
                    aria-pressed={isSelected}
                  >
                    <div className="wakeup-ledger-row-header">
                      <span className={statusBadgeClass(event.status)}>
                        {event.status}
                      </span>
                      {event.noteStatus === 'missing' ? (
                        <span className="app-chip app-chip--danger">手记未成</span>
                      ) : null}
                      <span className="app-chip app-chip--subtle">
                        {formatLaunchSource(event.launchSource)}
                      </span>
                      {event.domain ? (
                        <span className="app-chip app-chip--subtle">
                          {event.domain}
                        </span>
                      ) : null}
                      <span className="wakeup-ledger-time">
                        {formatDateTime(event.completedAt || event.startedAt)}
                      </span>
                    </div>
                    <p className="wakeup-ledger-summary">
                      {event.noteStatus === 'missing'
                        ? '（这次没有留下手记，做过的事见详情）'
                        : event.content || '（无摘要）'}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Pagination controls */}
          <div className="wakeup-pagination" aria-label="唤醒账本分页">
            <button
              type="button"
              className="app-btn app-btn-ghost wakeup-pagination-btn"
              disabled={!canPrev}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              aria-label="上一页"
            >
              <ChevronLeft size={16} aria-hidden="true" />
              上一页
            </button>
            <span className="wakeup-pagination-info">
              第 {currentPage} 页 / 共 {totalPages} 页
            </span>
            <button
              type="button"
              className="app-btn app-btn-ghost wakeup-pagination-btn"
              disabled={!canNext}
              onClick={() => setOffset(offset + PAGE_SIZE)}
              aria-label="下一页"
            >
              下一页
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
