import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cpu,
  Edit2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ModelCatalogEndpoint,
  ModelCatalogModel,
  ModelCatalogProvider,
} from 'exo-shared/models';
import { useDocumentTitle } from '../../shared/useDocumentTitle';
import { useModelCatalogQuery } from '../../shared/modelCatalog';
import { useDialogA11y } from '../chat/dialogA11y';
import { getErrorMessage } from './api';
import {
  buildRoleConfigPutPayload,
  formatAutoShadowSummary,
  formatEndpointAlias,
  formatEndpointCell,
  formatLaneIssue,
  getEligibleDirectEndpoints,
  getEligibleForegroundEndpoints,
  getEligibleIdentityBackgroundEndpoints,
  getEligibleShadowEndpoints,
  getEligibleShadowModelsForEndpoint,
  getSelectableMainModels,
  normalizeBackgroundEndpoint,
} from './modelRunLanes';
import { useUpdateRoleConfigMutation } from './queries';
import type {
  MainRoleDraft,
  RoleConfigPayload,
  SupportRoleDraft,
  SupportRoleKey,
} from './types';

interface SupportRoleMeta {
  key: SupportRoleKey;
  title: string;
  description: string;
}

const SUPPORT_ROLE_DEFS: SupportRoleMeta[] = [
  {
    key: 'general_sub_agent',
    title: '通用子代理 (General Sub-Task)',
    description: '负责执行多步拆解、常规子任务与背景资料探索，同时承接自动影子事务。',
  },
  {
    key: 'vision_helper',
    title: '视觉解析 (Vision Helper)',
    description: '负责图像识别、截屏分析与多模态输入解析。',
  },
  {
    key: 'grounding',
    title: '联网搜索 (Grounding)',
    description: '负责外部事实查证与网络检索。',
  },
  {
    key: 'image_gen',
    title: '图像生成 (Image Gen)',
    description: '负责根据提示词生成图像与视觉产物。',
  },
];

function cloneRoleConfig(source: RoleConfigPayload): RoleConfigPayload {
  const cloneSupport = (role: SupportRoleDraft): SupportRoleDraft => ({
    model: role.model,
    default_endpoint: role.default_endpoint,
    background_endpoint: role.background_endpoint ?? null,
    issues: Array.isArray(role.issues) ? [...role.issues] : [],
  });

  return {
    main: (source.main ?? []).map((m, idx) => ({
      model: m.model,
      default_endpoint: m.default_endpoint,
      background_endpoint: m.background_endpoint ?? null,
      style_shadow: m.style_shadow ?? null,
      style_shadow_endpoint: m.style_shadow_endpoint ?? null,
      position: typeof m.position === 'number' ? m.position : idx,
      issues: Array.isArray(m.issues) ? [...m.issues] : [],
    })),
    support: {
      general_sub_agent: cloneSupport(source.support.general_sub_agent),
      vision_helper: cloneSupport(source.support.vision_helper),
      grounding: cloneSupport(source.support.grounding),
      image_gen: cloneSupport(source.support.image_gen),
    },
  };
}

/** #194: starting point of the add form; model and endpoint are left for the user to pick. */
const EMPTY_MAIN_ROLE: MainRoleDraft = {
  model: '',
  default_endpoint: 0,
  background_endpoint: null,
  style_shadow: null,
  style_shadow_endpoint: null,
  position: 0,
  issues: [],
};

interface MainRoleLaneDrawerProps {
  isOpen: boolean;
  /** Adding a role: nothing is picked automatically and no row exists until applied. */
  isNew: boolean;
  rowIndex: number;
  row: MainRoleDraft;
  allMain: MainRoleDraft[];
  gsa: SupportRoleDraft;
  models: ModelCatalogModel[];
  endpoints: ModelCatalogEndpoint[];
  providers: ModelCatalogProvider[];
  onClose: () => void;
  onApply: (updated: MainRoleDraft) => void;
}

