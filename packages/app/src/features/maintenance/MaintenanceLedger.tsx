import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDateTime } from '../chat/time';
import { EmptyState, ErrorState, LoadingState } from '../../shared/AsyncState';
import {
  formatMaintenanceMode,
  formatOperationCountChips,
  maintenanceNoteStatusClass,
  maintenanceNoteStatusLabel,
  maintenanceStatusBadgeClass,
  toMaintenanceApiError,
} from './api';
import { useMaintenanceEventsQuery } from './queries';
import type { MaintenanceEventListItem } from './types';

interface MaintenanceLedgerProps {
  presetId: number;
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
}

const PAGE_SIZE = 20;

export function MaintenanceLedger({
  presetId,
  selectedRunId,
  onSelectRun,
}: MaintenanceLedgerProps) {
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    setOffset(0);
  }, [presetId]);

  const eventsQuery = useMaintenanceEventsQuery(presetId, PAGE_SIZE, offset);

  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;
  const totalCount = eventsQuery.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const hasMore = eventsQuery.data?.hasMore ?? false;
  const canPrev = offset > 0;
  const canNext = hasMore || offset + PAGE_SIZE < totalCount;

  return (
    <section className="maintenance-section" aria-labelledby="maintenance-ledger-title">
      <div className="maintenance-section-heading">
        <h2 id="maintenance-ledger-title" className="app-h2">
          自检记录
        </h2>
        {totalCount > 0 ? (
          <span className="app-muted maintenance-ledger-count">共 {totalCount} 条记录</span>
        ) : null}
      </div>

      {eventsQuery.isPending ? (
        <LoadingState label="正在加载自检记录…" />
      ) : eventsQuery.isError ? (
        <ErrorState
          title="自检记录加载失败"
          detail={toMaintenanceApiError(eventsQuery.error).message}
          onRetry={() => void eventsQuery.refetch()}
        />
      ) : eventsQuery.data.events.length === 0 ? (
        <EmptyState
          title="暂无自检记录"
          hint="常规或深度自检完成后，Molt Note 与变更账本会呈现在这里。"
        />
      ) : (
        <div className="maintenance-ledger-container">
          <ul className="maintenance-ledger-list" aria-label="自检事件记录列表">
            {eventsQuery.data.events.map((event: MaintenanceEventListItem) => {
              const isSelected = event.runId === selectedRunId;
              const opChips = formatOperationCountChips(event.operationCounts);
              return (
                <li key={event.runId} className="maintenance-ledger-item">
                  <button
                    type="button"
                    className={`maintenance-ledger-row${
                      isSelected ? ' maintenance-ledger-row--selected' : ''
                    }`}
                    onClick={() => onSelectRun(event.runId)}
                    aria-pressed={isSelected}
                  >
                    <div className="maintenance-ledger-row-header">
                      <span className={maintenanceStatusBadgeClass(event.status)}>
                        {event.status}
                      </span>
                      <span className={maintenanceNoteStatusClass(event.noteStatus)}>
                        {maintenanceNoteStatusLabel(event.noteStatus)}
                      </span>
                      <span className="app-chip app-chip--subtle">
                        {formatMaintenanceMode(event.mode)}
                      </span>
                      <span className="maintenance-run-id">{event.runId}</span>
                      <span className="maintenance-ledger-time">
                        {formatDateTime(event.completedAt || event.startedAt)}
                      </span>
                    </div>

                    <p className="maintenance-ledger-note">
                      {event.moltNote.trim()
                        ? event.moltNote
                        : event.noteStatus === 'pending'
                          ? '（自检进行中，手记尚未成文）'
                          : '（本趟未生成手记）'}
                    </p>

                    {opChips.length > 0 ? (
                      <div className="maintenance-op-chips" aria-label="改动统计">
                        {opChips.map((chip) => (
                          <span key={chip} className="maintenance-op-chip">
                            {chip}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="maintenance-pagination" aria-label="自检记录分页">
            <button
              type="button"
              className="app-btn app-btn-ghost maintenance-pagination-btn"
              disabled={!canPrev}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              aria-label="上一页"
            >
              <ChevronLeft size={16} aria-hidden="true" />
              上一页
            </button>
            <span className="maintenance-pagination-info">
              第 {currentPage} 页 / 共 {totalPages} 页
            </span>
            <button
              type="button"
              className="app-btn app-btn-ghost maintenance-pagination-btn"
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
