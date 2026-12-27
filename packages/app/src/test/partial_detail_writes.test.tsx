import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { STAGING_REFRESH_MS } from '../features/chat/queries';
import { installRuntimeFetch, jsonResponse, renderApp, runtimeTestPreset, unmockFetch } from './helpers';
import { inlineState } from './inlineStateFixture';

/**
 * #176 — only a successful read of the whole detail unlocks sending. A mutation
 * that learns one field shows it, but a failed read stays failed.
 */

const ID = 60;
const DETAIL = `/api/agents/conversations/${ID}/`;
const CHAT = `/api/agents/chat/${ID}/`;
const UNREADABLE = /会话状态读取失败/;
const RUNNING = '后台回复进行中，结束后可继续发送';

const reload = (status: string) => ({
  id: 6,
  version: 1,
  status,
  reason: null,
  requested_by: 'Alicia',
  requested_at: '2026-12-02T20:15:00Z',
  created_at: '2026-12-02T20:15:00Z',
  cancelled_at: null,
  consumed_at: null,
  consumed_path: null,
  last_failure_code: null,
});

function startBackend(initial: Record<string, unknown>) {
  const server = {
    row: { thinking_level: 'low', session_reload: null, inline_state: inlineState(), ...initial } as Record<string, unknown>,
    /** Overrides the detail for a while; `null` = the normal answer. */
    detail: null as (() => Response | Promise<Response>) | null,
    detailNow: () =>
      jsonResponse({
        id: ID,
        name: `conv ${ID}`,
        created_at: '2026-09-01T10:00:00Z',
        frozen_project_ids: [],
        project: 0,
        project_name: null,
        agent_type: 'standard',
        agent_preset_id: 5,
        last_message_at: null,
        memory_injection_enabled: null,
        is_prime: false,
        ...server.row,
      }),
  };
  const { calls } = installRuntimeFetch([
    { test: '/api/agents/presets/', handler: () => jsonResponse([runtimeTestPreset(5)]) },
    { test: DETAIL, method: 'GET', handler: () => server.detail?.() ?? server.detailNow() },
    {
      test: DETAIL,
      method: 'PATCH',
      handler: (_url, init) => {
        server.row.thinking_level = (JSON.parse(String(init?.body)) as { thinking_level: string }).thinking_level;
        return jsonResponse({ id: ID, thinking_level: server.row.thinking_level });
      },
    },
    {
      test: `${DETAIL}session-reload/`,
      method: 'POST',
      handler: () => {
        server.row.session_reload = reload('pending');
        return jsonResponse({ reload: reload('pending'), created: true });
      },
    },
    {
      test: `${DETAIL}session-reload/`,
      method: 'DELETE',
      handler: () => {
        server.row.session_reload = null;
        return jsonResponse({ cancelled: reload('cancelled') });
      },
    },
    {
      test: `${DETAIL}theater-documents/`,
      handler: () => jsonResponse({ injected: false, total_chars: 0, limit: 15000, documents: [] }),
    },
    { test: CHAT, method: 'GET', handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }) },
  ]);
  return {
    server,
    posts: () => calls.filter((c) => c.url.pathname === CHAT && c.init?.method === 'POST').length,
  };
}

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** Open panels hide the page behind them from the accessibility tree. */
const send = () => screen.getByRole('button', { name: '发送消息', hidden: true });

const openSettings = async () => {
  fireEvent.click(screen.getByRole('button', { name: '打开会话设定' }));
  await screen.findByRole('dialog', { name: '会话设定' });
};
const sheet = () => within(screen.getByRole('dialog', { name: '会话设定' }));
const thinking = () => screen.getByLabelText<HTMLSelectElement>('选择思考级别');

interface Operation {
  initial: Record<string, unknown>;
  open: () => Promise<void>;
  run: () => void;
  /** The one field the answer told of is on screen. */
  shown: () => void;
}

const OPERATIONS: Record<string, Operation> = {
  'saving the thinking level': {
    initial: {},
    open: async () => {
      fireEvent.click(screen.getByRole('button', { name: '打开战术面板' }));
      await waitFor(() => expect(thinking()).toHaveValue('low'));
    },
    run: () => fireEvent.change(thinking(), { target: { value: 'high' } }),
    shown: () => {
      expect(thinking()).toHaveValue('high');
      expect(thinking()).toBeEnabled(); // the save is over
    },
  },
  'booking a session reload': {
    initial: {},
    open: openSettings,
    run: () => fireEvent.click(sheet().getByRole('button', { name: '预约重载' })),
    shown: () => expect(sheet().getByText('待下轮生效')).toBeInTheDocument(),
  },
  'withdrawing a session reload': {
    initial: { session_reload: reload('pending') },
    open: openSettings,
    run: () => fireEvent.click(sheet().getByRole('button', { name: '撤回预约' })),
    shown: () => expect(sheet().getByRole('button', { name: '预约重载' })).toBeInTheDocument(),
  },
};

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  unmockFetch();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('while the conversation state is unreadable', () => {
  it.each(Object.entries(OPERATIONS))(
    '%s shows its result and leaves sending locked until a good read',
    async (_label, { initial, open, run, shown }) => {
      const { server, posts } = startBackend(initial);
      renderApp([`/chat/${ID}`]);
      const textbox = await screen.findByRole('textbox', { name: /消息输入框/ });
      fireEvent.change(textbox, { target: { value: '在吗' } });
      await waitFor(() => expect(send()).toBeEnabled());
      await open();

      server.detail = () => jsonResponse({ error: 'bad gateway' }, 502);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      });
      await screen.findByText(UNREADABLE);
      expect(send()).toBeDisabled();

      let land: (() => void) | null = null;
      server.detail = () => new Promise<Response>((resolve) => (land = () => resolve(server.detailNow())));
      run();
      await waitFor(shown);
      await wait(100);
      expect(screen.getByText(UNREADABLE)).toBeInTheDocument();
      expect(send()).toBeDisabled();
      fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true });
      await wait(50);
      expect(posts()).toBe(0);

      // The read that follows, at once or with the next poll, decides.
      server.row.inline_state = inlineState({ backend_turn_running: true });
      await waitFor(() => expect(land).not.toBeNull(), { timeout: STAGING_REFRESH_MS * 2 });
      await act(async () => land?.());
      await screen.findByText(RUNNING);
      expect(screen.queryByText(UNREADABLE)).toBeNull();
      shown();

      server.row.inline_state = inlineState();
      server.detail = null;
      await waitFor(() => expect(send()).toBeEnabled(), { timeout: STAGING_REFRESH_MS * 2 });
      expect(textbox).toHaveValue('在吗');
    },
    15_000,
  );
});