function MainRoleLaneDrawer({
  isOpen,
  isNew,
  rowIndex,
  row,
  allMain,
  gsa,
  models,
  endpoints,
  providers,
  onClose,
  onApply,
}: MainRoleLaneDrawerProps) {
  const [localRow, setLocalRow] = useState<MainRoleDraft>(() => ({ ...row }));
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const dialogRef = useDialogA11y(isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setLocalRow({ ...row });
      setDrawerError(null);
    }
  }, [isOpen, row]);

  if (!isOpen) return null;

  const selectableModels = getSelectableMainModels(models, allMain, rowIndex);
  const isCurrentModelMissing =
    localRow.model !== '' && !models.some((m) => m.name === localRow.model);
  const eligibleMainEps = getEligibleForegroundEndpoints(localRow.model, models, endpoints);
  const isDefaultEpEligible = eligibleMainEps.some((ep) => ep.id === localRow.default_endpoint);

  const normalizedBgEp = normalizeBackgroundEndpoint(
    localRow.background_endpoint,
    localRow.default_endpoint,
  );
  const eligibleBgEps = getEligibleIdentityBackgroundEndpoints(localRow.model, models, endpoints);
  const bgEpCandidates = eligibleBgEps.filter((ep) => ep.id !== localRow.default_endpoint);
  const isBgEpValid =
    normalizedBgEp === null || eligibleBgEps.some((ep) => ep.id === normalizedBgEp);

  const eligibleShadowEps = getEligibleShadowEndpoints(models, endpoints);
  const hasExplicitShadow = Boolean(localRow.style_shadow);
  const isShadowEpEligible =
    localRow.style_shadow_endpoint != null &&
    eligibleShadowEps.some((ep) => ep.id === localRow.style_shadow_endpoint);

  // When explicit shadow endpoint is selected & valid, filter shadow model candidates by its compatible_endpoint_ids.
  // In auto mode (or before an endpoint is chosen), list FC-capable models with at least one eligible direct endpoint.
  const shadowModelFilterEpId =
    hasExplicitShadow && isShadowEpEligible ? (localRow.style_shadow_endpoint ?? null) : null;
  const eligibleShadowModels = getEligibleShadowModelsForEndpoint(
    shadowModelFilterEpId,
    models,
    endpoints,
  );
  const isCurrentShadowMissing =
    hasExplicitShadow && !eligibleShadowModels.some((m) => m.name === localRow.style_shadow);

  const autoShadowText = formatAutoShadowSummary(gsa, endpoints);
  const serverIssues = row.issues ?? [];

  const handleModelChange = (nextModel: string) => {
    const nextEligible = getEligibleForegroundEndpoints(nextModel, models, endpoints);
    const nextDefaultEp = nextEligible.some((ep) => ep.id === localRow.default_endpoint)
      ? localRow.default_endpoint
      : isNew
        ? 0
        : (nextEligible[0]?.id ?? 0);
    const currentBg = normalizeBackgroundEndpoint(localRow.background_endpoint, nextDefaultEp);
    const nextBgEp =
      currentBg !== null &&
      getEligibleIdentityBackgroundEndpoints(nextModel, models, endpoints).some(
        (ep) => ep.id === currentBg,
      )
        ? currentBg
        : null;

    setLocalRow((prev) => ({
      ...prev,
      model: nextModel,
      default_endpoint: nextDefaultEp,
      background_endpoint: nextBgEp,
    }));
    setDrawerError(null);
  };

  const handleDefaultEndpointChange = (nextEpId: number) => {
    setLocalRow((prev) => ({
      ...prev,
      default_endpoint: nextEpId,
      background_endpoint: normalizeBackgroundEndpoint(prev.background_endpoint, nextEpId),
    }));
    setDrawerError(null);
  };

  const handleBackgroundEndpointChange = (rawVal: string) => {
    const nextBg = rawVal ? Number(rawVal) : null;
    setLocalRow((prev) => ({
      ...prev,
      background_endpoint: normalizeBackgroundEndpoint(nextBg, prev.default_endpoint),
    }));
    setDrawerError(null);
  };

  const handleShadowModelChange = (rawVal: string) => {
    if (!rawVal) {
      // Back to auto: clear both style_shadow and style_shadow_endpoint
      setLocalRow((prev) => ({
        ...prev,
        style_shadow: null,
        style_shadow_endpoint: null,
      }));
      setDrawerError(null);
      return;
    }

    const nextShadow = rawVal;
    const compatibleForShadow = getEligibleDirectEndpoints(nextShadow, models, endpoints);
    let nextShadowEp: number | null = localRow.style_shadow_endpoint ?? null;

    if (
      nextShadowEp == null ||
      !compatibleForShadow.some((ep) => ep.id === nextShadowEp)
    ) {
      const preferredId =
        normalizeBackgroundEndpoint(localRow.background_endpoint, localRow.default_endpoint) ??
        localRow.default_endpoint;
      if (compatibleForShadow.some((ep) => ep.id === preferredId)) {
        nextShadowEp = preferredId;
      } else {
        nextShadowEp = compatibleForShadow[0]?.id ?? null;
      }
    }

    setLocalRow((prev) => ({
      ...prev,
      style_shadow: nextShadow,
      style_shadow_endpoint: nextShadowEp,
    }));
    setDrawerError(null);
  };

  const handleShadowEndpointChange = (rawVal: string) => {
    if (!rawVal) {
      setLocalRow((prev) => ({
        ...prev,
        style_shadow_endpoint: null,
      }));
      setDrawerError(null);
      return;
    }

    const nextEpId = Number(rawVal);
    const compatibleShadows = getEligibleShadowModelsForEndpoint(nextEpId, models, endpoints);
    const keepCurrent =
      localRow.style_shadow && compatibleShadows.some((m) => m.name === localRow.style_shadow);
    const nextShadow = keepCurrent
      ? localRow.style_shadow
      : (compatibleShadows[0]?.name ?? localRow.style_shadow);

    setLocalRow((prev) => ({
      ...prev,
      style_shadow: nextShadow,
      style_shadow_endpoint: nextEpId,
    }));
    setDrawerError(null);
  };

  const handleConfirm = () => {
    if (!localRow.model.trim()) {
      setDrawerError('请选择基础模型。');
      return;
    }
    if (!eligibleMainEps.some((ep) => ep.id === localRow.default_endpoint)) {
      setDrawerError(
        isNew
          ? '请选择前台对话端点。'
          : '前台对话端点不可用、已禁用或与模型不兼容，请重新选择有效端点。',
      );
      return;
    }
    const finalBg = normalizeBackgroundEndpoint(
      localRow.background_endpoint,
      localRow.default_endpoint,
    );
    if (finalBg !== null && !eligibleBgEps.some((ep) => ep.id === finalBg)) {
      setDrawerError('本体后台端点不可用或与模型不兼容，请重新选择或改为跟随前台。');
      return;
    }

    if (localRow.style_shadow) {
      if (localRow.style_shadow_endpoint == null || localRow.style_shadow_endpoint <= 0) {
        setDrawerError('指定显式影子模型时，影子事务端点为必填项。');
        return;
      }
      if (!eligibleShadowEps.some((ep) => ep.id === localRow.style_shadow_endpoint)) {
        setDrawerError('所选影子事务端点不可用，请重新选择有效直连端点。');
        return;
      }
      const allowedShadows = getEligibleShadowModelsForEndpoint(
        localRow.style_shadow_endpoint,
        models,
        endpoints,
      );
      if (!allowedShadows.some((m) => m.name === localRow.style_shadow)) {
        setDrawerError('所选影子模型不支持函数调用 (FC) 或与所选影子事务端点不兼容。');
        return;
      }
    }

    onApply({
      ...localRow,
      background_endpoint: finalBg,
      style_shadow: localRow.style_shadow ? localRow.style_shadow : null,
      style_shadow_endpoint: localRow.style_shadow ? (localRow.style_shadow_endpoint ?? null) : null,
    });
  };

  return (
    <div
      className="v4-drawer-backdrop settings-lane-drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="v4-drawer settings-lane-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lane-drawer-title"
      >
        <div className="v4-drawer-head">
          <div className="settings-lane-drawer-title-wrap">
            <span className="settings-role-index">#{rowIndex + 1}</span>
            <h3 id="lane-drawer-title" className="settings-lane-drawer-title">
              {isNew ? '添加主角色' : `编辑运行线路 · ${localRow.model}`}
            </h3>
          </div>
          <button
            type="button"
            className="app-icon-btn"
            aria-label="关闭抽屉"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="v4-drawer-body settings-lane-drawer-body">
          {serverIssues.length > 0 && (
            <div className="settings-alert settings-alert--warning" role="status">
              <AlertCircle size={15} aria-hidden="true" />
              <div>
                <div className="settings-lane-drawer-issues-title">当前服务端线路诊断：</div>
                <ul className="settings-lane-drawer-issues-list">
                  {serverIssues.map((code, i) => (
                    <li key={`${code}-${i}`}>{formatLaneIssue(code)}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {drawerError && (
            <div className="settings-alert settings-alert--error" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{drawerError}</span>
            </div>
          )}

          {/* 0. Base Model */}
          <div className="settings-field-group">
            <label htmlFor="drawer-main-model" className="settings-field-label">
              基础模型
            </label>
            <select
              id="drawer-main-model"
              className="settings-field-select"
              value={localRow.model}
              onChange={(e) => handleModelChange(e.target.value)}
            >
              {localRow.model === '' && <option value="">-</option>}
              {isCurrentModelMissing && (
                <option value={localRow.model}>{localRow.model}（未在模型目录中）</option>
              )}
              {selectableModels.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          {/* 1. Foreground Chat Endpoint */}
          <div className="settings-field-group">
            <label htmlFor="drawer-default-endpoint" className="settings-field-label">
              前台对话端点
            </label>
            <select
              id="drawer-default-endpoint"
              className="settings-field-select"
              value={isDefaultEpEligible ? String(localRow.default_endpoint) : ''}
              onChange={(e) => handleDefaultEndpointChange(Number(e.target.value))}
            >
              {eligibleMainEps.length === 0 ? (
                <option value="">{localRow.model === '' ? '-' : '无兼容的可用端点'}</option>
              ) : (
                <>
                  {!isDefaultEpEligible && (
                    <option value="" disabled>
                      {isNew ? '-' : '请选择有效前台端点...'}
                    </option>
                  )}
                  {eligibleMainEps.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.name} · {formatEndpointAlias(ep, providers)}
                    </option>
                  ))}
                </>
              )}
            </select>
            {!isNew && !isDefaultEpEligible && (
              <div className="settings-field-warning" role="alert">
                当前绑定的前台端点不可用、已禁用或与模型不兼容，请重新选择有效端点。
              </div>
            )}
          </div>

          {/* 2. Identity Background Endpoint */}
          <div className="settings-field-group">
            <label htmlFor="drawer-background-endpoint" className="settings-field-label">
              本体后台端点
            </label>
            <select
              id="drawer-background-endpoint"
              className="settings-field-select"
              value={isBgEpValid && normalizedBgEp !== null ? String(normalizedBgEp) : ''}
              onChange={(e) => handleBackgroundEndpointChange(e.target.value)}
            >
              <option value="">
                跟随前台（
                {isNew && !isDefaultEpEligible
                  ? '-'
                  : formatEndpointCell(localRow.default_endpoint, endpoints, providers)}
                ）
              </option>
              {bgEpCandidates.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.name} · {formatEndpointAlias(ep, providers)}
                </option>
              ))}
            </select>
            <span className="settings-field-hint">
              用于唤醒、自检、Diary 终稿与 Deep Curation 终审；支持跨供应商独立通道。
            </span>
            {!isBgEpValid && (
              <div className="settings-field-warning" role="alert">
                当前本体后台端点已不可用，保存前请切换为跟随前台或其他有效端点。
              </div>
            )}
          </div>

          {/* 3. Shadow Model */}
          <div className="settings-field-group">
            <label htmlFor="drawer-shadow-model" className="settings-field-label">
              影子模型
            </label>
            <select
              id="drawer-shadow-model"
              className="settings-field-select"
              value={localRow.style_shadow ?? ''}
              onChange={(e) => handleShadowModelChange(e.target.value)}
            >
              <option value="">{autoShadowText}</option>
              {isCurrentShadowMissing && localRow.style_shadow && (
                <option value={localRow.style_shadow} disabled>
                  {localRow.style_shadow}（当前端点不兼容）
                </option>
              )}
              {eligibleShadowModels.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                </option>
              ))}
            </select>
            <span className="settings-field-hint">
              用于会话压缩、Diary 批次与 MemoAssist 提议；选“自动”时走通用子代理后台线路。
            </span>
          </div>

          {/* 4. Shadow Transaction Endpoint (required when explicit shadow is selected) */}
          {hasExplicitShadow && (
            <div className="settings-field-group">
              <label htmlFor="drawer-shadow-endpoint" className="settings-field-label">
                影子事务端点 *
              </label>
              <select
                id="drawer-shadow-endpoint"
                className="settings-field-select"
                value={isShadowEpEligible ? String(localRow.style_shadow_endpoint) : ''}
                onChange={(e) => handleShadowEndpointChange(e.target.value)}
              >
                <option value="">请选择影子事务端点...</option>
                {eligibleShadowEps.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name} · {formatEndpointAlias(ep, providers)}
                  </option>
                ))}
              </select>
              <span className="settings-field-hint">
                切换影子事务端点后，影子模型候选将按该端点兼容的 FC 模型自动过滤。
              </span>
              {!isShadowEpEligible && (
                <div className="settings-field-warning" role="alert">
                  指定显式影子模型时必须选择一个可用的直连影子事务端点。
                </div>
              )}
            </div>
          )}
        </div>

        <div className="settings-lane-drawer-footer">
          <button
            type="button"
            className="app-btn app-btn--secondary"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="app-btn app-btn--primary"
            onClick={handleConfirm}
          >
            {isNew ? '添加' : '应用修改'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ModelRolesPanel() {
  useDocumentTitle('模型与运行线路');

  const catalogQuery = useModelCatalogQuery();
  const updateRoleConfigMutation = useUpdateRoleConfigMutation();

  const [draft, setDraft] = useState<RoleConfigPayload | null>(null);
  const [baseline, setBaseline] = useState<RoleConfigPayload | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Slide-over drawer editing state
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [isAddingMain, setIsAddingMain] = useState(false);
  // Expanded background endpoint editor per support role
  const [expandedSupportBg, setExpandedSupportBg] = useState<Record<SupportRoleKey, boolean>>({
    general_sub_agent: false,
    vision_helper: false,
    grounding: false,
    image_gen: false,
  });

  const models = useMemo(() => catalogQuery.data?.models ?? [], [catalogQuery.data?.models]);
  const endpoints = useMemo(
    () => catalogQuery.data?.endpoints ?? [],
    [catalogQuery.data?.endpoints],
  );
  const providers = useMemo(
    () => catalogQuery.data?.providers ?? [],
    [catalogQuery.data?.providers],
  );

  // Sync draft & baseline from catalog truth when not dirty
  useEffect(() => {
    if (catalogQuery.data?.roles && !isDirty) {
      const serverRoles = catalogQuery.data.roles;
      const cloned = cloneRoleConfig({
        main: (serverRoles.main ?? []).map((m, idx) => ({
          model: m.model,
          default_endpoint: m.default_endpoint,
          background_endpoint: m.background_endpoint ?? null,
          style_shadow: m.style_shadow ?? null,
          style_shadow_endpoint: m.style_shadow_endpoint ?? null,
          position: typeof m.position === 'number' ? m.position : idx,
          issues: m.issues ?? [],
        })),
        support: {
          general_sub_agent: {
            model: serverRoles.support.general_sub_agent.model,
            default_endpoint: serverRoles.support.general_sub_agent.default_endpoint,
            background_endpoint: serverRoles.support.general_sub_agent.background_endpoint ?? null,
            issues: serverRoles.support.general_sub_agent.issues ?? [],
          },
          vision_helper: {
            model: serverRoles.support.vision_helper.model,
            default_endpoint: serverRoles.support.vision_helper.default_endpoint,
            background_endpoint: serverRoles.support.vision_helper.background_endpoint ?? null,
            issues: serverRoles.support.vision_helper.issues ?? [],
          },
          grounding: {
            model: serverRoles.support.grounding.model,
            default_endpoint: serverRoles.support.grounding.default_endpoint,
            background_endpoint: serverRoles.support.grounding.background_endpoint ?? null,
            issues: serverRoles.support.grounding.issues ?? [],
          },
          image_gen: {
            model: serverRoles.support.image_gen.model,
            default_endpoint: serverRoles.support.image_gen.default_endpoint,
            background_endpoint: serverRoles.support.image_gen.background_endpoint ?? null,
            issues: serverRoles.support.image_gen.issues ?? [],
          },
        },
      });
      setDraft(cloned);
      setBaseline(cloneRoleConfig(cloned));
    }
  }, [catalogQuery.data?.roles, isDirty]);

  // Main role operations
  const handleAddMainRole = () => {
    if (!draft) return;
    // #126: 主模型不能重复，全部被占用时没有可选项，直接说明原因
    if (getSelectableMainModels(models, draft.main, draft.main.length).length === 0) {
      setSaveError('所有已登记模型都已被主模型池占用，无法再添加主角色');
      setSaveSuccess(false);
      return;
    }
    setSaveError(null);
    setIsAddingMain(true);
  };

  const handleApplyNewMainRole = (created: MainRoleDraft) => {
    if (!draft) return;
    setDraft({
      ...draft,
      main: [...draft.main, { ...created, position: draft.main.length }],
    });
    setIsAddingMain(false);
    setIsDirty(true);
    setSaveSuccess(false);
    setSaveError(null);
  };

  const handleRemoveMainRole = (index: number) => {
    if (!draft || draft.main.length <= 1) return;
    const newMain = draft.main
      .filter((_, idx) => idx !== index)
      .map((item, idx) => ({ ...item, position: idx }));
    setDraft({
      ...draft,
      main: newMain,
    });
    if (editingIndex === index) {
      setEditingIndex(null);
    } else if (editingIndex !== null && editingIndex > index) {
      setEditingIndex(editingIndex - 1);
    }
    setIsDirty(true);
    setSaveSuccess(false);
    setSaveError(null);
  };

  const handleMoveMainRole = (index: number, direction: 'up' | 'down') => {
    if (!draft) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= draft.main.length) return;

    const newMain = [...draft.main];
    const temp = newMain[index];
    newMain[index] = newMain[targetIndex];
    newMain[targetIndex] = temp;

    const reindexed = newMain.map((item, idx) => ({ ...item, position: idx }));
    setDraft({
      ...draft,
      main: reindexed,
    });
    setIsDirty(true);
    setSaveSuccess(false);
    setSaveError(null);
  };

  const handleApplyDrawerRow = (updated: MainRoleDraft) => {
    if (!draft || editingIndex === null) return;
    const newMain = [...draft.main];
    newMain[editingIndex] = {
      ...updated,
      position: editingIndex,
    };
    setDraft({
      ...draft,
      main: newMain,
    });
    setEditingIndex(null);
    setIsDirty(true);
    setSaveSuccess(false);
    setSaveError(null);
  };

  const handleSupportRoleChange = (
    roleKey: SupportRoleKey,
    field: 'model' | 'default_endpoint' | 'background_endpoint',
    value: string | number | null,
  ) => {
    if (!draft) return;
    const currentSupport = { ...draft.support };
    const targetRole = { ...currentSupport[roleKey] };

    if (field === 'model') {
      targetRole.model = String(value);
      const eligible = getEligibleDirectEndpoints(targetRole.model, models, endpoints);
      if (!eligible.some((ep) => ep.id === targetRole.default_endpoint)) {
        targetRole.default_endpoint = eligible[0]?.id ?? 0;
      }
      const nextBg = normalizeBackgroundEndpoint(
        targetRole.background_endpoint,
        targetRole.default_endpoint,
      );
      if (nextBg !== null && !eligible.some((ep) => ep.id === nextBg)) {
        targetRole.background_endpoint = null;
      } else {
        targetRole.background_endpoint = nextBg;
      }
    } else if (field === 'default_endpoint') {
      targetRole.default_endpoint = Number(value);
      targetRole.background_endpoint = normalizeBackgroundEndpoint(
        targetRole.background_endpoint,
        targetRole.default_endpoint,
      );
    } else if (field === 'background_endpoint') {
      const nextBg = value === null || value === '' ? null : Number(value);
      targetRole.background_endpoint = normalizeBackgroundEndpoint(
        nextBg,
        targetRole.default_endpoint,
      );
    }

    currentSupport[roleKey] = targetRole;
    setDraft({
      ...draft,
      support: currentSupport,
    });
    setIsDirty(true);
    setSaveSuccess(false);
    setSaveError(null);
  };

  const handleReset = () => {
    if (baseline) {
      setDraft(cloneRoleConfig(baseline));
      setEditingIndex(null);
      setIsDirty(false);
      setSaveError(null);
      setSaveSuccess(false);
    }
  };

  const handleSave = async () => {
    if (!draft) return;

    if (draft.main.length < 1) {
      setSaveError('至少需要配置一个主模型角色');
      return;
    }

    const baselineMainByModel = new Map<string, MainRoleDraft>();
    if (baseline) {
      for (const row of baseline.main) {
        baselineMainByModel.set(row.model, row);
      }
    }

    for (let i = 0; i < draft.main.length; i++) {
      const role = draft.main[i];
      if (!role.model.trim()) {
        setSaveError(`主模型 #${i + 1} 尚未选择模型`);
        return;
      }
      const eligible = getEligibleForegroundEndpoints(role.model, models, endpoints);
      if (!eligible.some((ep) => ep.id === role.default_endpoint)) {
        setSaveError(`主模型 #${i + 1}（${role.model}）的前台对话端点不可用，请重新选择有效端点`);
        return;
      }

      const prev = baselineMainByModel.get(role.model);
      const shadowChanged =
        !prev ||
        (role.style_shadow ?? null) !== (prev.style_shadow ?? null) ||
        (role.style_shadow_endpoint ?? null) !== (prev.style_shadow_endpoint ?? null);

      if (role.style_shadow && shadowChanged) {
        if (role.style_shadow_endpoint == null || role.style_shadow_endpoint <= 0) {
          setSaveError(`主模型 #${i + 1}（${role.model}）指定显式影子时必须选择影子事务端点`);
          return;
        }
        const allowedShadows = getEligibleShadowModelsForEndpoint(
          role.style_shadow_endpoint,
          models,
          endpoints,
        );
        if (!allowedShadows.some((m) => m.name === role.style_shadow)) {
          setSaveError(
            `主模型 #${i + 1}（${role.model}）的影子模型与所选影子事务端点不兼容或不支持 FC`,
          );
          return;
        }
      }
    }

    for (const def of SUPPORT_ROLE_DEFS) {
      const role = draft.support[def.key];
      if (!role.model.trim()) {
        setSaveError(`系统专职角色 [${def.title}] 尚未选择模型`);
        return;
      }
      const eligible = getEligibleDirectEndpoints(role.model, models, endpoints);
      if (!eligible.some((ep) => ep.id === role.default_endpoint)) {
        setSaveError(`系统专职角色 [${def.title}] 的默认端点不可用，请重新选择有效端点`);
        return;
      }
    }

    setSaveError(null);
    try {
      const putPayload = buildRoleConfigPutPayload(draft, baseline);
      const saved = await updateRoleConfigMutation.mutateAsync(putPayload);
      // #126: 用服务端响应体重建 draft 与 baseline，旧 draft 不再有二次提交的机会
      const fresh = cloneRoleConfig(saved);
      setDraft(fresh);
      setBaseline(cloneRoleConfig(fresh));
      setIsDirty(false);
      setSaveSuccess(true);
    } catch (err) {
      setSaveError(getErrorMessage(err));
    }
  };

  const editingRow =
    editingIndex !== null && draft && editingIndex >= 0 && editingIndex < draft.main.length
      ? draft.main[editingIndex]
      : null;

  return (
    <div className="settings-panel settings-panel--wide">
      <header className="settings-panel-header settings-panel-header--split">
        <div className="settings-panel-title-wrap">
          <h2 className="settings-panel-title">模型与运行线路</h2>
          <p className="settings-panel-subtitle">
            配置主模型的前台对话、本体后台与影子事务线路，以及系统专职角色的通道映射，整包生效。
          </p>
        </div>
        <div className="settings-panel-actions">
          {isDirty && (
            <button
              type="button"
              className="app-btn app-btn--secondary"
              onClick={handleReset}
              disabled={updateRoleConfigMutation.isPending}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>放弃修改</span>
            </button>
          )}
          <button
            type="button"
            className="app-btn app-btn--primary"
            onClick={handleSave}
            disabled={!isDirty || updateRoleConfigMutation.isPending || !draft}
          >
            {updateRoleConfigMutation.isPending ? (
              <RefreshCw className="settings-spin-icon" size={14} aria-hidden="true" />
            ) : (
              <Save size={14} aria-hidden="true" />
            )}
            <span>保存配置</span>
          </button>
        </div>
      </header>

      {/* Notifications */}
      {saveSuccess && (
        <div className="settings-alert settings-alert--success" role="status">
          <Check size={16} aria-hidden="true" />
          <span>模型与运行线路配置已成功更新并生效。</span>
        </div>
      )}

      {saveError && (
        <div className="settings-alert settings-alert--error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>保存失败: {saveError}</span>
        </div>
      )}

      {catalogQuery.isLoading && (
        <div className="settings-loading-card">
          <RefreshCw className="settings-spin-icon" size={18} aria-hidden="true" />
          <span>加载模型目录与运行线路配置中...</span>
        </div>
      )}

      {catalogQuery.isError && (
        <div className="settings-alert settings-alert--error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>模型目录加载失败: {getErrorMessage(catalogQuery.error)}</span>
          <button
            type="button"
            className="app-btn app-btn--secondary settings-btn--retry"
            onClick={() => catalogQuery.refetch()}
          >
            重试
          </button>
        </div>
      )}

      {!catalogQuery.isLoading && !catalogQuery.isError && draft && (
        <div className="settings-roles-container">
          {/* ── Section 1: Main Models Compact Lanes Table ── */}
          <section className="settings-section">
            <div className="settings-section-header">
              <div>
                <h3 className="settings-section-title">主模型运行线路</h3>
                <p className="settings-section-desc">
                  点击任意主模型行或编辑按钮打开侧边抽屉调整前台对话、本体后台与影子事务线路。至少需保留一个主模型。
                </p>
              </div>
              <button
                type="button"
                className="app-btn app-btn--secondary"
                onClick={handleAddMainRole}
                disabled={models.length === 0}
              >
                <Plus size={14} aria-hidden="true" />
                <span>添加主角色</span>
              </button>
            </div>

            <div className="settings-table-wrapper">
              <table className="settings-table settings-lanes-table" aria-label="主模型运行线路">
                <thead>
                  <tr>
                    <th scope="col">主模型</th>
                    <th scope="col">前台对话</th>
                    <th scope="col">本体后台</th>
                    <th scope="col">影子事务</th>
                    <th scope="col">状态</th>
                    <th scope="col" className="settings-actions-cell">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {draft.main.map((role, idx) => {
                    const normalizedBg = normalizeBackgroundEndpoint(
                      role.background_endpoint,
                      role.default_endpoint,
                    );
                    const issues = role.issues ?? [];

                    return (
                      <tr
                        key={`${role.model}-${idx}`}
                        className="settings-lanes-row"
                        onClick={() => setEditingIndex(idx)}
                      >
                        <td>
                          <div className="settings-lane-model-cell">
                            <span className="settings-role-index settings-role-index--compact">
                              #{idx + 1}
                            </span>
                            <span className="settings-lane-model-name">{role.model}</span>
                          </div>
                        </td>
                        <td className="settings-lane-ep-cell">
                          {formatEndpointCell(role.default_endpoint, endpoints, providers)}
                        </td>
                        <td className="settings-lane-ep-cell">
                          {normalizedBg === null ? (
                            <span className="settings-lane-follow">跟随前台</span>
                          ) : (
                            formatEndpointCell(normalizedBg, endpoints, providers)
                          )}
                        </td>
                        <td className="settings-lane-ep-cell">
                          {!role.style_shadow ? (
                            <span className="settings-lane-auto">
                              {formatAutoShadowSummary(draft.support.general_sub_agent, endpoints)}
                            </span>
                          ) : (
                            <div className="settings-lane-shadow-cell">
                              <span className="settings-lane-shadow-model">
                                {role.style_shadow}
                              </span>
                              <span className="settings-lane-shadow-ep">
                                {formatEndpointCell(
                                  role.style_shadow_endpoint,
                                  endpoints,
                                  providers,
                                )}
                              </span>
                            </div>
                          )}
                        </td>
                        <td>
                          {issues.length === 0 ? (
                            <span className="settings-badge settings-badge--success">正常</span>
                          ) : (
                            <div className="settings-lane-issues">
                              {issues.map((code, issueIdx) => (
                                <span
                                  key={`${code}-${issueIdx}`}
                                  className="settings-badge settings-badge--warning"
                                  title={code}
                                >
                                  {formatLaneIssue(code)}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td
                          className="settings-actions-cell"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="settings-role-actions settings-role-actions--end">
                            <button
                              type="button"
                              className="app-icon-btn"
                              aria-label={`编辑角色 #${idx + 1}`}
                              title="编辑运行线路"
                              onClick={() => setEditingIndex(idx)}
                            >
                              <Edit2 size={14} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="app-icon-btn"
                              aria-label={`上移角色 #${idx + 1}`}
                              disabled={idx === 0}
                              onClick={() => handleMoveMainRole(idx, 'up')}
                            >
                              <ChevronUp size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="app-icon-btn"
                              aria-label={`下移角色 #${idx + 1}`}
                              disabled={idx === draft.main.length - 1}
                              onClick={() => handleMoveMainRole(idx, 'down')}
                            >
                              <ChevronDown size={15} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="app-icon-btn app-icon-btn--danger"
                              aria-label={`删除角色 #${idx + 1}`}
                              disabled={draft.main.length <= 1}
                              onClick={() => handleRemoveMainRole(idx)}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* ── Section 2: System Support Roles ── */}
          <section className="settings-section">
            <div className="settings-section-header">
              <div>
                <h3 className="settings-section-title">系统专职角色 (Support Roles)</h3>
                <p className="settings-section-desc">
                  通用子代理、视觉解析、联网搜索与图像生成。默认展示主要端点，可按需展开设置独立后台端点。
                </p>
              </div>
            </div>

            <div className="settings-roles-list">
              {SUPPORT_ROLE_DEFS.map((def) => {
                const currentRole = draft.support[def.key];
                const eligibleEps = getEligibleDirectEndpoints(
                  currentRole.model,
                  models,
                  endpoints,
                );
                const isEndpointEligible = eligibleEps.some(
                  (ep) => ep.id === currentRole.default_endpoint,
                );
                const normalizedBg = normalizeBackgroundEndpoint(
                  currentRole.background_endpoint,
                  currentRole.default_endpoint,
                );
                const bgCandidates = eligibleEps.filter(
                  (ep) => ep.id !== currentRole.default_endpoint,
                );
                const isBgExpanded = expandedSupportBg[def.key];
                const issues = currentRole.issues ?? [];

                return (
                  <div key={def.key} className="settings-role-card settings-role-card--support">
                    <div className="settings-role-card-header">
                      <div className="settings-role-badge-wrap">
                        <Cpu size={16} aria-hidden="true" className="settings-role-icon" />
                        <span className="settings-role-title">{def.title}</span>
                        {issues.length === 0 ? (
                          <span className="settings-badge settings-badge--success">正常</span>
                        ) : (
                          issues.map((code, issueIdx) => (
                            <span
                              key={`${code}-${issueIdx}`}
                              className="settings-badge settings-badge--warning"
                              title={code}
                            >
                              {formatLaneIssue(code)}
                            </span>
                          ))
                        )}
                      </div>
                      <span className="settings-role-card-desc">{def.description}</span>
                    </div>

                    <div className="settings-role-fields">
                      {/* Model Selector */}
                      <div className="settings-field-group">
                        <label
                          htmlFor={`support-role-model-${def.key}`}
                          className="settings-field-label"
                        >
                          专职模型
                        </label>
                        <select
                          id={`support-role-model-${def.key}`}
                          className="settings-field-select"
                          value={currentRole.model}
                          onChange={(e) =>
                            handleSupportRoleChange(def.key, 'model', e.target.value)
                          }
                        >
                          {models.map((m) => (
                            <option key={m.name} value={m.name}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Default Endpoint Selector */}
                      <div className="settings-field-group">
                        <label
                          htmlFor={`support-role-endpoint-${def.key}`}
                          className="settings-field-label"
                        >
                          默认端点 (Endpoint)
                        </label>
                        <select
                          id={`support-role-endpoint-${def.key}`}
                          className="settings-field-select"
                          value={isEndpointEligible ? String(currentRole.default_endpoint) : ''}
                          onChange={(e) =>
                            handleSupportRoleChange(
                              def.key,
                              'default_endpoint',
                              Number(e.target.value),
                            )
                          }
                        >
                          {eligibleEps.length === 0 ? (
                            <option value="">无兼容的可用端点</option>
                          ) : (
                            <>
                              {!isEndpointEligible && (
                                <option value="" disabled>
                                  请选择有效默认端点...
                                </option>
                              )}
                              {eligibleEps.map((ep) => (
                                <option key={ep.id} value={ep.id}>
                                  {ep.name} · {formatEndpointAlias(ep, providers)}
                                </option>
                              ))}
                            </>
                          )}
                        </select>
                        {!isEndpointEligible && (
                          <div className="settings-field-warning" role="alert">
                            当前绑定的默认端点不可用、已禁用或与模型不兼容，请重新选择有效端点。
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Optional Background Endpoint Summary & Expandable Editor */}
                    <div className="settings-support-bg-row">
                      <div className="settings-support-bg-summary">
                        <span className="settings-support-bg-label">后台端点：</span>
                        {normalizedBg === null ? (
                          <span className="settings-lane-follow">跟随前台</span>
                        ) : (
                          <span className="settings-support-bg-val">
                            {formatEndpointCell(normalizedBg, endpoints, providers)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="settings-support-bg-toggle"
                        aria-expanded={isBgExpanded}
                        aria-controls={`support-role-bg-wrap-${def.key}`}
                        onClick={() =>
                          setExpandedSupportBg((prev) => ({
                            ...prev,
                            [def.key]: !prev[def.key],
                          }))
                        }
                      >
                        {isBgExpanded ? (
                          <ChevronDown size={13} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={13} aria-hidden="true" />
                        )}
                        <span>{isBgExpanded ? '收起后台端点' : '配置后台端点'}</span>
                      </button>
                    </div>

                    {isBgExpanded && (
                      <div
                        id={`support-role-bg-wrap-${def.key}`}
                        className="settings-field-group settings-support-bg-editor"
                      >
                        <label
                          htmlFor={`support-role-bg-endpoint-${def.key}`}
                          className="settings-field-label"
                        >
                          后台端点（可选）
                        </label>
                        <select
                          id={`support-role-bg-endpoint-${def.key}`}
                          className="settings-field-select"
                          value={normalizedBg === null ? '' : String(normalizedBg)}
                          onChange={(e) =>
                            handleSupportRoleChange(
                              def.key,
                              'background_endpoint',
                              e.target.value ? Number(e.target.value) : null,
                            )
                          }
                        >
                          <option value="">
                            跟随前台（
                            {formatEndpointCell(currentRole.default_endpoint, endpoints, providers)}
                            ）
                          </option>
                          {bgCandidates.map((ep) => (
                            <option key={ep.id} value={ep.id}>
                              {ep.name} · {formatEndpointAlias(ep, providers)}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {editingRow && draft && editingIndex !== null && (
        <MainRoleLaneDrawer
          isOpen={true}
          isNew={false}
          rowIndex={editingIndex}
          row={editingRow}
          allMain={draft.main}
          gsa={draft.support.general_sub_agent}
          models={models}
          endpoints={endpoints}
          providers={providers}
          onClose={() => setEditingIndex(null)}
          onApply={handleApplyDrawerRow}
        />
      )}

      {isAddingMain && draft && (
        <MainRoleLaneDrawer
          isOpen={true}
          isNew={true}
          rowIndex={draft.main.length}
          row={EMPTY_MAIN_ROLE}
          allMain={draft.main}
          gsa={draft.support.general_sub_agent}
          models={models}
          endpoints={endpoints}
          providers={providers}
          onClose={() => setIsAddingMain(false)}
          onApply={handleApplyNewMainRole}
        />
      )}
    </div>
  );
}
