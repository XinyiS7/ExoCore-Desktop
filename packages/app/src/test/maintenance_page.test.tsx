import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { computePromptDiffLines } from '../lib/lineDiff';
import { installFetch, jsonResponse, renderApp, unmockFetch, type MockRoute } from './helpers';

afterEach(() => {
  unmockFetch();
});

const PRESET_G045 = {
  id: 1,
  name: 'Alessandro',
  description: 'G045 main mind',
  agent_type: 'g045',
  default_model: 'gemini-4-argon',
  system_prompt: 'Stay sharp.',
  is_visible: true,
};

const PRESET_STANDARD = {
  id: 5,
  name: 'Ecki',
  description: 'Standard helper',
  agent_type: 'standard',
  default_model: 'deepseek-v4-flash',
  system_prompt: 'Be brief.',
  is_visible: true,
};

const EVENT_LIST_ITEM_1 = {
  run_id: 'a1b2c3d4',
  preset_id: 1,
  mode: 'ordinary',
  status: 'succeeded',
  note_status: 'written',
  molt_note: '今晚把旧锚点整理了一遍，顺手更新了近期画像。',
  operation_counts: {
    Register: { edit: 1, archive: 1 },
    recent_alicia: { edit: 1 },
  },
  started_at: '2026-12-03T02:00:00+00:00',
  completed_at: '2026-12-03T02:20:00+00:00',
};

const EVENT_LIST_ITEM_2 = {
  run_id: '0f1e2d3c',
  preset_id: 1,
  mode: 'deep',
  status: 'failed',
  note_status: 'missing',
  molt_note: '',
  operation_counts: {},
  started_at: '2026-12-02T02:00:00+00:00',
  completed_at: '2026-12-02T02:05:00+00:00',
};

const EVENT_DETAIL_1 = {
  ...EVENT_LIST_ITEM_1,
  curation_window_start: '2026-12-02T02:00:00+00:00',
  window_end: '2026-12-03T02:00:00+00:00',
  error_summary: '',
  register_before: [
    { id: 10, content: '旧长期锚点', modified_at: '2026-11-20T00:00:00+00:00' },
    { id: 42, content: '准备归档的锚点', modified_at: '2026-11-10T00:00:00+00:00' },
  ],
  register_after: [
    { id: 10, content: '更新后的长期锚点', modified_at: '2026-12-03T02:05:00+00:00' },
  ],
  diff_records: [
    {
      seq: 0,
      phase: 'phase1',
      table: 'MemoryPlasmid',
      target: null,
      action: 'edit',
      id: 77,
      before: { content: '原质粒第一行\n原质粒第二行', scope: 'global', tags: ['old'] },
      after: { content: '原质粒第一行\n新质粒第二行', scope: 'global', tags: ['old', 'new'] },
      at: '2026-12-03T02:04:00+00:00',
    },
    {
      seq: 1,
      phase: 'branch1',
      table: 'Register',
      target: null,
      action: 'edit',
      id: 10,
      before: { content: '旧长期锚点', lifespan: 'long', modified_at: '2026-11-20T00:00:00+00:00' },
      after: { content: '更新后的长期锚点', lifespan: 'long', modified_at: '2026-12-03T02:05:00+00:00' },
      at: '2026-12-03T02:05:00+00:00',
    },
    {
      seq: 2,
      phase: 'branch2',
      table: 'recent_alicia',
      target: 'CacheContext/20_recent_alicia.md',
      action: 'edit',
      id: null,
      before: { text: '行一\n旧画像' },
      after: { text: '行一\n新画像' },
      at: '2026-12-03T02:10:00+00:00',
    },
    {
      seq: 3,
      phase: 'archive',
      table: 'Register',
      target: null,
      action: 'archive',
      id: 42,
      before: { content: '准备归档的锚点', lifespan: 'long', modified_at: '2026-11-10T00:00:00+00:00' },
      after: { content: '准备归档的锚点', lifespan: 'archived', modified_at: '2026-11-10T00:00:00+00:00' },
      at: '2026-12-03T02:15:00+00:00',
    },
  ],
};

