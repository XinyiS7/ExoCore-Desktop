import type {
  ModelCatalogEndpoint,
  ModelCatalogModel,
  ModelCatalogProvider,
} from 'exo-shared/models';
import type {
  MainRoleDraft,
  RoleConfigPayload,
  SupportRoleDraft,
  SupportRoleKey,
} from './types';

export const SUPPORT_ROLE_KEYS: readonly SupportRoleKey[] = [
  'general_sub_agent',
  'vision_helper',
  'grounding',
  'image_gen',
] as const;

export const LANE_ISSUE_LABELS: Record<string, string> = {
  background_endpoint_disabled: '本体后台端点已禁用',
  background_endpoint_not_direct: '本体后台端点非直连通道',
  background_endpoint_runtime_not_supported: '本体后台端点的订阅通道尚未支持后台',
  background_endpoint_incompatible: '本体后台端点不兼容该模型',
  background_endpoint_not_configured: '本体后台端点未配置完整',
  shadow_endpoint_disabled: '影子事务端点已禁用',
  shadow_endpoint_not_direct: '影子事务端点非直连通道',
  shadow_endpoint_incompatible: '影子事务端点不兼容影子模型',
  shadow_endpoint_not_configured: '影子事务端点未配置完整',
  shadow_model_disabled: '影子模型已禁用',
  shadow_model_missing_fc: '影子模型不支持函数调用 (FC)',
};

export function formatLaneIssue(code: string): string {
  return LANE_ISSUE_LABELS[code] ?? code;
}

/**
 * Direct-API endpoint eligibility per ReactSheet §3.3 / §3.7 (#149):
 * configured && enabled && direct_api && internal_http.
 */
export function isEligibleDirectEndpoint(ep: ModelCatalogEndpoint): boolean {
  return (
    ep.configured &&
    ep.enabled &&
    ep.execution_type === 'direct_api' &&
    ep.execution_adapter === 'internal_http'
  );
}

/**
 * Direct-API endpoints compatible with a given logical model.
 */
export function getEligibleDirectEndpoints(
  modelName: string,
  models: ModelCatalogModel[],
  endpoints: ModelCatalogEndpoint[],
): ModelCatalogEndpoint[] {
  const model = models.find((m) => m.name === modelName);
  if (!model) return [];
  return endpoints.filter(
    (ep) => isEligibleDirectEndpoint(ep) && model.compatible_endpoint_ids.includes(ep.id),
  );
}

/**
 * Endpoints the main model's foreground chat may use (#192): direct ones first,
 * then subscription Runtime ones, so an automatic pick never prefers a subscription.
 */
export function getEligibleForegroundEndpoints(
  modelName: string,
  models: ModelCatalogModel[],
  endpoints: ModelCatalogEndpoint[],
): ModelCatalogEndpoint[] {
  const model = models.find((m) => m.name === modelName);
  if (!model) return [];
  return [
    ...getEligibleDirectEndpoints(modelName, models, endpoints),
    ...endpoints.filter(
      (ep) =>
        ep.configured &&
        ep.enabled &&
        ep.execution_type === 'managed_runtime' &&
        ep.execution_adapter === 'subscription_runtime' &&
        model.compatible_endpoint_ids.includes(ep.id),
    ),
  ];
}

/**
 * Endpoints the main model's identity background may use (#191): the direct ones,
 * plus subscription Runtime endpoints the backend reports as admitted.
 * Shadow and support lanes stay direct-only.
 */
export function getEligibleIdentityBackgroundEndpoints(
  modelName: string,
  models: ModelCatalogModel[],
  endpoints: ModelCatalogEndpoint[],
): ModelCatalogEndpoint[] {
  const model = models.find((m) => m.name === modelName);
  if (!model) return [];
  return endpoints.filter(
    (ep) =>
      model.compatible_endpoint_ids.includes(ep.id) &&
      (isEligibleDirectEndpoint(ep) ||
        (ep.configured &&
          ep.enabled &&
          ep.execution_type === 'managed_runtime' &&
          ep.supports_identity_background === true)),
  );
}

/**
 * Eligible direct endpoints that support at least one FC-capable shadow model.
 * Cross-provider shadow endpoints are explicitly allowed (D1).
 */
