/**
 * Issue #149 CP3 — 模型与运行线路 (Model & Run Lanes) 完整测试：
 * - 设置项改名 "模型与运行线路"
 * - 10+ main 模型紧凑表格（主模型 | 前台对话 | 本体后台 | 影子事务 | 状态）
 * - Endpoint · key alias 展示、Vertex ADC 非空占位、无 Key 原文泄漏
 * - background_endpoint=null 显示 "跟随前台"
 * - auto shadow 显示 "自动 · 通用子代理（模型@Endpoint）"，Endpoint 按 gsa.background_endpoint ?? gsa.default_endpoint
 * - 状态列以 backend issues[] 为唯一事实源（空为正常，非空可读展示，不做重复兼容性推断）
 * - 点击主模型行/编辑打开抽屉：前台 Endpoint、本体后台（首项跟随前台）、影子模型（首项自动）、影子事务 Endpoint（显式必填 + 按 compatible_endpoint_ids 过滤）
 * - 系统专职角色独立区域：默认 Endpoint + 可选后台 Endpoint（null 显示跟随前台）
 * - PUT 组包严格遵循 ReactSheet §3.7 五条成对规则 + background 归一化 + 禁止回写只读 issues
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ModelCatalog } from 'exo-shared/models';
import {
  ensureTestLocalStorage,
  jsonResponse,
  MockRoute,
  renderApp,
  unmockFetch,
} from './helpers';
import { putRoleConfig, serializeRoleConfigPutBody } from '../features/settings/api';
import {
  getEligibleForegroundEndpoints, buildRoleConfigPutPayload } from '../features/settings/modelRunLanes';
import type { RoleConfigPayload } from '../features/settings/types';
import { AppApiError } from '../features/chat/api';

function buildElevenMainCatalog(): ModelCatalog {
  const endpoints: ModelCatalog['endpoints'] = [
    {
      id: 1,
      name: 'Alicia-main',
      provider: 'gemini',
      api_key_alias: 'gem-paied-alicia',
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'gemini',
      cache_transport: 'remote_reference',
      attachment_transports: ['inline_text'],
      configured: true,
      enabled: true,
    },
    {
      id: 2,
      name: 'DeepSeek 官方',
      provider: 'deepseek',
      api_key_alias: 'ds-paid',
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'openai',
      cache_transport: 'inline_chunk',
      attachment_transports: ['inline_text'],
      configured: true,
      enabled: true,
    },
    {
      id: 8,
      name: 'Rigel-proj',
      provider: 'gemini',
      api_key_alias: 'gem-bg',
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'gemini',
      cache_transport: 'remote_reference',
      attachment_transports: ['inline_text'],
      configured: true,
      enabled: true,
    },
    {
      id: 9,
      name: 'DS后台',
      provider: 'deepseek',
      api_key_alias: 'ds-bg',
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'openai',
      cache_transport: 'inline_chunk',
      attachment_transports: ['inline_text'],
      configured: true,
      enabled: true,
    },
    {
      id: 10,
      name: 'Lethia-main',
      provider: 'gemini',
      api_key_alias: 'gem-paied-lethia',
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'gemini',
      cache_transport: 'remote_reference',
      attachment_transports: ['inline_text'],
      configured: true,
      enabled: true,
    },
    {
      id: 11,
      name: 'Vertex',
      provider: 'vertex',
      api_key_alias: null,
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'gemini',
      cache_transport: 'remote_reference',
      attachment_transports: ['inline_text'],
      configured: true,
      enabled: true,
    },
    {
      id: 12,
      name: 'Unbound-Gemini',
      provider: 'gemini',
      api_key_alias: null,
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'gemini',
      cache_transport: 'remote_reference',
      attachment_transports: ['inline_text'],
      configured: false,
      enabled: true,
    },
    {
      id: 13,
      name: 'Disabled-BG',
      provider: 'gemini',
      api_key_alias: 'gem-disabled',
      execution_type: 'direct_api',
      execution_adapter: 'internal_http',
      payload_format: 'gemini',
      cache_transport: 'remote_reference',
      attachment_transports: ['inline_text'],
      configured: true,
      enabled: false,
    },
  ];

  const models: ModelCatalog['models'] = [
    { name: 'gemini-4-neon', family: 'gemini', abilities: ['fc', 'vision'], compatible_endpoint_ids: [1, 8, 10, 11] },
    { name: 'gemini-4-carbon', family: 'gemini', abilities: ['fc', 'vision'], compatible_endpoint_ids: [1, 8, 10, 11] },
    { name: 'gemini-helium', family: 'gemini', abilities: ['fc', 'vision'], compatible_endpoint_ids: [1, 8, 10, 11] },
    { name: 'gemini-4-argon', family: 'gemini', abilities: ['fc', 'vision'], compatible_endpoint_ids: [1, 8, 10, 11] },
    { name: 'gemini-3.1-pro', family: 'gemini', abilities: ['fc', 'vision'], compatible_endpoint_ids: [1, 8, 10, 11, 13] },
    { name: 'gemini-3.8-flash', family: 'gemini', abilities: ['fc', 'vision'], compatible_endpoint_ids: [1, 8, 10, 11] },
    { name: 'gemini-2.5-flash', family: 'gemini', abilities: ['fc', 'vision', 'grounding'], compatible_endpoint_ids: [1, 8, 10, 11] },
    { name: 'gemini-no-fc', family: 'gemini', abilities: ['vision'], compatible_endpoint_ids: [8, 10] },
    { name: 'deepseek-v4-pro', family: 'deepseek', abilities: ['fc'], compatible_endpoint_ids: [2, 9] },
    { name: 'deepseek-v4-flash', family: 'deepseek', abilities: ['fc'], compatible_endpoint_ids: [2, 9] },
    { name: 'deepseek-v4-flash-vision-exp', family: 'deepseek', abilities: ['fc', 'vision'], compatible_endpoint_ids: [2, 9] },
    { name: 'gemini-3-pro-image', family: 'gemini', abilities: ['image_gen'], compatible_endpoint_ids: [8, 10] },
    { name: 'glm-4.7', family: 'glm', abilities: ['fc'], compatible_endpoint_ids: [1, 10] },
  ];

  return {
    models,
    endpoints,
    roles: {
      main: [
        {
          model: 'gemini-4-neon',
          default_endpoint: 10,
          background_endpoint: null,
          style_shadow: 'gemini-2.5-flash',
          style_shadow_endpoint: 10,
          position: 0,
          issues: [],
        },
        {
          model: 'gemini-4-argon',
          default_endpoint: 11, // Vertex ADC
          background_endpoint: null,
          style_shadow: 'gemini-2.5-flash',
          style_shadow_endpoint: 11,
          position: 1,
          issues: [],
        },
        {
          model: 'gemini-3.1-pro',
          default_endpoint: 1,
          background_endpoint: 8,
          style_shadow: 'gemini-2.5-flash',
          style_shadow_endpoint: 8,
          position: 2,
          issues: [],
        },
        {
          model: 'gemini-4-carbon',
          default_endpoint: 1,
          background_endpoint: 13,
          style_shadow: 'gemini-no-fc',
          style_shadow_endpoint: 8,
          position: 3,
          issues: ['background_endpoint_disabled', 'shadow_model_missing_fc'],
        },
        {
          model: 'gemini-helium',
          default_endpoint: 10,
          background_endpoint: null,
          style_shadow: 'gemini-2.5-flash',
          style_shadow_endpoint: 10,
          position: 4,
          issues: [],
        },
        {
          model: 'gemini-3.8-flash',
          default_endpoint: 10,
          background_endpoint: null,
          style_shadow: 'gemini-2.5-flash',
          style_shadow_endpoint: 10,
          position: 5,
          issues: [],
        },
        {
          model: 'gemini-2.5-flash',
          default_endpoint: 10,
          background_endpoint: null,
          style_shadow: null, // auto shadow
          style_shadow_endpoint: null,
          position: 6,
          issues: [],
        },
        {
          model: 'deepseek-v4-pro',
          default_endpoint: 2,
          background_endpoint: 9,
          style_shadow: null, // auto shadow
          style_shadow_endpoint: null,
          position: 7,
          issues: [],
        },
        {
          model: 'deepseek-v4-flash',
          default_endpoint: 2,
          background_endpoint: 9,
          style_shadow: null,
          style_shadow_endpoint: null,
          position: 8,
          issues: [],
        },
        {
          model: 'deepseek-v4-flash-vision-exp',
          default_endpoint: 2,
          background_endpoint: 9,
          style_shadow: 'deepseek-v4-flash',
          style_shadow_endpoint: 9,
          position: 9,
          issues: [],
        },
        {
          model: 'glm-4.7',
          default_endpoint: 12, // unbound direct endpoint (no alias), issues empty from backend!
          background_endpoint: null,
          style_shadow: null,
          style_shadow_endpoint: null,
          position: 10,
          issues: [],
        },
      ],
      support: {
        general_sub_agent: {
          model: 'deepseek-v4-flash',
          default_endpoint: 2,
          background_endpoint: 9, // DS后台
          issues: [],
        },
        vision_helper: {
          model: 'gemini-2.5-flash',
          default_endpoint: 10,
          background_endpoint: null,
          issues: [],
        },
        grounding: {
          model: 'gemini-2.5-flash',
          default_endpoint: 8,
          background_endpoint: null,
          issues: [],
        },
        image_gen: {
          model: 'gemini-3-pro-image',
          default_endpoint: 8,
          background_endpoint: null,
          issues: ['background_endpoint_not_configured'],
        },
      },
    },
    providers: [
      { id: 'gemini', display_name: 'Google Gemini', execution_type: 'direct_api', requires_endpoint_api_key: true },
      { id: 'vertex', display_name: 'Vertex AI', execution_type: 'direct_api', requires_endpoint_api_key: false },
      { id: 'deepseek', display_name: 'DeepSeek', execution_type: 'direct_api', requires_endpoint_api_key: true },
    ],
  };
}

describe('#149 Model & Run Lanes UI & PUT Rules', () => {
  let activeRoutes: MockRoute[] = [];

  const installFetch = () => {
    globalThis.fetch = vi.fn().mockImplementation((req: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
      const method = (
        init?.method ?? (typeof req === 'object' && 'method' in req ? req.method : 'GET')
      ).toUpperCase();
      for (let i = activeRoutes.length - 1; i >= 0; i--) {
        const route = activeRoutes[i];
        const matchesUrl =
          typeof route.test === 'string' ? urlStr.includes(route.test) : route.test.test(urlStr);
        const matchesMethod = !route.method || route.method.toUpperCase() === method;
        if (matchesUrl && matchesMethod) {
          return route.handler(new URL(urlStr, 'http://localhost'), init);
        }
      }
      return jsonResponse({ detail: 'Not Found' }, { status: 404 });
    }) as unknown as typeof fetch;
  };

  beforeEach(() => {
    unmockFetch();
    ensureTestLocalStorage();
    localStorage.clear();
    activeRoutes = [
      { test: '/api/core/conversations/', handler: () => jsonResponse([]) },
      { test: '/api/core/model-catalog/', handler: () => jsonResponse(buildElevenMainCatalog()) },
    ];
    installFetch();
  });

  afterEach(() => {
    cleanup();
    unmockFetch();
  });

  it('renders 11 main models in compact table with Endpoint · alias, ADC placeholder, 跟随前台, auto shadow, and backend issues[] truth', async () => {
    renderApp(['/settings/models']);

    const table = await screen.findByRole('table', { name: '主模型运行线路' });
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((th) => th.textContent?.trim());
    expect(headers).toEqual(['主模型', '前台对话', '本体后台', '影子事务', '状态', '操作']);

    const rows = within(table).getAllByRole('row');
    // 1 header row + 11 main model rows
    expect(rows).toHaveLength(12);

    // Row 1 (gemini-4-neon): Endpoint · alias, background_endpoint=null => 跟随前台, explicit shadow, issues=[] => 正常
    const neonCells = within(rows[1]).getAllByRole('cell');
    expect(neonCells[0]).toHaveTextContent('gemini-4-neon');
    expect(neonCells[1]).toHaveTextContent('Lethia-main · gem-paied-lethia');
    expect(neonCells[2]).toHaveTextContent('跟随前台');
    expect(neonCells[3]).toHaveTextContent('gemini-2.5-flash');
    expect(neonCells[3]).toHaveTextContent('Lethia-main · gem-paied-lethia');
    expect(neonCells[4]).toHaveTextContent('正常');

    // Row 2 (gemini-4-argon): keyless Vertex ADC displays explicit non-empty placeholder, no raw key
    const argonCells = within(rows[2]).getAllByRole('cell');
    expect(argonCells[1]).toHaveTextContent('Vertex · 本机 ADC');
    expect(argonCells[3]).toHaveTextContent('Vertex · 本机 ADC');

    // Row 3 (gemini-3.1-pro): explicit background endpoint Rigel-proj · gem-bg
    const proCells = within(rows[3]).getAllByRole('cell');
    expect(proCells[1]).toHaveTextContent('Alicia-main · gem-paied-alicia');
    expect(proCells[2]).toHaveTextContent('Rigel-proj · gem-bg');

    // Row 4 (gemini-4-carbon): backend issues[] rendered as readable Chinese badges
    const carbonCells = within(rows[4]).getAllByRole('cell');
    expect(carbonCells[4]).toHaveTextContent('本体后台端点已禁用');
    expect(carbonCells[4]).toHaveTextContent('影子模型不支持函数调用 (FC)');
    expect(carbonCells[4]).not.toHaveTextContent('正常');

    // Row 8 (deepseek-v4-pro): auto shadow follows gsa.background_endpoint (DS后台)
    const dsProCells = within(rows[8]).getAllByRole('cell');
    expect(dsProCells[2]).toHaveTextContent('DS后台 · ds-bg');
    expect(dsProCells[3]).toHaveTextContent('自动 · 通用子代理（deepseek-v4-flash@DS后台）');

    // Row 11 (glm-4.7): unbound direct endpoint has non-empty placeholder, AND Status column strictly trusts backend issues=[] => 正常
    const glmCells = within(rows[11]).getAllByRole('cell');
    expect(glmCells[1]).toHaveTextContent('Unbound-Gemini · 未绑定密钥');
    expect(glmCells[4]).toHaveTextContent('正常');

    // No raw API key leaked anywhere
    expect(document.body.textContent).not.toMatch(/sk-[a-zA-Z0-9]{10,}/);
  });

  it('auto shadow falls back to gsa.default_endpoint when gsa.background_endpoint is null', async () => {
    const catalog = buildElevenMainCatalog();
    catalog.roles.support.general_sub_agent.background_endpoint = null;
    activeRoutes.push({
      test: '/api/core/model-catalog/',
      handler: () => jsonResponse(catalog),
    });

    renderApp(['/settings/models']);
    const table = await screen.findByRole('table', { name: '主模型运行线路' });
    const rows = within(table).getAllByRole('row');
    const dsProCells = within(rows[8]).getAllByRole('cell');
    expect(dsProCells[3]).toHaveTextContent('自动 · 通用子代理（deepseek-v4-flash@DeepSeek 官方）');
  });

  it('opens drawer by clicking main row, filters shadow candidates by shadow endpoint compatible_endpoint_ids, and enforces required shadow endpoint', async () => {
    renderApp(['/settings/models']);
    const table = await screen.findByRole('table', { name: '主模型运行线路' });
    const rows = within(table).getAllByRole('row');

    // Click row 1 (gemini-4-neon) directly
    fireEvent.click(rows[1]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/编辑运行线路 · gemini-4-neon/)).toBeInTheDocument();

    // Background endpoint first option is 跟随前台
    const bgSelect = within(dialog).getByLabelText('本体后台端点') as HTMLSelectElement;
    expect(bgSelect.options[0].value).toBe('');
    expect(bgSelect.options[0].textContent).toContain('跟随前台');

    // Shadow model first option is 自动
    const shadowSelect = within(dialog).getByLabelText('影子模型') as HTMLSelectElement;
    expect(shadowSelect.options[0].value).toBe('');
    expect(shadowSelect.options[0].textContent).toContain('自动 · 通用子代理');

    // Current shadow endpoint is 10 (Lethia-main, Gemini) -> shadow model options only include FC models compatible with endpoint 10
    const shadowOptsEp10 = Array.from(shadowSelect.options).map((o) => o.value);
    expect(shadowOptsEp10).toContain('gemini-2.5-flash');
    expect(shadowOptsEp10).not.toContain('gemini-no-fc'); // missing fc
    expect(shadowOptsEp10).not.toContain('deepseek-v4-flash'); // incompatible with ep 10

    // Switch shadow endpoint cross-provider to 9 (DS后台, DeepSeek) -> shadow model candidates filter to DeepSeek FC models!
    const shadowEpSelect = within(dialog).getByLabelText('影子事务端点 *') as HTMLSelectElement;
    fireEvent.change(shadowEpSelect, { target: { value: '9' } });

    const shadowOptsEp9 = Array.from(shadowSelect.options).map((o) => o.value);
    expect(shadowOptsEp9).toEqual([
      '',
      'deepseek-v4-pro',
      'deepseek-v4-flash',
      'deepseek-v4-flash-vision-exp',
    ]);
    expect(shadowOptsEp9).not.toContain('gemini-2.5-flash');

    // Clear shadow endpoint while explicit shadow is selected -> blocks apply with required error
    fireEvent.change(shadowEpSelect, { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' }));
    expect(
      await within(dialog).findByText(/指定显式影子模型时，影子事务端点为必填项/),
    ).toBeInTheDocument();

    // Re-select shadow endpoint 9, pick deepseek-v4-flash, apply -> table updates
    fireEvent.change(shadowEpSelect, { target: { value: '9' } });
    fireEvent.change(shadowSelect, { target: { value: 'deepseek-v4-flash' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const updatedNeonCells = within(within(table).getAllByRole('row')[1]).getAllByRole('cell');
    expect(updatedNeonCells[3]).toHaveTextContent('deepseek-v4-flash');
    expect(updatedNeonCells[3]).toHaveTextContent('DS后台 · ds-bg');
  });

  describe('#191 subscription Runtime as identity background', () => {
    const AGY = 21;
    const PI = 22;

    function runtimeCatalog(piAdmitted: boolean): ModelCatalog {
      const catalog = buildElevenMainCatalog();
      const runtime = (id: number, provider: string, admitted: boolean) => ({
        id,
        name: `${provider}-sub`,
        provider,
        api_key_alias: null,
        execution_type: 'managed_runtime',
        execution_adapter: 'subscription_runtime',
        payload_format: 'runtime',
        cache_transport: 'runtime_managed',
        attachment_transports: [],
        supports_identity_background: admitted,
        configured: true,
        enabled: true,
      });
      catalog.endpoints.push(runtime(AGY, 'antigravity', true), runtime(PI, 'pi', piAdmitted));
      for (const model of catalog.models) {
        if (model.name === 'gemini-4-neon') model.compatible_endpoint_ids.push(AGY, PI);
      }
      catalog.roles.main.forEach((row) => { row.issues = []; row.background_endpoint = null; });
      catalog.roles.main[10].default_endpoint = 10; // row 11 is deliberately invalid in the base fixture
      return catalog;
    }

    async function openRow(position: number) {
      fireEvent.click(await screen.findByRole('button', { name: `编辑角色 #${position}` }));
      return screen.findByRole('dialog');
    }
    const optionValues = (select: HTMLElement) =>
      Array.from((select as HTMLSelectElement).options).map((option) => option.value);

    it('offers only the admitted endpoint for background, never for shadow, and saves it', async () => {
      const catalog = runtimeCatalog(false);
      let putBody: RoleConfigPayload | null = null;
      activeRoutes.push(
        { test: '/api/core/model-catalog/', handler: () => jsonResponse(catalog) },
        {
          test: '/api/core/config/roles/',
          method: 'PUT',
          handler: async (_url, init) => {
            putBody = JSON.parse(String(init?.body)) as RoleConfigPayload;
            return jsonResponse(catalog.roles);
          },
        },
      );
      renderApp(['/settings/models']);

      const dialog = await openRow(1);
      const background = within(dialog).getByLabelText('本体后台端点');
      expect(optionValues(background)).toEqual(['', '1', '8', '11', String(AGY)]);
      expect(optionValues(within(dialog).getByLabelText('影子事务端点 *'))).not.toContain(String(AGY));

      fireEvent.change(background, { target: { value: String(AGY) } });
      fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
      await waitFor(() => expect(putBody).not.toBeNull());
      expect(putBody!.main[0].background_endpoint).toBe(AGY);
    });

    it('drops the Runtime background when the new model cannot run on it', async () => {
      const catalog = runtimeCatalog(false);
      catalog.roles.main = [{ ...catalog.roles.main[0], background_endpoint: AGY }];
      activeRoutes.push({ test: '/api/core/model-catalog/', handler: () => jsonResponse(catalog) });
      renderApp(['/settings/models']);

      const dialog = await openRow(1);
      const background = within(dialog).getByLabelText('本体后台端点') as HTMLSelectElement;
      expect(background.value).toBe(String(AGY));
      fireEvent.change(within(dialog).getByLabelText('基础模型'), { target: { value: 'gemini-4-carbon' } });
      expect(background.value).toBe('');
      expect(within(dialog).queryByText(/当前本体后台端点已不可用/)).toBeNull();
      expect(optionValues(background)).not.toContain(String(AGY));
    });

    it('#192: offers compatible Runtime endpoints for the foreground and saves one', async () => {
      const catalog = runtimeCatalog(true);
      let putBody: RoleConfigPayload | null = null;
      activeRoutes.push(
        { test: '/api/core/model-catalog/', handler: () => jsonResponse(catalog) },
        {
          test: '/api/core/config/roles/',
          method: 'PUT',
          handler: async (_url, init) => {
            putBody = JSON.parse(String(init?.body)) as RoleConfigPayload;
            return jsonResponse(catalog.roles);
          },
        },
      );
      renderApp(['/settings/models']);

      const dialog = await openRow(1);
      const foreground = within(dialog).getByLabelText('前台对话端点') as HTMLSelectElement;
      expect(optionValues(foreground)).toEqual(expect.arrayContaining([String(AGY), String(PI)]));
      fireEvent.change(foreground, { target: { value: String(AGY) } });
      fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
      await waitFor(() => expect(putBody).not.toBeNull());
      expect(putBody!.main[0].default_endpoint).toBe(AGY);
    });

    it('#192: a model that cannot run on the Runtime foreground falls back to a direct endpoint', async () => {
      const catalog = runtimeCatalog(true);
      catalog.roles.main = [{ ...catalog.roles.main[0], default_endpoint: AGY }];
      activeRoutes.push({ test: '/api/core/model-catalog/', handler: () => jsonResponse(catalog) });
      renderApp(['/settings/models']);

      const dialog = await openRow(1);
      const foreground = within(dialog).getByLabelText('前台对话端点') as HTMLSelectElement;
      expect(foreground.value).toBe(String(AGY));
      fireEvent.change(within(dialog).getByLabelText('基础模型'), { target: { value: 'gemini-4-carbon' } });
      expect(optionValues(foreground)).not.toContain(String(AGY));
      expect(catalog.endpoints.find((ep) => String(ep.id) === foreground.value)?.execution_type).toBe('direct_api');
    });

    it('#192: automatic picks take a direct endpoint before a Runtime one', () => {
      const catalog = runtimeCatalog(true);
      catalog.endpoints.reverse(); // Runtime rows first in the catalog
      const eligible = getEligibleForegroundEndpoints('gemini-4-neon', catalog.models, catalog.endpoints);
      expect(eligible[0].execution_type).toBe('direct_api');
      expect(eligible.slice(-2).map((ep) => ep.execution_type)).toEqual(['managed_runtime', 'managed_runtime']);
    });

    it('offers Pi as soon as the catalog admits it', async () => {
      activeRoutes.push({ test: '/api/core/model-catalog/', handler: () => jsonResponse(runtimeCatalog(true)) });
      renderApp(['/settings/models']);

      const background = within(await openRow(1)).getByLabelText('本体后台端点');
      expect(optionValues(background)).toContain(String(PI));
    });
  });

  it('support roles show optional background endpoint (跟随前台 when null) and live-update auto shadow summary when gsa background changes', async () => {
    let putBody: RoleConfigPayload | null = null;
    activeRoutes.push({
      test: '/api/core/config/roles/',
      method: 'PUT',
      handler: async (_url, init) => {
        putBody = JSON.parse(String(init?.body)) as RoleConfigPayload;
        const catalog = buildElevenMainCatalog();
        catalog.roles.support.general_sub_agent.background_endpoint = null;
        return jsonResponse(catalog.roles);
      },
    });

    renderApp(['/settings/models']);
    await screen.findByText('系统专职角色 (Support Roles)');

    // vision_helper has background_endpoint=null -> displays 跟随前台
    const visionCard = screen.getByText(/视觉解析 \(Vision Helper\)/).closest('.settings-role-card') as HTMLElement;
    expect(within(visionCard).getByText('跟随前台')).toBeInTheDocument();

    // image_gen displays backend issue badge
    const imageCard = screen.getByText(/图像生成 \(Image Gen\)/).closest('.settings-role-card') as HTMLElement;
    expect(within(imageCard).getByText('本体后台端点未配置完整')).toBeInTheDocument();

    // Expand general_sub_agent background endpoint and switch from DS后台 (9) to 跟随前台 ("")
    const gsaCard = screen.getByText(/通用子代理 \(General Sub-Task\)/).closest('.settings-role-card') as HTMLElement;
    const gsaBgSummary = gsaCard.querySelector('.settings-support-bg-summary') as HTMLElement;
    expect(within(gsaBgSummary).getByText('DS后台 · ds-bg')).toBeInTheDocument();
    fireEvent.click(within(gsaCard).getByRole('button', { name: '配置后台端点' }));

    const gsaBgSelect = within(gsaCard).getByLabelText('后台端点（可选）') as HTMLSelectElement;
    expect(gsaBgSelect.value).toBe('9');
    fireEvent.change(gsaBgSelect, { target: { value: '' } });

    // Auto shadow cell in main table updates live to gsa.default_endpoint (DeepSeek 官方)
    const table = screen.getByRole('table', { name: '主模型运行线路' });
    const dsProCells = within(within(table).getAllByRole('row')[8]).getAllByRole('cell');
    expect(dsProCells[3]).toHaveTextContent('自动 · 通用子代理（deepseek-v4-flash@DeepSeek 官方）');

    // Fix glm-4.7 unbound default_endpoint so save passes client-side foreground check
    // (or use a clean catalog in PUT test; here let's save by fixing row 11 first)
    fireEvent.click(screen.getByRole('button', { name: '编辑角色 #11' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('前台对话端点'), { target: { value: '10' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' }));

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody!.support.general_sub_agent.background_endpoint).toBeNull();
    // Read-only issues must never be written back
    expect(putBody!.support.image_gen).not.toHaveProperty('issues');
  });

  it('PUT via UI follows ReactSheet §3.7: omits unchanged shadow, clears shadow to auto, sends paired new shadow+endpoint, strips issues', async () => {
    const cleanCatalog = buildElevenMainCatalog();
    // Make row 11 valid so we can save directly
    cleanCatalog.roles.main[10].default_endpoint = 10;
    let putBody: RoleConfigPayload | null = null;
    activeRoutes.push(
      { test: '/api/core/model-catalog/', handler: () => jsonResponse(cleanCatalog) },
      {
        test: '/api/core/config/roles/',
        method: 'PUT',
        handler: async (_url, init) => {
          putBody = JSON.parse(String(init?.body)) as RoleConfigPayload;
          return jsonResponse(cleanCatalog.roles);
        },
      },
    );

    renderApp(['/settings/models']);
    await screen.findByRole('table', { name: '主模型运行线路' });

    // Row 1 (gemini-4-neon): change background to 8 (Rigel-proj), clear shadow to auto (Rule 3)
    fireEvent.click(screen.getByRole('button', { name: '编辑角色 #1' }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('本体后台端点'), { target: { value: '8' } });
    fireEvent.change(within(dialog).getByLabelText('影子模型'), { target: { value: '' } });
    // Shadow endpoint hides when auto
    expect(within(dialog).queryByLabelText('影子事务端点 *')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' }));

    // Row 8 (deepseek-v4-pro, was auto): assign explicit shadow deepseek-v4-flash @ DS后台 (9) (Rule 4)
    fireEvent.click(screen.getByRole('button', { name: '编辑角色 #8' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('影子模型'), { target: { value: 'deepseek-v4-flash' } });
    const shadowEp = await within(dialog).findByLabelText('影子事务端点 *');
    fireEvent.change(shadowEp, { target: { value: '9' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '应用修改' }));

    // Save whole packet
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(putBody).not.toBeNull());

    const neon = putBody!.main.find((r) => r.model === 'gemini-4-neon')!;
    const argon = putBody!.main.find((r) => r.model === 'gemini-4-argon')!;
    const dsPro = putBody!.main.find((r) => r.model === 'deepseek-v4-pro')!;

    // Row 1 (Rule 3: cleared shadow -> null pair, background updated)
    expect(neon.background_endpoint).toBe(8);
    expect(neon.style_shadow).toBeNull();
    expect(neon.style_shadow_endpoint).toBeNull();
    expect(neon).not.toHaveProperty('issues');

    // Row 2 (Rule 1: untouched shadow & background -> omitted!)
    expect(argon).not.toHaveProperty('style_shadow');
    expect(argon).not.toHaveProperty('style_shadow_endpoint');
    expect(argon).not.toHaveProperty('background_endpoint');
    expect(argon).not.toHaveProperty('issues');

    // Row 8 (Rule 4: explicit shadow set -> both model and non-null endpoint sent!)
    expect(dsPro.style_shadow).toBe('deepseek-v4-flash');
    expect(dsPro.style_shadow_endpoint).toBe(9);
    expect(dsPro).not.toHaveProperty('issues');

    // No row anywhere contains read-only issues
    for (const row of putBody!.main) {
      expect(row).not.toHaveProperty('issues');
    }
    for (const key of ['general_sub_agent', 'vision_helper', 'grounding', 'image_gen'] as const) {
      expect(putBody!.support[key]).not.toHaveProperty('issues');
    }
  });

  describe('ReactSheet §3.7 PUT serialization rules (unit)', () => {
    const baseSupport: RoleConfigPayload['support'] = {
      general_sub_agent: { model: 'deepseek-v4-flash', default_endpoint: 2, background_endpoint: 9, issues: ['background_endpoint_disabled'] },
      vision_helper: { model: 'gemini-2.5-flash', default_endpoint: 10, background_endpoint: null, issues: [] },
      grounding: { model: 'gemini-2.5-flash', default_endpoint: 8, background_endpoint: null, issues: [] },
      image_gen: { model: 'gemini-3-pro-image', default_endpoint: 8, background_endpoint: null, issues: [] },
    };

    it('Rule 1: omits both shadow fields when shadow is unchanged or newly added as auto', () => {
      const baseline: RoleConfigPayload = {
        main: [
          {
            model: 'gemini-4-neon',
            default_endpoint: 10,
            background_endpoint: 8,
            style_shadow: 'gemini-2.5-flash',
            style_shadow_endpoint: 8,
            position: 0,
            issues: ['shadow_model_disabled'],
          },
        ],
        support: baseSupport,
      };
      const draft: RoleConfigPayload = {
        main: [
          { ...baseline.main[0] },
          {
            model: 'deepseek-v4-pro',
            default_endpoint: 2,
            background_endpoint: null,
            style_shadow: null,
            style_shadow_endpoint: null,
            position: 1,
            issues: [],
          },
        ],
        support: baseSupport,
      };

      const built = buildRoleConfigPutPayload(draft, baseline);
      expect(built.main[0]).not.toHaveProperty('style_shadow');
      expect(built.main[0]).not.toHaveProperty('style_shadow_endpoint');
      expect(built.main[0]).not.toHaveProperty('issues');
      expect(built.main[1]).not.toHaveProperty('style_shadow');
      expect(built.main[1]).not.toHaveProperty('style_shadow_endpoint');
    });

    it('Rule 2: preserves style_shadow-only idempotent payload when style_shadow_endpoint is omitted', () => {
      const body = serializeRoleConfigPutBody({
        main: [
          {
            model: 'gemini-4-neon',
            default_endpoint: 10,
            style_shadow: 'gemini-2.5-flash',
            position: 0,
            issues: ['shadow_model_disabled'],
          },
        ],
        support: baseSupport,
      });
      expect(body.main[0].style_shadow).toBe('gemini-2.5-flash');
      expect(body.main[0]).not.toHaveProperty('style_shadow_endpoint');
      expect(body.main[0]).not.toHaveProperty('issues');
    });

    it('Rule 3: clearing shadow emits null pair and rejects non-null style_shadow_endpoint', () => {
      const cleared = serializeRoleConfigPutBody({
        main: [
          {
            model: 'gemini-4-neon',
            default_endpoint: 10,
            style_shadow: null,
            position: 0,
          },
        ],
        support: baseSupport,
      });
      expect(cleared.main[0].style_shadow).toBeNull();
      expect(cleared.main[0].style_shadow_endpoint).toBeNull();

      expect(() =>
        serializeRoleConfigPutBody({
          main: [
            {
              model: 'gemini-4-neon',
              default_endpoint: 10,
              style_shadow: null,
              style_shadow_endpoint: 8,
              position: 0,
            },
          ],
          support: baseSupport,
        }),
      ).toThrow(AppApiError);
    });

    it('Rule 4: explicit shadow with null style_shadow_endpoint is rejected; non-null pair succeeds', () => {
      expect(() =>
        serializeRoleConfigPutBody({
          main: [
            {
              model: 'gemini-4-neon',
              default_endpoint: 10,
              style_shadow: 'gemini-2.5-flash',
              style_shadow_endpoint: null,
              position: 0,
            },
          ],
          support: baseSupport,
        }),
      ).toThrow(AppApiError);

      const valid = serializeRoleConfigPutBody({
        main: [
          {
            model: 'gemini-4-neon',
            default_endpoint: 10,
            style_shadow: 'gemini-2.5-flash',
            style_shadow_endpoint: 8,
            position: 0,
          },
        ],
        support: baseSupport,
      });
      expect(valid.main[0].style_shadow).toBe('gemini-2.5-flash');
      expect(valid.main[0].style_shadow_endpoint).toBe(8);
    });

    it('Rule 5: providing style_shadow_endpoint without style_shadow is rejected; endpoint-only change in UI builder emits both', () => {
      expect(() =>
        serializeRoleConfigPutBody({
          main: [
            {
              model: 'gemini-4-neon',
              default_endpoint: 10,
              style_shadow_endpoint: 8,
              position: 0,
            },
          ],
          support: baseSupport,
        }),
      ).toThrow(AppApiError);

      const baseline: RoleConfigPayload = {
        main: [
          {
            model: 'gemini-4-neon',
            default_endpoint: 10,
            background_endpoint: null,
            style_shadow: 'gemini-2.5-flash',
            style_shadow_endpoint: 10,
            position: 0,
          },
        ],
        support: baseSupport,
      };
      const draft: RoleConfigPayload = {
        main: [
          {
            ...baseline.main[0],
            style_shadow_endpoint: 8, // only shadow endpoint changed
          },
        ],
        support: baseSupport,
      };
      const built = buildRoleConfigPutPayload(draft, baseline);
      expect(built.main[0].style_shadow).toBe('gemini-2.5-flash');
      expect(built.main[0].style_shadow_endpoint).toBe(8);
    });

    it('normalizes background_endpoint === default_endpoint to null and never transmits issues over wire', async () => {
      let sentBody: unknown = null;
      activeRoutes.push({
        test: '/api/core/config/roles/',
        method: 'PUT',
        handler: async (_url, init) => {
          sentBody = JSON.parse(String(init?.body));
          return jsonResponse(sentBody);
        },
      });

      await putRoleConfig({
        main: [
          {
            model: 'gemini-4-neon',
            default_endpoint: 10,
            background_endpoint: 10, // equals default_endpoint -> normalized to null
            position: 0,
            issues: ['background_endpoint_disabled'],
          },
        ],
        support: {
          ...baseSupport,
          general_sub_agent: {
            model: 'deepseek-v4-flash',
            default_endpoint: 2,
            background_endpoint: 2, // equals default_endpoint -> normalized to null
            issues: ['background_endpoint_disabled'],
          },
        },
      });

      const parsed = sentBody as RoleConfigPayload;
      expect(parsed.main[0].background_endpoint).toBeNull();
      expect(parsed.main[0]).not.toHaveProperty('issues');
      expect(parsed.support.general_sub_agent.background_endpoint).toBeNull();
      expect(parsed.support.general_sub_agent).not.toHaveProperty('issues');
    });
  });
});