const ARCHIVED_ITEM_42 = {
  id: 42,
  content: '准备归档的锚点',
  last_modified_at: '2026-11-10T00:00:00+00:00',
};

function baseMaintenanceRoutes(extra: MockRoute[] = []): MockRoute[] {
  return [
    ...extra,
    { test: '/api/agents/presets/', handler: () => jsonResponse([PRESET_G045, PRESET_STANDARD]) },
    { test: '/api/agents/presets/1/', handler: () => jsonResponse(PRESET_G045) },
    { test: '/api/agents/presets/5/', handler: () => jsonResponse(PRESET_STANDARD) },
    { test: '/api/agents/conversations/', handler: () => jsonResponse([]) },
    { test: '/api/memory/plasmids/', handler: () => jsonResponse([]) },
    {
      test: '/api/agents/maintenance/events/',
      handler: () =>
        jsonResponse({
          events: [EVENT_LIST_ITEM_1, EVENT_LIST_ITEM_2],
          total_count: 2,
          has_more: false,
        }),
    },
    {
      test: '/api/agents/maintenance/events/a1b2c3d4/',
      handler: () => jsonResponse(EVENT_DETAIL_1),
    },
    {
      test: '/api/agents/registers/archived/',
      handler: () => jsonResponse({ registers: [ARCHIVED_ITEM_42] }),
    },
  ];
}

describe('shared lineDiff helper', () => {
  it('computes same/removed/added lines cleanly', () => {
    const lines = computePromptDiffLines('a\nb', 'a\nc');
    expect(lines).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'added', text: 'c' },
    ]);
  });
});

describe('G045 AgentProfilePage maintenance entry & preview (#145)', () => {
  it('renders 自检手记 link beside Heartbeat Ledger and shows recent Molt Note preview for G045', async () => {
    installFetch(baseMaintenanceRoutes());
    renderApp(['/agents/1']);

    const heartbeatLink = await screen.findByRole('link', { name: 'Heartbeat Ledger' });
    const maintenanceLink = screen.getByRole('link', { name: '自检手记' });
    expect(heartbeatLink).toHaveAttribute('href', '/agents/1/heartbeat');
    expect(maintenanceLink).toHaveAttribute('href', '/agents/1/maintenance');

    await screen.findByText('今晚把旧锚点整理了一遍，顺手更新了近期画像。');
    const detailLink = screen.getByRole('link', { name: '阅读完整手记与变更' });
    expect(detailLink).toHaveAttribute('href', '/agents/1/maintenance?run=a1b2c3d4');

    fireEvent.click(detailLink);
    expect(await screen.findByRole('region', { name: '自检记录详情' })).toBeTruthy();
    expect(await screen.findByText('run #a1b2c3d4')).toBeTruthy();
  });

  it('hides maintenance entry/preview and issues no maintenance requests for non-G045 presets', async () => {
    const { calls } = installFetch(baseMaintenanceRoutes());
    renderApp(['/agents/5']);

    await screen.findByText('Be brief.');
    expect(screen.queryByRole('link', { name: '自检手记' })).toBeNull();
    expect(screen.queryByText('最近自检手记')).toBeNull();
    expect(calls.some((c) => c.url.pathname.includes('/api/agents/maintenance/'))).toBe(false);
  });
});