export function getEligibleShadowEndpoints(
  models: ModelCatalogModel[],
  endpoints: ModelCatalogEndpoint[],
): ModelCatalogEndpoint[] {
  const fcModels = models.filter(
    (m) => Array.isArray(m.abilities) && m.abilities.includes('fc'),
  );
  return endpoints.filter(
    (ep) =>
      isEligibleDirectEndpoint(ep) &&
      fcModels.some(
        (m) =>
          Array.isArray(m.compatible_endpoint_ids) &&
          m.compatible_endpoint_ids.includes(ep.id),
      ),
  );
}

/**
 * Eligible FC-capable shadow models.
 * - When `shadowEndpointId` is selected: strictly filtered by `compatible_endpoint_ids.includes(shadowEndpointId)`.
 * - When `shadowEndpointId` is null (auto mode): FC-capable models that have at least one eligible direct endpoint.
 */
export function getEligibleShadowModelsForEndpoint(
  shadowEndpointId: number | null,
  models: ModelCatalogModel[],
  endpoints: ModelCatalogEndpoint[],
): ModelCatalogModel[] {
  if (shadowEndpointId != null && shadowEndpointId > 0) {
    return models.filter(
      (m) =>
        Array.isArray(m.abilities) &&
        m.abilities.includes('fc') &&
        Array.isArray(m.compatible_endpoint_ids) &&
        m.compatible_endpoint_ids.includes(shadowEndpointId),
    );
  }
  const eligibleIds = new Set(endpoints.filter(isEligibleDirectEndpoint).map((ep) => ep.id));
  return models.filter(
    (m) =>
      Array.isArray(m.abilities) &&
      m.abilities.includes('fc') &&
      Array.isArray(m.compatible_endpoint_ids) &&
      m.compatible_endpoint_ids.some((id) => eligibleIds.has(id)),
  );
}

/**
 * Non-empty alias placeholder for an endpoint; never returns raw secret text.
 */
export function formatEndpointAlias(
  ep: ModelCatalogEndpoint,
  providers: ModelCatalogProvider[],
): string {
  const alias = ep.api_key_alias?.trim();
  if (alias) return alias;
  const provider = providers.find((p) => String(p.id) === ep.provider);
  if (
    ep.execution_type === 'direct_api' &&
    (provider?.requires_endpoint_api_key === false || ep.provider === 'vertex')
  ) {
    return '本机 ADC';
  }
  if (ep.execution_type === 'managed_runtime') {
    return '托管运行';
  }
  return '未绑定密钥';
}

/**
 * Format an endpoint cell as "Endpoint名 · key alias" (or explicit non-empty placeholder).
 */
export function formatEndpointCell(
  endpointId: number | null | undefined,
  endpoints: ModelCatalogEndpoint[],
  providers: ModelCatalogProvider[],
): string {
  if (endpointId == null || endpointId <= 0) {
    return '未指定端点 · 未配置';
  }
  const ep = endpoints.find((e) => e.id === endpointId);
  if (!ep) {
    return `端点 #${endpointId} · 未找到`;
  }
  return `${ep.name} · ${formatEndpointAlias(ep, providers)}`;
}

/**
 * Auto shadow display text per frozen contract:
 * "自动 · 通用子代理（模型@Endpoint）", where Endpoint follows gsa's background lane:
 * `gsa.background_endpoint ?? gsa.default_endpoint`.
 */
export function formatAutoShadowSummary(
  gsa: SupportRoleDraft | undefined,
  endpoints: ModelCatalogEndpoint[],
): string {
  if (!gsa || !gsa.model) {
    return '自动 · 通用子代理';
  }
  const effectiveEpId = gsa.background_endpoint ?? gsa.default_endpoint;
  const ep = endpoints.find((e) => e.id === effectiveEpId);
  const epLabel = ep ? ep.name : `#${effectiveEpId}`;
  return `自动 · 通用子代理（${gsa.model}@${epLabel}）`;
}

/**
 * #126: 主模型池不允许重复，过滤掉其它行已选的模型，保留本行当前值。
 */
