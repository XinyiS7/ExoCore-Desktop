import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, X } from 'lucide-react';
import { isG045AgentType } from '../chat/queries';
import { toAppApiError } from '../chat/api';
import { ErrorState, LoadingState } from '../../shared/AsyncState';
import { useDocumentTitle } from '../../shared/useDocumentTitle';
import { MoreMenu } from '../../shell/PrimaryNavigation';
import { isValidPresetId, useAgentPresetQuery } from '../agents/queries';
import { isValidMaintenanceRunId } from './api';
import { MaintenanceLedger } from './MaintenanceLedger';
import { MaintenanceEventDetail } from './MaintenanceEventDetail';
import { ArchivedRegisterPanel } from './ArchivedRegisterPanel';

function InvalidAgentState() {
  useDocumentTitle('Taxon 不存在');
  return (
    <div className="app-page app-page--center">
      <div className="app-error-page" role="alert">
        <p className="app-error-title">无效的 Taxon 地址</p>
        <p className="app-error-hint">Taxon 编号必须是正整数。</p>
        <Link className="app-btn" to="/agents">
          Taxon Hub
        </Link>
      </div>
    </div>
  );
}

function AgentMissingState() {
  useDocumentTitle('Taxon 不存在');
  return (
    <div className="app-error-page" role="alert">
      <p className="app-error-title">Taxon 不存在或未公开</p>
      <p className="app-error-hint">返回 Taxon Hub 查看可见的 Taxon。</p>
      <Link className="app-btn" to="/agents">
        Taxon Hub
      </Link>
    </div>
  );
}

function AgentNotEligibleState({ presetId }: { presetId: number }) {
  useDocumentTitle('自检手记不可用');
  return (
    <div className="app-page app-page--center">
      <div className="app-error-page" role="alert">
        <p className="app-error-title">该 Taxon 不支持自检手记</p>
        <p className="app-error-hint">自检手记仅适用于 G045 Taxon。</p>
        <Link className="app-btn" to={`/agents/${presetId}`}>
          返回 Taxon Profile
        </Link>
      </div>
    </div>
  );
}

/**
 * `?run=` is present but is not a canonical 8-char lowercase hex run_id.
 * Explicit failure — no silent fallback and no default event selection.
 */
function InvalidRunPanel({ raw, onClose }: { raw: string; onClose: () => void }) {
  return (
    <aside className="maintenance-detail-panel" role="region" aria-label="无效的自检记录">
      <div className="maintenance-detail-header">
        <div className="maintenance-detail-title-group">
          <h3 className="maintenance-detail-title">自检记录编号无效</h3>
          <span className="maintenance-detail-runid" title={raw}>
            {raw || '（空）'}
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
        <div className="app-async" role="alert">
          <p className="app-async-title">run 参数无效</p>
          <p className="app-async-detail">
            run 必须是 8 位小写十六进制编号；本页不会默认选择其他自检记录。
          </p>
        </div>
      </div>
    </aside>
  );
}

export function AgentMaintenancePage() {
  const { presetId } = useParams();
  if (!isValidPresetId(presetId)) return <InvalidAgentState />;
  return <AgentMaintenanceDetail presetId={Number(presetId)} />;
}

function AgentMaintenanceDetail({ presetId }: { presetId: number }) {
  const presetQuery = useAgentPresetQuery(presetId);
  const preset = presetQuery.data;
  const isG045 = preset ? isG045AgentType(preset.agent_type) : false;

  const [searchParams, setSearchParams] = useSearchParams();
  const rawRunParam = searchParams.get('run');
  const runId = isValidMaintenanceRunId(rawRunParam) ? rawRunParam : null;
  const invalidRun = rawRunParam !== null && runId === null;

  const selectRun = (nextRunId: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('run', nextRunId);
      return next;
    });
  };
  const closeRun = () => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('run');
      return next;
    });
  };

  const pageTitle = preset?.name ? `${preset.name} · 自检手记` : '自检手记';
  useDocumentTitle(pageTitle);

  if (presetQuery.isPending) {
    return (
      <div className="app-page">
        <header className="app-topbar app-topbar--detail">
          <Link
            to={`/agents/${presetId}`}
            className="app-back-link"
            aria-label="返回 Taxon Profile"
            title="返回 Taxon Profile"
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </Link>
          <div className="app-topbar-title app-topbar-title--detail">
            <h1 className="app-h1">自检手记</h1>
          </div>
        </header>
        <div className="app-scroll">
          <LoadingState label="正在加载 Taxon 详情…" />
        </div>
      </div>
    );
  }

  if (presetQuery.isError) {
    const is404 = toAppApiError(presetQuery.error).status === 404;
    return (
      <div className="app-page">
        <header className="app-topbar app-topbar--detail">
          <Link
            to="/agents"
            className="app-back-link"
            aria-label="返回 Taxon Hub"
            title="返回 Taxon Hub"
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </Link>
        </header>
        <div className="app-scroll">
          {is404 ? (
            <AgentMissingState />
          ) : (
            <ErrorState
              title="Taxon 详情加载失败"
              detail={toAppApiError(presetQuery.error).message}
              onRetry={() => void presetQuery.refetch()}
            />
          )}
        </div>
      </div>
    );
  }

  if (!isG045) {
    return <AgentNotEligibleState presetId={presetId} />;
  }

  return (
    <div className="app-page">
      <header className="app-topbar app-topbar--detail">
        <Link
          to={`/agents/${presetId}`}
          className="app-back-link"
          aria-label="返回 Taxon Profile"
          title="返回 Taxon Profile"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </Link>
        <div className="app-topbar-title app-topbar-title--detail">
          <h1 className="app-h1">自检手记</h1>
          <span className="app-topbar-sub">
            <span className="app-chip agent-chip-clamp">
              {preset?.name || `Taxon #${presetId}`}
            </span>
            <span className="app-phase-chip app-phase-chip--g045">g045</span>
          </span>
        </div>
        <MoreMenu className="app-more--top" />
      </header>

      <div className="app-scroll">
        <div className="maintenance-page">
          <div className="maintenance-ledger-split">
            <div className="maintenance-ledger-main">
              <MaintenanceLedger
                presetId={presetId}
                selectedRunId={runId}
                onSelectRun={selectRun}
              />
            </div>
            {invalidRun ? (
              <InvalidRunPanel raw={rawRunParam ?? ''} onClose={closeRun} />
            ) : null}
            {runId ? (
              <MaintenanceEventDetail presetId={presetId} runId={runId} onClose={closeRun} />
            ) : null}
          </div>

          <ArchivedRegisterPanel presetId={presetId} />
        </div>
      </div>
    </div>
  );
}