describe('AgentMaintenancePage list, ?run= URL selection, diff rendering & guards (#145)', () => {
  it('renders list, selects detail via click and renders phase-grouped diffs + register counts', async () => {
    installFetch(baseMaintenanceRoutes());
    renderApp(['/agents/1/maintenance']);

    const list = await screen.findByRole('list', { name: '自检事件记录列表' });
    expect(within(list).getAllByRole('button')).toHaveLength(2);
    expect(within(list).getByText('手记已成')).toBeTruthy();
    expect(within(list).getByText('未成手记')).toBeTruthy();
    expect(within(list).getByText('Register edit×1 / archive×1')).toBeTruthy();

    fireEvent.click(within(list).getAllByRole('button')[0]);

    const detail = await screen.findByRole('region', { name: '自检记录详情' });
    expect(await within(detail).findByText('前 2 条 → 后 1 条')).toBeTruthy();
    expect(within(detail).getByText('今晚把旧锚点整理了一遍，顺手更新了近期画像。')).toBeTruthy();

    // Phase-grouped sections appear in canonical order
    const phaseNodes = Array.from(detail.querySelectorAll<HTMLElement>('.maintenance-phase-group'));
    expect(phaseNodes.map((node) => node.dataset.phase)).toEqual([
      'phase1',
      'branch1',
      'branch2',
      'archive',
    ]);

    // Red/green line diff for content and recent_alicia text
    const plasmidDiff = within(detail).getByLabelText('MemoryPlasmid #77 文本变更对比');
    expect(plasmidDiff.querySelector('.maintenance-diff-line--removed')).toHaveTextContent('原质粒第二行');
    expect(plasmidDiff.querySelector('.maintenance-diff-line--added')).toHaveTextContent('新质粒第二行');

    const aliciaDiff = within(detail).getByLabelText(
      'recent_alicia CacheContext/20_recent_alicia.md 文本变更对比',
    );
    expect(aliciaDiff.querySelector('.maintenance-diff-line--removed')).toHaveTextContent('旧画像');
    expect(aliciaDiff.querySelector('.maintenance-diff-line--added')).toHaveTextContent('新画像');

    // Non-content fields shown side-by-side
    const otherFieldTables = within(detail).getAllByLabelText('其他字段前后对比');
    expect(otherFieldTables.length).toBeGreaterThanOrEqual(2);
    expect(within(detail).getByText('old, new')).toBeTruthy();
  });

  it('loads detail directly from ?run=<run_id> and rejects malformed ?run= without issuing detail request', async () => {
    const { calls } = installFetch(baseMaintenanceRoutes());
    renderApp(['/agents/1/maintenance?run=NOT-HEX']);

    expect(await screen.findByRole('region', { name: '无效的自检记录' })).toBeTruthy();
    expect(screen.getByText('run 参数无效')).toBeTruthy();
    expect(calls.some((c) => c.url.pathname.includes('NOT-HEX'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '无效的自检记录' })).toBeNull());
  });

  it('shows 404 state for missing run_id and blocks non-G045 presets', async () => {
    installFetch(
      baseMaintenanceRoutes([
        {
          test: '/api/agents/maintenance/events/ffffffff/',
          handler: () => jsonResponse({ error: 'event not found', code: 'event_not_found' }, 404),
        },
      ]),
    );
    renderApp(['/agents/1/maintenance?run=ffffffff']);
    expect(await screen.findByText('自检记录不存在')).toBeTruthy();
  });

  it('blocks non-G045 preset on direct maintenance route visit', async () => {
    const { calls } = installFetch(baseMaintenanceRoutes());
    renderApp(['/agents/5/maintenance']);
    expect(await screen.findByText('该 Taxon 不支持自检手记')).toBeTruthy();
    expect(calls.some((c) => c.url.pathname.includes('/api/agents/maintenance/'))).toBe(false);
  });
});