export function getSelectableMainModels(
  models: ModelCatalogModel[],
  main: MainRoleDraft[],
  index: number,
): ModelCatalogModel[] {
  const current = main[index]?.model;
  const taken = new Set(main.filter((_, i) => i !== index).map((role) => role.model));
  return models.filter((m) => m.name === current || !taken.has(m.name));
}

export function normalizeBackgroundEndpoint(
  backgroundEndpoint: number | null | undefined,
  defaultEndpoint: number,
): number | null {
  if (backgroundEndpoint == null || backgroundEndpoint === defaultEndpoint) {
    return null;
  }
  return backgroundEndpoint;
}

/**
 * Build PUT /api/core/config/roles/ payload strictly adhering to ReactSheet §3.7:
 * - Never writes back read-only `issues`.
 * - Normalizes `background_endpoint === default_endpoint` to `null` (跟随前台).
 * - Unchanged `background_endpoint` may be omitted; explicit clear sends `null`.
 * - Shadow 5-rule pair semantics:
 *   1. Unchanged shadow (or new auto row): omit both `style_shadow` and `style_shadow_endpoint`.
 *   3. Cleared shadow (was explicit, now null): send `style_shadow: null` and `style_shadow_endpoint: null`.
 *   4/5. New or modified explicit shadow (including endpoint-only change): send BOTH `style_shadow` and non-null `style_shadow_endpoint`.
 */
export function buildRoleConfigPutPayload(
  draft: RoleConfigPayload,
  baseline: RoleConfigPayload | null,
): RoleConfigPayload {
  const baselineMainByModel = new Map<string, MainRoleDraft>();
  if (baseline) {
    for (const row of baseline.main) {
      baselineMainByModel.set(row.model, row);
    }
  }

  const main: MainRoleDraft[] = draft.main.map((row, idx) => {
    const prev = baselineMainByModel.get(row.model);
    const item: MainRoleDraft = {
      model: row.model.trim(),
      default_endpoint: row.default_endpoint,
      position: idx,
    };

    const nextBg = normalizeBackgroundEndpoint(row.background_endpoint, row.default_endpoint);
    const prevBgRaw = prev?.background_endpoint ?? null;
    if (!prev) {
      if (nextBg !== null) {
        item.background_endpoint = nextBg;
      }
    } else if (nextBg !== prevBgRaw) {
      item.background_endpoint = nextBg;
    }

    const nextShadow = row.style_shadow?.trim() || null;
    const nextShadowEp = nextShadow ? (row.style_shadow_endpoint ?? null) : null;
    const prevShadow = prev?.style_shadow?.trim() || null;
    const prevShadowEp = prev?.style_shadow_endpoint ?? null;

    if (prev && nextShadow === prevShadow && nextShadowEp === prevShadowEp) {
      // Rule 1: unchanged shadow — omit both shadow fields
    } else if (!prev && nextShadow === null) {
      // Rule 1: newly added auto row — omit both shadow fields
    } else if (nextShadow === null) {
      // Rule 3: explicit shadow cleared back to auto
      item.style_shadow = null;
      item.style_shadow_endpoint = null;
    } else {
      // Rule 4 & Rule 5: explicit shadow set/changed (or shadow endpoint changed) — send both
      item.style_shadow = nextShadow;
      item.style_shadow_endpoint = nextShadowEp;
    }

    return item;
  });

  const buildSupport = (key: SupportRoleKey): SupportRoleDraft => {
    const row = draft.support[key];
    const prev = baseline?.support[key];
    const item: SupportRoleDraft = {
      model: row.model.trim(),
      default_endpoint: row.default_endpoint,
    };
    const nextBg = normalizeBackgroundEndpoint(row.background_endpoint, row.default_endpoint);
    const prevBgRaw = prev?.background_endpoint ?? null;
    if (!prev) {
      if (nextBg !== null) {
        item.background_endpoint = nextBg;
      }
    } else if (nextBg !== prevBgRaw) {
      item.background_endpoint = nextBg;
    }
    return item;
  };

  return {
    main,
    support: {
      general_sub_agent: buildSupport('general_sub_agent'),
      vision_helper: buildSupport('vision_helper'),
      grounding: buildSupport('grounding'),
      image_gen: buildSupport('image_gen'),
    },
  };
}
