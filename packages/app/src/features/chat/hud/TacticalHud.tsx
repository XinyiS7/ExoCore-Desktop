/**
 * P1D Tactical HUD / Session Setting overlay (Plan Task 3, D2 + REQ 2026-12-13).
 *
 * Four-zone responsive skeleton:
 * 1. Execution target card: endpoint (left) · model (center-wide) · thinking (right)
 * 2. Runtime switches card: SSE/Async · Full/Lite · Cache On/Off + [remaining | -]
 * 3. Memory card: generous extensible slot (private memory injection for G045 + future banks)
 * 4. Toys card: generous extensible slot (Aura breathing light + future ambient modules)
 *
 * Opening never resizes the message scroll area or composer; focus entry,
 * containment, Escape/backdrop close, and runtime-uncertainty locks remain intact.
 */
import { useMemo, useState } from 'react';
import { Minus, RefreshCw } from 'lucide-react';
import {
  changeTargetModel,
  getCompatibleEndpoints,
  getMainRoles,
} from 'exo-shared/models';
import type { ChatTransport, ConversationTelemetryProjection } from '../runtime/types';
import { toAppApiError } from '../api';
import { useModelCatalogQuery } from '../audio/audioTarget';
import type { CacheControlApi } from '../control/useCacheControl';
import { THINKING_LEVELS, type ThinkingLevel } from '../control/types';
import { useDialogA11y } from '../dialogA11y';
import { AuraPicker } from '../aura/AuraPicker';
import type { UseAuraResult } from '../aura/useAura';
import {
  COMPOSER_PLACEHOLDER_MAX_LEN,
  DEFAULT_COMPOSER_PLACEHOLDER,
  useComposerPlaceholder,
} from '../composerPlaceholder';
import { useThemePack } from '../../../themes/useThemePack';

const THINKING_LABELS: Record<ThinkingLevel, string> = {
  off: '关',
  auto: '自动',
  low: '低',
  medium: '中',
  high: '高',
  max: '最大',
};

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface SessionTargetSummary {
  model: string;
  endpoint: number | null;
}

export interface TacticalHudProps {
  open: boolean;
  onClose: () => void;
  /** Runtime uncertainty (busy/reconcile/uncertain) from the operation owner. */
  runtimeUncertain: boolean;
  /** Effective current target (controls hook); null before resolve. */
  target: SessionTargetSummary | null;
  /** Target change callback. Absent → selectors stay disabled. */
  onTargetChange?: (target: SessionTargetSummary) => void;
  /** Global transport preference (runtime owner). Absent → segmented control disabled. */
  transport: ChatTransport;
  onTransportChange?: (transport: ChatTransport) => void;
  /** Backend thinking truth and mutation state from the single controls hook. */
  thinkingLevel: string | null;
  thinkingSaveState?: {
    kind: 'idle' | 'saving' | 'rejected' | 'uncertain';
    message?: string;
  };
  onThinkingChange?: (level: ThinkingLevel) => void;
  onThinkingRetry?: () => void;
  cacheControl?: CacheControlApi;
  cacheEnabled?: boolean;
  onCacheEnabledChange?: (enabled: boolean) => void;
  sessionType?: 'full' | 'lite';
  onSessionTypeChange?: (mode: 'full' | 'lite') => void;
  memoryInjectionEnabled?: boolean;
  onMemoryInjectionChange?: (enabled: boolean) => void;
  /** g045-only memory control visibility. */
  isG045: boolean;
  theme?: 'dark' | 'light';
  /** Controlled page-owned Aura state; absent only in isolated loading harnesses. */
  aura?: UseAuraResult;
  /** Runtime-owned page-visit telemetry; never reconstructed from history. */
  telemetry?: ConversationTelemetryProjection;
  /** Non-blocking storage/pref warnings surface (page-local notice owner). */
  onStorageWarning?: (message: string) => void;
}