describe('ArchivedRegisterPanel list, restore, invalidation & 404/409 errors (#145)', () => {
  it('renders 最后修改 label from last_modified_at, restores register, and invalidates archived + event queries', async () => {
    let archivedList = [ARCHIVED_ITEM_42];
    let archivedGets = 0;
    let eventListGets = 0;
    let eventDetailGets = 0;

    const { calls } = installFetch(
      baseMaintenanceRoutes([
        {
          test: '/api/agents/registers/archived/',
          handler: () => {
            archivedGets += 1;
            return jsonResponse({ registers: archivedList });
          },
        },
        {
          test: '/api/agents/maintenance/events/',
          handler: () => {
            eventListGets += 1;
            return jsonResponse({
              events: [EVENT_LIST_ITEM_1],
              total_count: 1,
              has_more: false,
            });
          },
        },
        {
          test: '/api/agents/maintenance/events/a1b2c3d4/',
          handler: () => {
            eventDetailGets += 1;
            return jsonResponse(EVENT_DETAIL_1);
          },
        },
        {
          test: '/api/agents/registers/42/restore/',
          method: 'POST',
          handler: () => {
            archivedList = [];
            return jsonResponse({
              id: 42,
              content: '准备归档的锚点',
              last_modified_at: '2026-12-03T13:30:00+00:00',
            });
          },
        },
      ]),
    );

    renderApp(['/agents/1/maintenance?run=a1b2c3d4']);

    const archivedSection = await screen.findByRole('list', { name: '归档锚点列表' });
    expect(within(archivedSection).getByText(/最后修改：/)).toBeTruthy();
    expect(within(archivedSection).getByText('准备归档的锚点')).toBeTruthy();

    await waitFor(() => {
      expect(archivedGets).toBeGreaterThanOrEqual(1);
      expect(eventListGets).toBeGreaterThanOrEqual(1);
      expect(eventDetailGets).toBeGreaterThanOrEqual(1);
    });
    const beforeArchived = archivedGets;
    const beforeEvents = eventListGets;
    const beforeDetail = eventDetailGets;

    fireEvent.click(within(archivedSection).getByRole('button', { name: '恢复锚点 #42' }));

    await screen.findByText('已将归档锚点 #42 恢复为长期 Register。');
    await screen.findByText('暂无归档锚点');

    const restoreCall = calls.find(
      (c) => c.url.pathname === '/api/agents/registers/42/restore/' && c.init?.method === 'POST',
    );
    expect(restoreCall).toBeTruthy();
    expect(restoreCall?.init?.body).toBeUndefined();

    await waitFor(() => {
      expect(archivedGets).toBeGreaterThan(beforeArchived);
      expect(eventListGets).toBeGreaterThan(beforeEvents);
      expect(eventDetailGets).toBeGreaterThan(beforeDetail);
    });
  });

  it('handles 409 not_archived and 404 register_not_found error envelopes and refreshes archived list', async () => {
    let archivedGets = 0;
    let attempt = 0;

    installFetch(
      baseMaintenanceRoutes([
        {
          test: '/api/agents/registers/archived/',
          handler: () => {
            archivedGets += 1;
            return jsonResponse({ registers: [ARCHIVED_ITEM_42] });
          },
        },
        {
          test: '/api/agents/registers/42/restore/',
          method: 'POST',
          handler: () => {
            attempt += 1;
            if (attempt === 1) {
              return jsonResponse({ error: 'register is not archived', code: 'not_archived' }, 409);
            }
            return jsonResponse(
              { error: 'register not found', code: 'register_not_found' },
              404,
            );
          },
        },
      ]),
    );

    renderApp(['/agents/1/maintenance']);

    const archivedSection = await screen.findByRole('list', { name: '归档锚点列表' });
    const restoreBtn = within(archivedSection).getByRole('button', { name: '恢复锚点 #42' });

    const before409 = archivedGets;
    fireEvent.click(restoreBtn);
    expect(await screen.findByText(/已不处于归档状态.*409/)).toBeTruthy();
    await waitFor(() => expect(archivedGets).toBeGreaterThan(before409));

    const before404 = archivedGets;
    fireEvent.click(restoreBtn);
    expect(await screen.findByText(/不存在或已被删除.*404/)).toBeTruthy();
    await waitFor(() => expect(archivedGets).toBeGreaterThan(before404));
  });
});