export function TacticalHud({
  open,
  onClose,
  runtimeUncertain,
  target,
  onTargetChange,
  transport,
  onTransportChange,
  thinkingLevel,
  thinkingSaveState = { kind: 'idle' },
  onThinkingChange,
  onThinkingRetry,
  cacheControl,
  cacheEnabled = true,
  onCacheEnabledChange,
  sessionType = 'lite',
  onSessionTypeChange,
  memoryInjectionEnabled = true,
  onMemoryInjectionChange,
  isG045,
  theme = 'dark',
  aura,
  telemetry,
  onStorageWarning,
}: TacticalHudProps) {
  const hudRef = useDialogA11y(open, onClose);
  const activePack = useThemePack();
  const sheetPresentation = activePack.decor?.sheetPresentation ?? 'top-drop';
  const catalogQuery = useModelCatalogQuery();
  const { customPlaceholder, setPlaceholder, commitPlaceholder, resetPlaceholder } =
    useComposerPlaceholder({ hydrate: open });
  const [localWarnings, setLocalWarnings] = useState<string[]>([]);

  const catalogForModels = catalogQuery.data ?? null;
  const mainModels = useMemo(() => {
    if (!catalogForModels) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const role of getMainRoles(catalogForModels)) {
      if (role.model && !seen.has(role.model)) {
        seen.add(role.model);
        out.push(role.model);
      }
    }
    return out;
  }, [catalogForModels]);

  const warn = (message: string) => {
    onStorageWarning?.(message);
    setLocalWarnings((prev) => (prev.includes(message) ? prev : [...prev.slice(-3), message]));
  };

  const dismissWarning = (message: string) =>
    setLocalWarnings((prev) => prev.filter((m) => m !== message));

  const renewError = useMemo(
    () => (cacheControl?.renewError ? toAppApiError(cacheControl.renewError) : null),
    [cacheControl?.renewError],
  );
  const releaseError = useMemo(
    () => (cacheControl?.releaseError ? toAppApiError(cacheControl.releaseError) : null),
    [cacheControl?.releaseError],
  );

  if (!open) return null;

  const catalog = catalogQuery.data ?? null;
  const modelOptions =
    target && !mainModels.includes(target.model) && target.model
      ? [target.model, ...mainModels]
      : mainModels;
  const compatibleEndpoints = target?.model
    ? getCompatibleEndpoints(catalog, target.model)
    : [];
  const targetNotWired = onTargetChange === undefined;
  const transportNotWired = onTransportChange === undefined;

  const currentThinking: ThinkingLevel =
    thinkingLevel && (THINKING_LEVELS as readonly string[]).includes(thinkingLevel)
      ? (thinkingLevel as ThinkingLevel)
      : 'auto';

  const handleModelChange = (model: string) => {
    if (!onTargetChange || !target) return;
    const resolved = changeTargetModel(catalog, target, model);
    onTargetChange({ model: resolved.model, endpoint: resolved.endpoint });
  };

  const handleEndpointChange = (endpointId: number) => {
    if (!onTargetChange || !target) return;
    onTargetChange({ model: target.model, endpoint: endpointId });
  };

  const catalogError = catalogQuery.error ? toAppApiError(catalogQuery.error) : null;

  const cachePresentation = cacheControl?.presentation;
  const cacheRemainingText = !cacheControl
    ? '未初始化'
    : cachePresentation?.state === 'loading'
      ? '读取中…'
      : cachePresentation?.state === 'active'
        ? formatCountdown(cachePresentation.cache.remainingSeconds ?? 0)
        : cachePresentation?.state === 'snapshot_only'
          ? '快照'
          : cachePresentation?.state === 'error'
            ? '异常'
            : '无缓存';
  const cacheReleaseEligible =
    cachePresentation?.state === 'active' || cachePresentation?.state === 'snapshot_only';
  const cacheRenewEligible = cachePresentation?.state === 'active';
  const cacheActionsDisabled = cacheControl ? cacheControl.mutationsLocked : true;

  return (
    <div className="v4-hud-backdrop" onClick={onClose} role="presentation">
      <section
        ref={hudRef}
        className="v4-hud"
        data-sheet-presentation={sheetPresentation}
        role="dialog"
        aria-modal="true"
        aria-label="战术控制面板"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="v4-hud-head">
          <h2 className="app-h2">Session Setting</h2>
          <button
            type="button"
            className="app-icon-btn"
            onClick={onClose}
            aria-label="关闭战术面板"
          >
            ✕
          </button>
        </header>

        <div className="v4-hud-body">
          {localWarnings.length > 0 ? (
            <div className="v4-hud-warnings">
              {localWarnings.map((message) => (
                <p key={message} className="v4-hud-warning" role="status">
                  {message}
                  <button
                    type="button"
                    onClick={() => dismissWarning(message)}
                    aria-label="关闭提示"
                  >
                    ✕
                  </button>
                </p>
              ))}
            </div>
          ) : null}

          {/* ── Zone 1: endpoint · model · thinking ── */}
          <section className="v4-hud-group v4-hud-group--exec" aria-label="模型与思考设置">
            {catalogQuery.isPending ? (
              <p className="app-muted">正在读取模型目录…</p>
            ) : catalogError ? (
              <div className="v4-hud-state" role="alert">
                <span className="app-error-hint">{catalogError.message}</span>
                <button
                  type="button"
                  className="app-btn app-btn-ghost app-btn-xs"
                  onClick={() => void catalogQuery.refetch()}
                >
                  重试
                </button>
              </div>
            ) : (
              <div className="v4-hud-exec-row">
                <label className="v4-hud-field v4-hud-field--endpoint">
                  <span>endpoint</span>
                  <select
                    className="app-input"
                    value={target?.endpoint ?? -1}
                    onChange={(e) => handleEndpointChange(Number(e.target.value))}
                    disabled={
                      runtimeUncertain ||
                      targetNotWired ||
                      !target?.model ||
                      compatibleEndpoints.length === 0
                    }
                    aria-label="选择端点"
                  >
                    {!target?.model ? (
                      <option value={-1}>先选模型</option>
                    ) : compatibleEndpoints.length === 0 ? (
                      <option value={-1}>无可用端点</option>
                    ) : (
                      compatibleEndpoints.map((ep) => (
                        <option key={ep.id} value={ep.id}>
                          {ep.name}（{ep.provider}）
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="v4-hud-field v4-hud-field--model">
                  <span>model</span>
                  <select
                    className="app-input"
                    value={target?.model ?? ''}
                    onChange={(e) => handleModelChange(e.target.value)}
                    disabled={runtimeUncertain || targetNotWired || modelOptions.length === 0}
                    aria-label="选择模型"
                  >
                    {modelOptions.length === 0 ? (
                      <option value="">目录中无可用模型</option>
                    ) : (
                      modelOptions.map((model) => (
                        <option key={model} value={model}>
                          {model}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="v4-hud-field v4-hud-field--thinking">
                  <span>thinking</span>
                  <select
                    className="app-input"
                    value={currentThinking}
                    onChange={(e) => onThinkingChange?.(e.target.value as ThinkingLevel)}
                    disabled={runtimeUncertain || thinkingSaveState.kind === 'saving'}
                    aria-label="选择思考级别"
                  >
                    {THINKING_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {THINKING_LABELS[level]}（{level}）
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {compatibleEndpoints.length > 0 && target?.endpoint === null ? (
              <p className="app-muted">该模型有多个兼容端点，请手动选择。</p>
            ) : null}
            {targetNotWired ? (
              <p className="app-muted">目标选择器待运行时初始化后可用。</p>
            ) : null}
            {thinkingSaveState.kind === 'saving' ? (
              <p className="app-muted">正在保存思考级别…</p>
            ) : thinkingSaveState.kind === 'rejected' || thinkingSaveState.kind === 'uncertain' ? (
              <div className="v4-hud-state" role="alert">
                <span className="app-error-hint">{thinkingSaveState.message}</span>
                <button
                  type="button"
                  className="app-btn app-btn-ghost app-btn-xs"
                  onClick={onThinkingRetry}
                  disabled={!onThinkingRetry}
                >
                  重试保存
                </button>
              </div>
            ) : null}
          </section>

          {/* ── Zone 2: SSE/Async · Full/Lite · Cache on/off [remaining | -] ── */}
          <section className="v4-hud-group v4-hud-group--runtime" aria-label="运行与缓存控制">
            <div className="v4-hud-runtime-row">
              <div className="v4-hud-ctrl">
                <span className="v4-hud-ctrl-label">SSE / Async</span>
                <div className="v4-seg" role="radiogroup" aria-label="选择传输模式">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={transport === 'sse'}
                    className={`v4-seg-btn${transport === 'sse' ? ' is-active' : ''}`}
                    disabled={runtimeUncertain || transportNotWired}
                    onClick={() => onTransportChange?.('sse')}
                  >
                    SSE
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={transport === 'async'}
                    className={`v4-seg-btn${transport === 'async' ? ' is-active' : ''}`}
                    disabled={runtimeUncertain || transportNotWired}
                    onClick={() => onTransportChange?.('async')}
                  >
                    Async
                  </button>
                </div>
              </div>

              <div className="v4-hud-ctrl">
                <span className="v4-hud-ctrl-label">Full / Lite</span>
                <div className="v4-seg" role="radiogroup" aria-label="选择历史装配模式">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={sessionType === 'full'}
                    className={`v4-seg-btn${sessionType === 'full' ? ' is-active' : ''}`}
                    disabled={runtimeUncertain}
                    onClick={() => onSessionTypeChange?.('full')}
                  >
                    Full
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={sessionType === 'lite'}
                    className={`v4-seg-btn${sessionType === 'lite' ? ' is-active' : ''}`}
                    disabled={runtimeUncertain}
                    onClick={() => onSessionTypeChange?.('lite')}
                  >
                    Lite
                  </button>
                </div>
              </div>

              <div className="v4-hud-ctrl v4-hud-ctrl--cache">
                <span className="v4-hud-ctrl-label">Cache</span>
                <div className="v4-hud-cache-inline">
                  <div className="v4-seg" role="radiogroup" aria-label="启用上下文缓存">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={cacheEnabled}
                      className={`v4-seg-btn${cacheEnabled ? ' is-active' : ''}`}
                      disabled={runtimeUncertain}
                      onClick={() => onCacheEnabledChange?.(true)}
                    >
                      On
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={!cacheEnabled}
                      className={`v4-seg-btn${!cacheEnabled ? ' is-active' : ''}`}
                      disabled={runtimeUncertain}
                      onClick={() => onCacheEnabledChange?.(false)}
                    >
                      Off
                    </button>
                  </div>

                  <div className="v4-hud-cache-pill" role="status" aria-label="上下文缓存状态">
                    <span
                      className={`v4-hud-cache-remaining${
                        cachePresentation?.state === 'active'
                          ? ' is-active'
                          : cachePresentation?.state === 'error'
                            ? ' is-error'
                            : ''
                      }`}
                      title={
                        cachePresentation?.state === 'active'
                          ? `远端缓存剩余 ${cacheRemainingText}${
                              cachePresentation.cache.renewals !== null
                                ? ` · 续期 ${cachePresentation.cache.renewals} 次`
                                : ''
                            }`
                          : cacheRemainingText
                      }
                    >
                      {cacheRemainingText}
                    </span>
                    <button
                      type="button"
                      className="v4-hud-cache-pill-release"
                      disabled={!cacheReleaseEligible || cacheActionsDisabled}
                      aria-label="释放上下文缓存"
                      title={
                        !cacheReleaseEligible
                          ? '当前无活跃缓存或快照可释放'
                          : cacheControl?.releasing
                            ? '正在释放上下文缓存'
                            : '释放上下文缓存'
                      }
                      onClick={() => cacheControl?.release()}
                    >
                      <Minus size={12} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {transportNotWired ? (
              <p className="app-muted">传输模式由运行时提供（待接线）。</p>
            ) : null}

            {cacheControl ? (
              <div className="v4-hud-cache-meta">
                <button
                  type="button"
                  className="app-btn app-btn-ghost app-btn-xs"
                  onClick={() => void cacheControl.refresh()}
                  disabled={cacheControl.refreshing}
                  title="重新读取缓存状态"
                >
                  <RefreshCw size={11} aria-hidden="true" />
                  <span>{cacheControl.refreshing ? '刷新中…' : '刷新'}</span>
                </button>
                {cacheRenewEligible ? (
                  <button
                    type="button"
                    className="app-btn app-btn-ghost app-btn-xs"
                    onClick={cacheControl.renew}
                    disabled={cacheActionsDisabled}
                    title="为当前远端缓存续期"
                  >
                    {cacheControl.renewing ? '续期中…' : '续期'}
                  </button>
                ) : null}
                {cacheControl.staleError ? (
                  <span className="v4-cache-stale" role="status">状态刷新失败，显示上次确认状态</span>
                ) : null}
                {cacheControl.renewSuccess ? (
                  <span className="v4-cache-ok" role="status">已续期</span>
                ) : null}
                {cacheControl.releaseSuccess ? (
                  <span className="v4-cache-ok" role="status">已释放；后端可能异步重建快照</span>
                ) : null}
                {renewError && cachePresentation?.state === 'active' ? (
                  <span className="v4-cache-error" role="alert">续期失败：{renewError.message}</span>
                ) : null}
                {releaseError ? (
                  <span className="v4-cache-error" role="alert">释放失败：{releaseError.message}</span>
                ) : null}
                {cachePresentation?.state === 'error' ? (
                  <span className="app-error-hint" role="alert">{cachePresentation.message}</span>
                ) : null}
              </div>
            ) : null}
          </section>

          {/* ── Zone 3: Memory (extensible bank mount area) ── */}
          <section className="v4-hud-group v4-hud-group--memory" aria-labelledby="v4-hud-memory-title">
            <h3 id="v4-hud-memory-title" className="v4-hud-title">
              Memory
            </h3>
            <div className="v4-hud-memory-slots">
              {isG045 ? (
                <label className="v4-switch v4-switch--row">
                  <input
                    type="checkbox"
                    checked={memoryInjectionEnabled}
                    onChange={() => onMemoryInjectionChange?.(!memoryInjectionEnabled)}
                    disabled={runtimeUncertain}
                    aria-label="启用私有记忆注入"
                  />
                  <span>
                    {memoryInjectionEnabled
                      ? '启用私有记忆注入（每轮随请求发送）'
                      : '关闭私有记忆注入（每轮随请求发送）'}
                  </span>
                </label>
              ) : (
                <p className="app-muted">当前 Agent 未挂载私有记忆库</p>
              )}
            </div>
          </section>

          {/* ── Zone 4: Toys (extensible ambient / interactive modules) ── */}
          <section className="v4-hud-group v4-hud-group--toys" aria-labelledby="v4-hud-toys-title">
            <h3 id="v4-hud-toys-title" className="v4-hud-title">
              Toys
            </h3>
            <div className="v4-hud-toy-row">
              <span className="v4-hud-toy-label">呼吸灯</span>
              <div className="v4-hud-toy-control">
                {aura ? (
                  <AuraPicker
                    selectedId={aura.selectedId}
                    palettes={aura.palettes}
                    onSelect={aura.select}
                    onSaveNew={aura.saveNew}
                    onUpdate={aura.update}
                    onDelete={aura.remove}
                    theme={theme}
                    onStorageWarning={warn}
                  />
                ) : (
                  <p className="app-muted">氛围状态正在初始化。</p>
                )}
              </div>
            </div>

            <div className="v4-hud-toy-row">
              <label className="v4-hud-toy-label" htmlFor="v4-hud-composer-placeholder">
                占位符
              </label>
              <div className="v4-hud-toy-control v4-hud-placeholder-row">
                <input
                  id="v4-hud-composer-placeholder"
                  type="text"
                  className="app-input v4-hud-placeholder-input"
                  value={customPlaceholder}
                  maxLength={COMPOSER_PLACEHOLDER_MAX_LEN}
                  placeholder={DEFAULT_COMPOSER_PLACEHOLDER}
                  onChange={(e) => setPlaceholder(e.target.value)}
                  onBlur={(e) => commitPlaceholder(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitPlaceholder(e.currentTarget.value);
                    }
                  }}
                />
                {customPlaceholder.trim() ? (
                  <button
                    type="button"
                    className="app-btn app-btn-ghost app-btn-xs"
                    onClick={resetPlaceholder}
                  >
                    重置
                  </button>
                ) : null}
              </div>
            </div>
          </section>

          {telemetry && telemetry.totals.acceptedRuns > 0 ? (
            <section className="v4-hud-telemetry-foot" aria-label="本页用量观测">
              <p className="app-muted">
                本次页面访问已收到 {telemetry.totals.acceptedRuns} 次运行用量上报；这不代表所有已接受请求。
              </p>
              <p className="app-muted">
                合计：输入 {telemetry.totals.inputChars} · 输出 {telemetry.totals.outputChars} · 工具 {telemetry.totals.toolCalls} · 缓存输入 {telemetry.totals.cachedInputChars}
              </p>
            </section>
          ) : null}
        </div>
      </section>
    </div>
  );
}
