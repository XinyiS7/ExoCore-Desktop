import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { notifyManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Link, Route, Routes } from 'react-router-dom';
import { ConversationPage } from '../features/chat/ConversationPage';
import { MessageTimeline, type MessageTimelineProps } from '../features/chat/MessageTimeline';
import { formatTimeOfDay } from '../features/chat/time';
import { IDLE_STATE_REFRESH_MS, queryKeys, STAGING_REFRESH_MS } from '../features/chat/queries';
import { readRuntimeMarker, saveTransportPreference } from '../features/chat/runtime/storage';
import type { MessageView } from '../features/chat/types';
import contract from './fixtures/inline_tags_contract_v1.json';
import { detailItem } from './collection_fixtures';
import {
  installRuntimeFetch,
  jsonResponse,
  renderApp,
  renderV4,
  runtimeTestPreset,
  unmockFetch,
  type MockRoute,
} from './helpers';
import { inlineState } from './inlineStateFixture';

/** #176 — queued / admitted sends, their convergence and the send gate on the page. */

const CREATED_AT = '2026-12-25T18:58:00+00:00';

function view(id: number, over: Partial<MessageView> = {}): MessageView {
  return {
    id,
    role: 'user',
    content: `第${id}条`,
    reasoningContent: null,
    clientTurnId: null,
    platform: null,
    modelVersion: null,
    tokenCount: null,
    indexInSession: id,
    attachmentIds: [],
    attachmentsMeta: null,
    createdAt: CREATED_AT,
    ...over,
  };
}

function renderTimeline(messages: MessageView[], props: Partial<MessageTimelineProps> = {}) {
  return renderV4(
    <MessageTimeline messages={messages} hasOlder={false} loadingMore={false} onLoadMore={() => {}} {...props} />,
  ).container;
}

const captions = (container: HTMLElement) =>
  [...container.querySelectorAll('.app-msg-staged-meta')].map((el) => el.textContent);

describe('delivery captions', () => {
  it('a queued send is one bubble that waits', () => {
    const container = renderTimeline([view(1, { deliveryState: 'queued' })]);
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(captions(container)).toEqual(['等待发送']);
  });

  it('an admitted send says when it was held back', () => {
    const container = renderTimeline([view(1, { deliveryState: 'admitted' })]);
    expect(captions(container)).toEqual([`暂存于 ${formatTimeOfDay(CREATED_AT)}`]);
  });

  it('an embedded marker wins over the row time and is not captioned twice', () => {
    const container = renderTimeline([
      view(1, { deliveryState: 'admitted', content: '<staged at="16:58">\n在吗' }),
    ]);
    expect(captions(container)).toEqual(['暂存于 16:58']);
  });

  it.each(['admitted', 'queued'] as const)('text before an embedded marker adds no second caption (%s)', (deliveryState) => {
    const container = renderTimeline([view(1, { deliveryState, content: '前言\n<staged at="16:58">\n在吗' })]);
    const bodies = [...container.querySelectorAll('.app-msg-body')].map((el) => el.textContent?.trim());
    expect(bodies).toEqual(['前言', '在吗']);
    expect(captions(container)).toEqual(['暂存于 16:58']);
  });

  it('an ordinary send has no caption', () => {
    expect(captions(renderTimeline([view(1, { deliveryState: '' }), view(2)]))).toEqual([]);
  });

  it('rewriteLocked closes edit and regenerate only', () => {
    renderTimeline([view(1), view(2, { role: 'assistant', content: '回答' })], {
      conversationId: 60,
      isRunActive: false,
      rewriteLocked: true,
      onEditMessage: vi.fn(),
      onRegenerateMessage: vi.fn(),
      onBranchMessage: vi.fn(),
      onSaveAssistantMessage: vi.fn(),
    });
    expect(screen.getByRole('button', { name: '编辑此条消息' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '重新生成回答' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '从该回答派生新会话' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '编辑此条回复' })).toBeEnabled();
  });
});

// ── A small stateful backend for the page-level groups ─────────────────────

const ID = 60;
const DETAIL = `/api/agents/conversations/${ID}/`;
const CHAT = `/api/agents/chat/${ID}/`;
const UNBLOCK_AT = () => new Date(Date.now() + 10 * 60_000).toISOString();

interface WireRow {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  index_in_session: number;
  delivery_state?: string;
  client_turn_id?: string | null;
  inline_rolls?: unknown[];
}

type Answer = () => Response | Promise<Response>;

const detailRow = (id: number, state: Record<string, unknown>, agentType = 'standard') => ({
  id,
  name: `conv ${id}`,
  created_at: '2026-09-01T10:00:00Z',
  frozen_project_ids: [],
  project: 0,
  project_name: null,
  agent_type: agentType,
  agent_preset_id: 5,
  last_message_at: null,
  thinking_level: 'auto',
  memory_injection_enabled: null,
  is_prime: false,
  inline_state: inlineState(state),
});

function startBackend(
  initial: { state?: Record<string, unknown>; rows?: WireRow[]; agentType?: string; routes?: MockRoute[] } = {},
) {
  const server = {
    state: initial.state ?? {},
    rows: initial.rows ?? [],
    /** Overrides for a while; `null` = the normal answer. */
    detail: null as Answer | null,
    window: null as Answer | null,
    chat: null as ((body: Record<string, unknown>) => Response | Promise<Response>) | null,
    stop: null as Answer | null,
    add(role: WireRow['role'], content: string, over: Partial<WireRow> = {}) {
      const index = server.rows.length;
      const row = { id: 501 + index, role, content, created_at: CREATED_AT, index_in_session: index, ...over };
      server.rows = [...server.rows, row];
      return row;
    },
    page: () => jsonResponse({ messages: server.rows, total_count: server.rows.length, has_more: false }),
  };
  const { calls } = installRuntimeFetch([
    ...(initial.routes ?? []),
    { test: '/api/agents/presets/', handler: () => jsonResponse([runtimeTestPreset(5)]) },
    {
      test: DETAIL,
      method: 'GET',
      handler: () =>
        server.detail?.() ?? jsonResponse(detailRow(ID, server.state, initial.agentType)),
    },
    { test: CHAT, method: 'GET', handler: () => server.window?.() ?? server.page() },
    {
      test: CHAT,
      method: 'POST',
      handler: (_url, init) =>
        server.chat?.(JSON.parse(String(init?.body)) as Record<string, unknown>) ??
        jsonResponse({ error: 'no chat answer' }, 500),
    },
    { test: `${CHAT}stop/`, method: 'POST', handler: () => server.stop?.() ?? jsonResponse({ error: 'x' }, 500) },
  ]);
  const count = (path: string, method: string) =>
    calls.filter((c) => c.url.pathname === path && (c.init?.method ?? 'GET') === method).length;
  return {
    server,
    calls,
    detailReads: () => count(DETAIL, 'GET'),
    windowReads: () => count(CHAT, 'GET'),
    posts: () => count(CHAT, 'POST'),
    stops: () => calls.filter((c) => c.url.pathname === `${CHAT}stop/`),
  };
}

type Backend = ReturnType<typeof startBackend>;

/** The backend queues every send behind a block, as contract v1 §4.1. */
function queueSends({ server }: Backend, unblockAt: string) {
  server.chat = (body) => {
    const row = server.add('user', String(body.content), {
      delivery_state: 'queued',
      client_turn_id: String(body.client_turn_id),
    });
    server.state = { ...server.state, pending_queue_count: Number(server.state.pending_queue_count ?? 0) + 1 };
    return jsonResponse({ ...contract.chat_responses.staged.body, message_id: row.id, unblock_at: unblockAt });
  };
}

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const composer = () => screen.findByRole('textbox', { name: /消息输入框/ });
const bubbles = () => [...document.querySelectorAll('.app-msg--user')].map((el) => el.querySelector('.app-msg-body')?.textContent);

async function typeAndSend(text: string) {
  const textbox = await composer();
  fireEvent.change(textbox, { target: { value: text } });
  await waitFor(() => expect(screen.getByRole('button', { name: '发送消息' })).toBeEnabled());
  fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true });
  return textbox;
}

/** jsdom has no layout: give the timeline a height and move the reader. */
function scrollReader(position: 'up' | 'bottom') {
  const el = document.querySelector('.app-msg')?.closest('.app-scroll') as HTMLElement;
  Object.defineProperty(el, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 500, configurable: true });
  el.scrollTop = position === 'up' ? 100 : 1500;
  fireEvent.scroll(el);
}

const OTHER = 61;

/** Two conversations on one router: `ID` from `startBackend`, and a quiet `OTHER`. */
function renderWithOther(
  initial: Parameters<typeof startBackend>[0] = {},
  other: { state?: Record<string, unknown>; stop?: () => Response | Promise<Response> } = {},
) {
  const otherWindow = vi.fn(() =>
    jsonResponse({
      messages: [{ id: 900, role: 'user', content: 'B 的消息', created_at: CREATED_AT, index_in_session: 0 }],
      total_count: 1,
      has_more: false,
    }),
  );
  const backend = startBackend({
    ...initial,
    routes: [
      { test: `/api/agents/conversations/${OTHER}/`, handler: () => jsonResponse(detailRow(OTHER, other.state ?? {})) },
      { test: `/api/agents/chat/${OTHER}/stop/`, method: 'POST', handler: () => other.stop?.() ?? jsonResponse({ error: 'x' }, 500) },
      { test: `/api/agents/chat/${OTHER}/`, handler: otherWindow },
    ],
  });
  backend.server.add('user', 'A 的消息');
  let queryClient!: QueryClient;
  const Grab = () => {
    queryClient = useQueryClient();
    return null;
  };
  renderV4(
    <>
      <Grab />
      <Link to={`/chat/${OTHER}`}>去 B</Link>
      <Link to={`/chat/${ID}`}>回 A</Link>
      <Routes>
        <Route path="/chat/:conversationId" element={<ConversationPage />} />
      </Routes>
    </>,
    [`/chat/${ID}`],
  );
  return { backend, otherWindow, cached: (id: number) => queryClient.getQueryData(queryKeys.messages(id)) };
}

/** The send is queued and released before anyone can look: only the ack tells of it. */
function queueAndReleaseAtOnce({ server }: Backend, unblockAt: string) {
  server.chat = (body) => {
    const row = server.add('user', String(body.content), {
      delivery_state: 'admitted',
      client_turn_id: String(body.client_turn_id),
    });
    server.state = {};
    return jsonResponse({ ...contract.chat_responses.staged.body, message_id: row.id, unblock_at: unblockAt });
  };
}

const SYNC_FAILED = '消息记录同步失败，正在自动重试';
const SLOW = 20_000;

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  unmockFetch();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe.each(['sse', 'async'] as const)('queued sends over %s', (transport) => {
  beforeEach(() => saveTransportPreference(transport));

  it('shows the text exactly once from the send to the canonical row, and starts no turn', async () => {
    const unblockAt = UNBLOCK_AT();
    const backend = startBackend({ state: { block: { unblock_at: unblockAt } } });
    queueSends(backend, unblockAt);
    renderApp([`/chat/${ID}`]);
    await composer();

    // A window that takes a moment: a gap before the canonical row would be seen.
    backend.server.window = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return backend.server.page();
    };
    const counts: number[] = [];
    const observer = new MutationObserver(() => counts.push(bubbles().filter((text) => text === '在吗').length));
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    const textbox = await typeAndSend('在吗');
    await screen.findByText('等待发送');
    observer.disconnect();

    const shown = counts.slice(counts.indexOf(1)); // once up, it neither doubles nor blinks
    expect(new Set(shown)).toEqual(new Set([1]));
    expect(bubbles()).toEqual(['在吗']);
    expect(textbox).toHaveValue('');
    expect(screen.queryByRole('button', { name: '停止生成' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(readRuntimeMarker(ID)).toBeNull();
    expect(backend.calls.some((c) => c.url.pathname.includes('/status/'))).toBe(false);
  });

  it('settles no toy: an assistant roll read in with the queued row plays no reveal', async () => {
    const unblockAt = UNBLOCK_AT();
    const backend = startBackend({ state: { block: { unblock_at: unblockAt } } });
    queueSends(backend, unblockAt);
    renderApp([`/chat/${ID}`]);
    await composer();
    backend.server.add('assistant', '检定 <roll=1d20>', {
      inline_rolls: [{ tag_index: 0, expression: '1d20', dice: [1], total: 1 }],
    });
    await typeAndSend('在吗');
    await screen.findByText('等待发送');
    expect(document.querySelector('.app-msg--assistant')).not.toBeNull();
    await wait(200);
    expect(document.querySelector('.app-toy-roll-overlay')).toBeNull();
  });

  it('keeps two sends in a row, in order', async () => {
    const unblockAt = UNBLOCK_AT();
    const backend = startBackend({ state: { block: { unblock_at: unblockAt } } });
    queueSends(backend, unblockAt);
    renderApp([`/chat/${ID}`]);
    await typeAndSend('第一句');
    await waitFor(() => expect(screen.getAllByText('等待发送')).toHaveLength(1));
    await typeAndSend('第二句');
    await waitFor(() => expect(screen.getAllByText('等待发送')).toHaveLength(2));
    expect(bubbles()).toEqual(['第一句', '第二句']);
    expect(backend.posts()).toBe(2);
  });

  it.each(['conversation_turn_in_progress', 'deferred_queue_flushing', 'runtime_recovery_required'] as const)(
    '409 %s keeps the draft, is no error and re-reads the state',
    async (code) => {
      const backend = startBackend();
      backend.server.chat = () =>
        jsonResponse({ ...contract.chat_responses[code].body, error: '后端说明' }, contract.chat_responses[code].status);
      renderApp([`/chat/${ID}`]);
      await composer();
      const before = backend.detailReads();
      const textbox = await typeAndSend('别丢了');
      expect(await screen.findByText('未发送，内容已保留：后端说明')).toBeInTheDocument();
      expect(textbox).toHaveValue('别丢了');
      expect(screen.queryByRole('alert')).toBeNull();
      await waitFor(() => expect(backend.detailReads()).toBeGreaterThan(before), { timeout: 1000 });
      expect(backend.posts()).toBe(1);
      expect(readRuntimeMarker(ID)).toBeNull();
    },
  );

  it.each(['conversation_turn_in_progress', 'deferred_queue_flushing', 'runtime_recovery_required'] as const)(
    '409 %s keeps text, uploaded attachment, collection card and toys for the next send',
    async (code) => {
      const uploads = vi.fn(() =>
        jsonResponse(
          {
            attachments: [],
            failures: [],
            results: [
              {
                input_index: 0,
                status: 'ok',
                attachment: { id: 77, display_name: 'a.txt', original_filename: 'a.txt', mime_type: 'text/plain', file_size: 1 },
                diagnostics: [],
              },
            ],
          },
          201,
        ),
      );
      const backend = startBackend({
        agentType: 'g045',
        routes: [
          { test: `${DETAIL}attachments/`, method: 'POST', handler: uploads },
          { test: `${DETAIL}attachments/`, method: 'GET', handler: () => jsonResponse([]) },
          { test: '/api/collection/items/3/', handler: () => jsonResponse(detailItem(3)) },
        ],
      });
      const bodies: Record<string, unknown>[] = [];
      backend.server.chat = (body) => {
        bodies.push(body);
        return jsonResponse(contract.chat_responses[code].body, contract.chat_responses[code].status);
      };
      renderV4(
        <>
          <Link to={`/chat/${ID}`} state={{ collectionCards: [3] }}>
            带卡进入
          </Link>
          <Routes>
            <Route path="/chat/:conversationId" element={<ConversationPage />} />
          </Routes>
        </>,
      );
      fireEvent.click(screen.getByText('带卡进入'));
      const textbox = await composer();
      await screen.findByLabelText('待发藏品卡');
      fireEvent.change(document.querySelectorAll('input[type="file"]')[1], {
        target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] },
      });
      fireEvent.click(screen.getByRole('button', { name: '展开更多附件与游乐抽屉' }));
      fireEvent.click(screen.getByRole('menuitem', { name: '游乐小抽屉' }));
      fireEvent.click(screen.getByRole('button', { name: /d20/i }));
      fireEvent.click(screen.getByRole('tab', { name: /便利贴/ }));
      fireEvent.change(screen.getByPlaceholderText(/直接写在便利贴上/), { target: { value: '带伞' } });
      fireEvent.pointerDown(document.body);
      fireEvent.change(textbox, { target: { value: '别丢了' } });

      const kept = () => {
        expect(textbox).toHaveValue('别丢了');
        expect(screen.getByText('a.txt')).toBeInTheDocument();
        expect(within(screen.getByLabelText('待发藏品卡')).getAllByTestId('compose-collection-card')).toHaveLength(1);
        expect(document.querySelector('.app-itag-note--draft')?.textContent).toContain('带伞');
      };
      const sendAndGetRejected = async (nth: number) => {
        await waitFor(() => expect(screen.getByRole('button', { name: '发送消息' })).toBeEnabled());
        fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
        await waitFor(() => expect(bodies).toHaveLength(nth));
        await screen.findByText(/^未发送，内容已保留：/);
        kept();
      };
      kept();
      await sendAndGetRejected(1);
      await sendAndGetRejected(2);

      const payload = ({ content, pending_attachments, collection_items }: Record<string, unknown>) => ({
        content,
        pending_attachments,
        collection_items,
      });
      expect(payload(bodies[0])).toEqual({
        content: '别丢了\n\n<roll=1d20>\n\n<pin>带伞</pin>',
        pending_attachments: [77],
        collection_items: [3],
      });
      expect(payload(bodies[1])).toEqual(payload(bodies[0]));
      expect(uploads).toHaveBeenCalledTimes(1);
    },
  );
});

describe('convergence with the backend', () => {
  it.each(['blocked_no_attachments', 'blocked_edit_unavailable'] as const)(
    '400 %s keeps the draft in an error banner and re-reads the state',
    async (code) => {
      const backend = startBackend();
      const answer = contract.chat_responses[code];
      backend.server.chat = () => jsonResponse({ ...answer.body, error: '禁言期间不行' }, answer.status);
      renderApp([`/chat/${ID}`]);
      await composer();
      const before = backend.detailReads();
      const textbox = await typeAndSend('别丢了');
      expect((await screen.findByRole('alert')).textContent).toContain('禁言期间不行');
      expect(textbox).toHaveValue('别丢了');
      await waitFor(() => expect(backend.detailReads()).toBeGreaterThan(before), { timeout: 1000 });
    },
  );

  it('queueing while reading older messages frees the composer and shows the row at the bottom', async () => {
    const unblockAt = UNBLOCK_AT();
    const backend = startBackend({ state: { block: { unblock_at: unblockAt } } });
    backend.server.add('user', '旧消息');
    queueSends(backend, unblockAt);
    renderApp([`/chat/${ID}`]);
    await screen.findByText('旧消息');
    scrollReader('up');
    const windows = backend.windowReads();
    await typeAndSend('第一句');
    await waitFor(() => expect(backend.posts()).toBe(1));
    await typeAndSend('第二句');
    await waitFor(() => expect(backend.posts()).toBe(2));
    await wait(200);
    expect(backend.windowReads()).toBe(windows);
    scrollReader('bottom');
    await waitFor(() => expect(bubbles()).toEqual(['旧消息', '第一句', '第二句']), { timeout: 1000 });
  });

  it('a release that waits for recovery shows the rows, no reply, and lets the next send out', async () => {
    const backend = startBackend({
      state: { block: { unblock_at: UNBLOCK_AT() }, runtime_recovery_pending: true, pending_queue_count: 1 },
    });
    backend.server.add('user', '第一句', { delivery_state: 'queued' });
    renderApp([`/chat/${ID}`]);
    await screen.findByText('等待发送');
    backend.server.rows = backend.server.rows.map((row) => ({ ...row, delivery_state: 'admitted' }));
    backend.server.state = { runtime_recovery_pending: true };
    await screen.findByText(/^暂存于 /, {}, { timeout: STAGING_REFRESH_MS * 2 });
    expect(document.querySelector('.app-msg--assistant')).toBeNull();

    fireEvent.change(await composer(), { target: { value: '继续' } });
    await waitFor(() => expect(screen.getByRole('button', { name: '发送消息' })).toBeEnabled());
    await wait(300);
    const windows = backend.windowReads();
    const details = backend.detailReads();
    await wait(IDLE_STATE_REFRESH_MS * 0.8);
    expect(backend.detailReads()).toBe(details);
    expect(backend.windowReads()).toBe(windows);
  }, SLOW);

  it('a first window read that fails after queueing offers the existing history retry', async () => {
    const unblockAt = UNBLOCK_AT();
    const backend = startBackend({ state: { block: { unblock_at: unblockAt } } });
    queueSends(backend, unblockAt);
    renderApp([`/chat/${ID}`]);
    await composer();
    backend.server.window = () => jsonResponse({ error: 'x' }, 502);
    await typeAndSend('在吗');
    const retry = await screen.findByRole('button', { name: '重试同步历史' });
    expect(bubbles()).toEqual(['在吗']);
    backend.server.window = null;
    fireEvent.click(retry);
    await screen.findByText('等待发送');
    expect(bubbles()).toEqual(['在吗']);
    expect(screen.queryByRole('button', { name: '重试同步历史' })).toBeNull();
  });

  it('a released queue turns into admitted rows and the reply, then polling slows down', async () => {
    const backend = startBackend({ state: { pending_queue_count: 2 } });
    backend.server.add('user', '第一句', { delivery_state: 'queued' });
    backend.server.add('user', '第二句', { delivery_state: 'queued' });
    renderApp([`/chat/${ID}`]);
    await waitFor(() => expect(screen.getAllByText('等待发送')).toHaveLength(2));

    backend.server.rows = backend.server.rows.map((row) => ({ ...row, delivery_state: 'admitted' }));
    backend.server.add('assistant', '都收到了');
    backend.server.state = {};
    expect(await screen.findByText('都收到了', {}, { timeout: STAGING_REFRESH_MS * 2 })).toBeInTheDocument();
    expect(bubbles()).toEqual(['第一句', '第二句']);
    expect(screen.getAllByText(/^暂存于 /)).toHaveLength(2);

    await wait(300); // the detail re-read that follows an applied window
    const windows = backend.windowReads();
    const details = backend.detailReads();
    await wait(IDLE_STATE_REFRESH_MS * 0.8);
    expect(backend.detailReads()).toBe(details);
    await wait(IDLE_STATE_REFRESH_MS * 0.4);
    expect(backend.detailReads()).toBe(details + 1);
    expect(backend.windowReads()).toBe(windows);
  }, SLOW);

  it('a background turn that ends brings its reply without an arrival', async () => {
    const backend = startBackend({ state: { backend_turn_running: true } });
    renderApp([`/chat/${ID}`]);
    await composer();
    backend.server.add('assistant', '后台写好了');
    backend.server.state = {};
    expect(await screen.findByText('后台写好了', {}, { timeout: STAGING_REFRESH_MS * 2 })).toBeInTheDocument();
  }, SLOW);

  it('a failed read between running and idle does not lose the reply', async () => {
    const backend = startBackend({ state: { backend_turn_running: true } });
    renderApp([`/chat/${ID}`]);
    await composer();
    backend.server.detail = () => jsonResponse({ error: 'x' }, 502);
    const before = backend.detailReads();
    await waitFor(() => expect(backend.detailReads()).toBeGreaterThan(before), { timeout: STAGING_REFRESH_MS * 2 });
    await wait(100);
    backend.server.add('assistant', '半截回复');
    backend.server.state = {};
    backend.server.detail = null;
    expect(await screen.findByText('半截回复', {}, { timeout: STAGING_REFRESH_MS * 2 })).toBeInTheDocument();
  }, SLOW);

  it('a failed timeline sync says so without a button and heals by itself', async () => {
    const backend = startBackend({ state: { backend_turn_running: true } });
    renderApp([`/chat/${ID}`]);
    await composer();
    backend.server.add('assistant', '后台写好了');
    backend.server.window = () => jsonResponse({ error: 'x' }, 502);
    backend.server.state = {};
    const notice = await screen.findByText(SYNC_FAILED, {}, { timeout: STAGING_REFRESH_MS * 2 });
    expect(notice.querySelector('button')).toBeNull();
    expect(screen.queryByRole('button', { name: '重试同步历史' })).toBeNull();
    backend.server.window = null;
    expect(await screen.findByText('后台写好了', {}, { timeout: STAGING_REFRESH_MS * 2 })).toBeInTheDocument();
    expect(screen.queryByText(SYNC_FAILED)).toBeNull();
  }, SLOW);

  it('a reader further up is left alone; the debt is paid at the bottom', async () => {
    const backend = startBackend({ state: { backend_turn_running: true } });
    backend.server.add('user', '旧消息');
    renderApp([`/chat/${ID}`]);
    await screen.findByText('旧消息');
    scrollReader('up');
    backend.server.add('assistant', '后台写好了');
    backend.server.state = {};
    const windows = backend.windowReads();
    const details = backend.detailReads();
    await wait(STAGING_REFRESH_MS * 1.5);
    expect(backend.detailReads()).toBeGreaterThan(details);
    expect(backend.windowReads()).toBe(windows);
    scrollReader('bottom');
    expect(await screen.findByText('后台写好了', {}, { timeout: 1000 })).toBeInTheDocument();
    expect(backend.windowReads()).toBe(windows + 1);
  }, SLOW);

  it('a window that lands after a local send started is not applied', async () => {
    const backend = startBackend({ state: { backend_turn_running: true } });
    renderApp([`/chat/${ID}`]);
    await composer();
    backend.server.add('assistant', '后台写好了');
    let land: (response: Response) => void = () => {};
    backend.server.window = () => new Promise<Response>((resolve) => (land = resolve));
    const windows = backend.windowReads();
    backend.server.state = {};
    await waitFor(() => expect(backend.windowReads()).toBe(windows + 1), { timeout: STAGING_REFRESH_MS * 2 });
    backend.server.chat = () => new Promise<Response>(() => {});
    await typeAndSend('我先说');
    await waitFor(() => expect(backend.posts()).toBe(1));
    await act(async () => land(backend.server.page()));
    await wait(100);
    expect(screen.queryByText('后台写好了')).toBeNull();
    expect(bubbles()).toEqual(['我先说']);
  }, SLOW);

  it('a window asked for before a local send is not applied after it, and a fresh one follows', async () => {
    saveTransportPreference('sse');
    const backend = startBackend({ state: { backend_turn_running: true } });
    renderApp([`/chat/${ID}`]);
    await composer();
    backend.server.add('assistant', '后台写好了');
    const old = backend.server.page();
    let land: (response: Response) => void = () => {};
    backend.server.window = () => new Promise<Response>((resolve) => (land = resolve));
    const windows = backend.windowReads();
    backend.server.state = {};
    await waitFor(() => expect(backend.windowReads()).toBe(windows + 1), { timeout: STAGING_REFRESH_MS * 2 });
    const landOld = land;

    backend.server.window = null;
    backend.server.chat = (body) => {
      backend.server.add('user', String(body.content), { client_turn_id: String(body.client_turn_id) });
      backend.server.add('assistant', '本地回复');
      return new Response('event: done\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    };
    await typeAndSend('我先说');
    await screen.findByText('本地回复');
    await waitFor(() => expect(screen.queryByRole('button', { name: '停止生成' })).toBeNull());
    const settled = backend.windowReads();

    await act(async () => landOld(old));
    expect(bubbles()).toEqual(['我先说']);
    expect(screen.getByText('本地回复')).toBeInTheDocument();

    backend.server.add('assistant', '后来写的');
    expect(await screen.findByText('后来写的', {}, { timeout: STAGING_REFRESH_MS * 2 })).toBeInTheDocument();
    expect(bubbles()).toEqual(['我先说']);
    await wait(STAGING_REFRESH_MS * 1.5);
    expect(backend.windowReads()).toBe(settled + 1); // paid once
  }, SLOW);

  it('saving a control does not hold back a window: it changes nothing in the history', async () => {
    let save: () => void = () => {};
    const backend = startBackend({
      state: { backend_turn_running: true },
      routes: [
        {
          test: DETAIL,
          method: 'PATCH',
          handler: () =>
            new Promise<Response>((resolve) => (save = () => resolve(jsonResponse({ id: ID, thinking_level: 'high' })))),
        },
      ],
    });
    renderApp([`/chat/${ID}`]);
    await composer();
    fireEvent.click(screen.getByRole('button', { name: '打开战术面板' }));
    const thinking = await screen.findByLabelText('选择思考级别');
    backend.server.add('assistant', '后台写好了');
    let land: (response: Response) => void = () => {};
    backend.server.window = () => new Promise<Response>((resolve) => (land = resolve));
    const windows = backend.windowReads();
    backend.server.state = {};
    await waitFor(() => expect(backend.windowReads()).toBe(windows + 1), { timeout: STAGING_REFRESH_MS * 2 });

    fireEvent.change(thinking, { target: { value: 'high' } });
    await waitFor(() => expect(thinking).toBeDisabled());
    backend.server.window = null;
    await act(async () => land(backend.server.page()));
    expect(await screen.findByText('后台写好了')).toBeInTheDocument();
    expect(thinking).toBeDisabled(); // still being saved

    await act(async () => save());
    await wait(STAGING_REFRESH_MS * 1.2);
    expect(backend.windowReads()).toBe(windows + 1);
  }, SLOW);

  it.each([
    ['the window', (page: Response) => page],
    ['a failure', () => jsonResponse({ error: 'x' }, 502)],
  ])('%s that lands after leaving for another conversation touches neither of them', async (_label, answer) => {
    const { backend, otherWindow, cached } = renderWithOther({ state: { backend_turn_running: true } });
    await screen.findByText('A 的消息');

    let land: (response: Response) => void = () => {};
    backend.server.window = () => new Promise<Response>((resolve) => (land = resolve));
    const windows = backend.windowReads();
    backend.server.add('assistant', 'A 的回复');
    backend.server.state = {};
    await waitFor(() => expect(backend.windowReads()).toBe(windows + 1), { timeout: STAGING_REFRESH_MS * 2 });

    fireEvent.click(screen.getByText('去 B'));
    await screen.findByText('B 的消息');
    await wait(100);
    const cachedA = cached(ID);
    const cachedB = cached(OTHER);
    const readsOfB = otherWindow.mock.calls.length;
    await act(async () => land(answer(backend.server.page())));
    await wait(200);

    expect(cached(ID)).toBe(cachedA);
    expect(cached(OTHER)).toBe(cachedB);
    expect(otherWindow).toHaveBeenCalledTimes(readsOfB); // A's debt did not move to B
    expect(bubbles()).toEqual(['B 的消息']);
    expect(screen.queryByText(SYNC_FAILED)).toBeNull();
  }, SLOW);

  it('a send queued out of sight and released before it was seen is read in at the bottom, once', async () => {
    const unblockAt = UNBLOCK_AT();
    const backend = startBackend({ state: { block: { unblock_at: unblockAt } } });
    backend.server.add('user', '旧消息');
    queueAndReleaseAtOnce(backend, unblockAt);
    renderApp([`/chat/${ID}`]);
    await screen.findByText('旧消息');
    scrollReader('up');
    const windows = backend.windowReads();
    const details = backend.detailReads();
    await typeAndSend('在吗');
    await waitFor(() => expect(backend.detailReads()).toBeGreaterThan(details)); // count 0: nothing to see there
    await wait(200);
    expect(backend.windowReads()).toBe(windows);

    scrollReader('bottom');
    await screen.findByText(/^暂存于 /, {}, { timeout: 1000 });
    expect(bubbles()).toEqual(['旧消息', '在吗']);
    expect(backend.windowReads()).toBe(windows + 1);
    await wait(STAGING_REFRESH_MS * 1.3);
    expect(backend.windowReads()).toBe(windows + 1);
  }, SLOW);

  it('that debt outlives an unreadable state and a failed window read', async () => {
    const unblockAt = UNBLOCK_AT();
    const backend = startBackend({ state: { block: { unblock_at: unblockAt } } });
    backend.server.add('user', '旧消息');
    queueAndReleaseAtOnce(backend, unblockAt);
    renderApp([`/chat/${ID}`]);
    await screen.findByText('旧消息');
    scrollReader('up');
    const windows = backend.windowReads();
    const details = backend.detailReads();
    backend.server.detail = () => jsonResponse({ error: 'x' }, 502);
    backend.server.window = () => jsonResponse({ error: 'x' }, 502);
    await typeAndSend('在吗');
    await waitFor(() => expect(backend.detailReads()).toBeGreaterThan(details));
    scrollReader('bottom');
    await wait(200);
    expect(backend.windowReads()).toBe(windows); // nothing is judged from an unreadable state

    backend.server.detail = null;
    await screen.findByText(SYNC_FAILED, {}, { timeout: STAGING_REFRESH_MS * 2 });
    backend.server.window = null;
    await screen.findByText(/^暂存于 /, {}, { timeout: STAGING_REFRESH_MS * 2 });
    expect(bubbles()).toEqual(['旧消息', '在吗']);
    expect(screen.queryByText(SYNC_FAILED)).toBeNull();
  }, SLOW);

  it('that debt stays behind when the reader goes to another conversation', async () => {
    const unblockAt = UNBLOCK_AT();
    const { backend, otherWindow } = renderWithOther({ state: { block: { unblock_at: unblockAt } } });
    queueAndReleaseAtOnce(backend, unblockAt);
    await screen.findByText('A 的消息');
    scrollReader('up');
    const windows = backend.windowReads();
    const textbox = await typeAndSend('在吗');
    await waitFor(() => expect(textbox).toHaveValue(''));
    expect(backend.windowReads()).toBe(windows);
    fireEvent.click(screen.getByText('去 B'));
    await screen.findByText('B 的消息');
    await wait(300);
    expect(otherWindow).toHaveBeenCalledTimes(1);
  });

  it.each(['fails', 'lands while the reader is further up'])(
    'a queued row missing from the window is still owed when its read %s and the count then drops to 0',
    async (how) => {
      const backend = startBackend({ state: { pending_queue_count: 1 } });
      backend.server.add('user', '旧消息');
      const shown = backend.server.page();
      let land: (response: Response) => void = () => {};
      backend.server.window = () => {
        backend.server.window = () =>
          how === 'fails'
            ? jsonResponse({ error: 'x' }, 502)
            : new Promise<Response>((resolve) => (land = resolve));
        return shown;
      };
      renderApp([`/chat/${ID}`]);
      await screen.findByText('旧消息');
      await waitFor(() => expect(backend.windowReads()).toBe(2)); // 0 queued rows shown, 1 counted
      if (how === 'fails') {
        await screen.findByText(SYNC_FAILED);
      } else {
        scrollReader('up');
        await act(async () => land(backend.server.page()));
      }

      backend.server.add('user', '在吗', { delivery_state: 'admitted' });
      backend.server.state = {};
      const details = backend.detailReads();
      await waitFor(() => expect(backend.detailReads()).toBeGreaterThan(details), { timeout: STAGING_REFRESH_MS * 2 });
      await wait(100); // the facts now say 0 and 0
      expect(bubbles()).toEqual(['旧消息']);
      if (how === 'fails') expect(screen.getByText(SYNC_FAILED)).toBeInTheDocument();

      const windows = backend.windowReads();
      backend.server.window = null;
      if (how !== 'fails') scrollReader('bottom');
      await waitFor(() => expect(bubbles()).toEqual(['旧消息', '在吗']), { timeout: STAGING_REFRESH_MS * 2 });
      expect(screen.queryByText(SYNC_FAILED)).toBeNull();
      await wait(STAGING_REFRESH_MS * 1.3);
      expect(backend.windowReads()).toBe(windows + 1);
    },
    SLOW,
  );

  it.each(['the reader leaves the bottom', 'a local send starts'])(
    'a failed sync stays announced when %s before the retry lands, until a window is applied',
    async (reason) => {
      const backend = startBackend({ state: { backend_turn_running: true } });
      backend.server.add('user', '旧消息');
      renderApp([`/chat/${ID}`]);
      await screen.findByText('旧消息');
      backend.server.add('assistant', '后台写好了');
      backend.server.window = () => jsonResponse({ error: 'x' }, 502);
      backend.server.state = {};
      await screen.findByText(SYNC_FAILED, {}, { timeout: STAGING_REFRESH_MS * 2 });

      let land: (response: Response) => void = () => {};
      backend.server.window = () => new Promise<Response>((resolve) => (land = resolve));
      const windows = backend.windowReads();
      await waitFor(() => expect(backend.windowReads()).toBe(windows + 1), { timeout: STAGING_REFRESH_MS * 2 });

      let endSend: (response: Response) => void = () => {};
      if (reason === 'a local send starts') {
        backend.server.chat = () => new Promise<Response>((resolve) => (endSend = resolve));
        await typeAndSend('我先说');
        await waitFor(() => expect(backend.posts()).toBe(1));
      } else {
        scrollReader('up');
      }
      await act(async () => land(backend.server.page()));
      await wait(100);
      expect(screen.queryByText('后台写好了')).toBeNull();
      expect(screen.getByText(SYNC_FAILED)).toBeInTheDocument();

      backend.server.window = null;
      if (reason === 'a local send starts') {
        const { status, body } = contract.chat_responses.conversation_turn_in_progress;
        await act(async () => endSend(jsonResponse(body, status)));
      } else {
        scrollReader('bottom');
      }
      await screen.findByText('后台写好了', {}, { timeout: STAGING_REFRESH_MS * 2 });
      await waitFor(() => expect(screen.queryByText(SYNC_FAILED)).toBeNull());
    },
    SLOW,
  );
});

// ── The send gate on the page (six phases, plus the unreadable state) ──────

const UNREADABLE = /^会话状态读取失败，暂时不能发送，正在自动重试/;
const RUNNING = '后台回复进行中，结束后可继续发送';
const STOP_WAITING = '这一轮暂时无法中断，正在等待它结束';
const badGateway = () => jsonResponse({ error: 'x' }, 502);

const send = () => screen.queryByRole('button', { name: '发送消息' });
const stop = () => screen.queryByRole('button', { name: '停止生成' });
const EDIT_REPLY = /^编辑此条(回复| .+ 消息)$/;
const rowButton = (name: string | RegExp) => screen.getByRole('button', { name });
const pressSend = (textbox: HTMLElement) => fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true });
/** What the browser reports when the reader comes back to the tab. */
const returnToTab = () => act(() => void window.dispatchEvent(new Event('visibilitychange')));

/** An open conversation with one finished turn. */
async function openPage(initial: Parameters<typeof startBackend>[0] = {}) {
  const backend = startBackend(initial);
  const bodies: Record<string, unknown>[] = [];
  backend.server.add('user', '问题');
  backend.server.add('assistant', '回答');
  backend.server.chat = (body) => {
    bodies.push(body);
    return new Promise<Response>(() => {});
  };
  renderApp([`/chat/${ID}`]);
  const textbox = await composer();
  await screen.findByText('回答');
  // Model and endpoint resolved: from here on only the gate can lock the page.
  await waitFor(() => expect(backend.calls.some((c) => c.url.pathname === '/api/core/model-catalog/')).toBe(true));
  await wait(50);
  return { backend, bodies, textbox };
}

/** The server changes on its own and the page looks again. */
async function serverTurnsTo(backend: Backend, state: Record<string, unknown>) {
  backend.server.state = state;
  returnToTab();
}

describe('the send gate on the page', () => {
  const block = () => ({ unblock_at: UNBLOCK_AT() });
  it.each([
    ['running', () => ({ backend_turn_running: true }), RUNNING, { sends: false, files: false, rewrite: false, others: false }],
    [
      'recovery_blocked',
      () => ({ block: block(), runtime_recovery_pending: true }),
      /^恢复待处理（禁言生效中）· 剩余 (10:00|9:\d\d) · 暂时不能发送$/,
      { sends: false, files: false, rewrite: false, others: true },
    ],
    ['flushing', () => ({ pending_queue_count: 2 }), '正在发出暂存的消息…', { sends: false, files: false, rewrite: false, others: true }],
    [
      'recovery_open',
      () => ({ runtime_recovery_pending: true }),
      '上一轮回复结果未确认，发送下一条消息即可恢复',
      { sends: true, files: true, rewrite: false, others: true },
    ],
    ['blocked', () => ({ block: block() }), /^禁言中 · 剩余 /, { sends: true, files: false, rewrite: false, others: true }],
    ['open', () => ({}), null, { sends: true, files: true, rewrite: true, others: true }],
  ] as const)('%s', async (phase, state, line, allowed) => {
    const { bodies, textbox } = await openPage({ state: state() });
    if (line === null) expect(document.querySelector('.app-itag-block')).toBeNull();
    else {
      const shown = [...document.querySelectorAll('.app-itag-block')];
      expect(shown).toHaveLength(1);
      expect(shown[0]).toHaveAttribute('role', 'status');
      expect(shown[0].textContent).toMatch(line);
    }
    const enabled = (name: string | RegExp, on: boolean) =>
      on ? expect(rowButton(name)).toBeEnabled() : expect(rowButton(name)).toBeDisabled();
    enabled('选择图片附件', allowed.files);
    enabled('编辑此条消息', allowed.rewrite);
    enabled('重新生成回答', allowed.rewrite);
    enabled('从该回答派生新会话', allowed.others);
    enabled(EDIT_REPLY, allowed.others);
    expect(stop() !== null).toBe(phase === 'running');

    fireEvent.change(textbox, { target: { value: '在吗' } });
    expect(textbox).toHaveValue('在吗');
    if (phase === 'running') expect(send()).toBeNull();
    else if (allowed.sends) await waitFor(() => expect(send()).toBeEnabled());
    else expect(send()).toBeDisabled();
    pressSend(textbox);
    await wait(50);
    expect(bodies).toHaveLength(allowed.sends ? 1 : 0);
    if (allowed.sends) {
      expect(bodies[0]).toMatchObject({ content: '在吗' });
      expect(bodies[0]).not.toHaveProperty('edit_message_id');
    } else expect(textbox).toHaveValue('在吗');
  });

  it.each([
    ['a 502', badGateway, UNREADABLE],
    [
      'a detail without inline_state',
      () => jsonResponse({ ...detailRow(ID, {}), inline_state: undefined }),
      /^会话状态数据异常，暂时不能发送，正在自动重试/,
    ],
  ])('%s after loading locks sending in place and heals by itself', async (_label, answer, line) => {
    const { backend, bodies, textbox } = await openPage();
    fireEvent.change(textbox, { target: { value: '别丢了' } });
    backend.server.detail = answer;
    returnToTab();
    const shown = await screen.findByText(line);
    expect(shown).toHaveAttribute('role', 'status');
    expect(screen.queryByText('会话加载失败')).toBeNull();
    expect(screen.getByText('回答')).toBeInTheDocument();
    expect(send()).toBeDisabled();
    expect(rowButton('编辑此条消息')).toBeDisabled();
    expect(rowButton(EDIT_REPLY)).toBeEnabled();
    pressSend(textbox);
    await wait(50);
    expect(bodies).toHaveLength(0);
    expect(textbox).toHaveValue('别丢了');

    backend.server.detail = null;
    await waitFor(() => expect(send()).toBeEnabled(), { timeout: STAGING_REFRESH_MS * 2 });
    expect(screen.queryByText(line)).toBeNull();
  }, SLOW);

  it('立即刷新 reads the state at once', async () => {
    const { backend, textbox } = await openPage();
    fireEvent.change(textbox, { target: { value: '在吗' } });
    backend.server.detail = badGateway;
    returnToTab();
    const line = await screen.findByText(UNREADABLE);
    backend.server.detail = null;
    fireEvent.click(within(line).getByRole('button', { name: '立即刷新' }));
    await waitFor(() => expect(send()).toBeEnabled(), { timeout: 500 });
  });

  it('a deleted conversation promises no retry', async () => {
    const { backend } = await openPage();
    backend.server.detail = () => jsonResponse({ error: 'gone' }, 404);
    returnToTab();
    await screen.findByText('会话不存在或已被删除');
    expect(screen.queryByText(/正在自动重试/)).toBeNull();
  });

  it('text typed while a background turn runs goes out once it ended', async () => {
    const { backend, bodies, textbox } = await openPage({ state: { backend_turn_running: true } });
    fireEvent.change(textbox, { target: { value: '等你说完' } });
    await serverTurnsTo(backend, {});
    await waitFor(() => expect(send()).toBeEnabled());
    expect(screen.queryByText(RUNNING)).toBeNull();
    pressSend(textbox);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ content: '等你说完' });
  });

  it.each([
    ['recovery_open', { runtime_recovery_pending: true }],
    ['running', { backend_turn_running: true }],
  ])('an edit opened before %s keeps its text and cannot be sent', async (phase, state) => {
    const { backend, bodies, textbox } = await openPage();
    fireEvent.click(rowButton('编辑此条消息'));
    await waitFor(() => expect(textbox).toHaveValue('问题'));
    fireEvent.change(textbox, { target: { value: '问题改' } });
    await serverTurnsTo(backend, state);
    await waitFor(() => expect(rowButton('编辑此条消息')).toBeDisabled());
    const confirm = screen.queryByRole('button', { name: '确认修改并发送' });
    if (phase === 'running') expect(confirm).toBeNull();
    else expect(confirm).toBeDisabled();
    pressSend(textbox);
    fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true, ctrlKey: true });
    await wait(50);
    expect(bodies).toHaveLength(0);
    expect(textbox).toHaveValue('问题改');
    if (phase === 'running') return;

    // Leaving the edit frees the ordinary send, which rewrites nothing.
    fireEvent.click(rowButton('取消编辑'));
    fireEvent.change(textbox, { target: { value: '继续' } });
    await waitFor(() => expect(send()).toBeEnabled());
    pressSend(textbox);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ content: '继续' });
    expect(bodies[0]).not.toHaveProperty('edit_message_id');
  });

  it('a truncation confirmed after the state changed rewrites nothing', async () => {
    const backend = startBackend();
    for (const [role, text] of [['user', '一'], ['assistant', '二'], ['user', '三'], ['assistant', '四']] as const) {
      backend.server.add(role, text);
    }
    renderApp([`/chat/${ID}`]);
    await screen.findByText('四');
    fireEvent.click(screen.getAllByRole('button', { name: '重新生成回答' })[0]);
    const confirm = await screen.findByRole('button', { name: '确认截断并重生成' });
    await serverTurnsTo(backend, { runtime_recovery_pending: true });
    await screen.findByText(/^上一轮回复结果未确认/);
    fireEvent.click(confirm);
    await wait(50);
    expect(backend.posts()).toBe(0);
  });
});

describe('finding a background turn', () => {
  it('an idle visible page locks and offers STOP within one interval, with no event at all', async () => {
    const { backend, textbox } = await openPage();
    fireEvent.change(textbox, { target: { value: '在吗' } });
    await waitFor(() => expect(send()).toBeEnabled());
    backend.server.state = { backend_turn_running: true };
    await waitFor(() => expect(stop()).toBeEnabled(), { timeout: IDLE_STATE_REFRESH_MS + 500 });
    expect(screen.getByText(RUNNING)).toBeInTheDocument();
    expect(send()).toBeNull();
  }, SLOW);

  it('a hidden page does not poll and looks at once when it is shown again', async () => {
    const { backend } = await openPage();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    returnToTab();
    const reads = backend.detailReads();
    backend.server.state = { backend_turn_running: true };
    await wait(IDLE_STATE_REFRESH_MS * 1.2);
    expect(backend.detailReads()).toBe(reads);
    visibility.mockReturnValue('visible');
    returnToTab();
    await waitFor(() => expect(stop()).toBeEnabled(), { timeout: 500 });
  }, SLOW);
});

describe('stopping a background turn', () => {
  const stopAnswer = (name: 'stop_requested' | 'not_found') => () => {
    const { status, body } = contract.stop_responses[name];
    return jsonResponse(body, status);
  };
  const openRunning = () => openPage({ state: { backend_turn_running: true } });
  const pressStop = async (backend: Backend) => {
    fireEvent.click(rowButton('停止生成'));
    await waitFor(() => expect(backend.stops()).toHaveLength(1));
  };

  it('200: no token, the state is read again at once and sending returns', async () => {
    const { backend, textbox } = await openRunning();
    fireEvent.change(textbox, { target: { value: '在吗' } });
    backend.server.stop = () => {
      backend.server.state = {};
      return stopAnswer('stop_requested')();
    };
    await pressStop(backend);
    expect(backend.stops()[0].url.search).toBe('');
    await waitFor(() => expect(send()).toBeEnabled(), { timeout: 500 });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('200 while it is still winding down: STOP is usable again and nothing is sent twice', async () => {
    const { backend } = await openRunning();
    backend.server.stop = stopAnswer('stop_requested');
    await pressStop(backend);
    await waitFor(() => expect(stop()).toBeEnabled());
    const reads = backend.detailReads();
    await waitFor(() => expect(backend.detailReads()).toBeGreaterThan(reads), { timeout: STAGING_REFRESH_MS * 2 });
    expect(screen.getByText(RUNNING)).toBeInTheDocument();
    expect(backend.stops()).toHaveLength(1);
  }, SLOW);

  it('404 while it still runs waits without an alert, until it ended', async () => {
    const { backend } = await openRunning();
    backend.server.stop = stopAnswer('not_found');
    const reads = backend.detailReads();
    await pressStop(backend);
    expect(await screen.findByText(STOP_WAITING)).toHaveAttribute('role', 'status');
    expect(backend.detailReads()).toBeGreaterThan(reads);
    expect(screen.queryByRole('alert')).toBeNull();

    await serverTurnsTo(backend, {});
    await waitFor(() => expect(stop()).toBeNull());
    expect(screen.queryByText(STOP_WAITING)).toBeNull();
    // The next background turn starts with a clean line.
    await serverTurnsTo(backend, { backend_turn_running: true });
    expect(await screen.findByText(RUNNING)).toBeInTheDocument();
    expect(screen.queryByText(STOP_WAITING)).toBeNull();
  });

  it('404 because it had just ended says nothing, not even before the state is read', async () => {
    const { backend, textbox } = await openRunning();
    fireEvent.change(textbox, { target: { value: '在吗' } });
    let land: (response: Response) => void = () => {};
    backend.server.stop = () => {
      backend.server.detail = () => new Promise<Response>((resolve) => (land = resolve));
      return stopAnswer('not_found')();
    };
    await pressStop(backend);
    await waitFor(() => expect(stop()).toBeEnabled());
    await wait(50);
    expect(screen.queryByText(STOP_WAITING)).toBeNull();
    await act(async () => land(jsonResponse(detailRow(ID, {}))));
    await waitFor(() => expect(send()).toBeEnabled());
    expect(screen.queryByText(STOP_WAITING)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['500 with a reason', () => jsonResponse({ error: '后端说明' }, 500), '停止请求失败：后端说明（可重试）'],
    ['500 without a body', () => new Response('', { status: 500 }), '停止请求失败：服务器返回 500（可重试）'],
    ['no network', () => Promise.reject(new TypeError('Failed to fetch')), /^停止请求失败：.*网络.*（可重试）$/],
    ['an unknown 200 body', () => jsonResponse({ status: 'ok' }), /^停止请求失败：停止请求已受理但响应状态异常.*（可重试）$/],
  ])('%s is a visible failure that can be tried again', async (_label, answer, text) => {
    const { backend } = await openRunning();
    backend.server.stop = answer;
    await pressStop(backend);
    const alert = await screen.findByRole('alert');
    if (typeof text === 'string') expect(alert.textContent).toBe(text);
    else expect(alert.textContent).toMatch(text);
    expect(stop()).toBeEnabled();

    backend.server.stop = () => {
      backend.server.state = {};
      return stopAnswer('stop_requested')();
    };
    fireEvent.click(rowButton('停止生成'));
    await waitFor(() => expect(stop()).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(backend.stops()).toHaveLength(2);
  });

  it.each(['stop_requested', 'not_found'] as const)(
    '%s followed by an unreadable state is not a failed STOP and is not sent again',
    async (name) => {
      const { backend, textbox } = await openRunning();
      fireEvent.change(textbox, { target: { value: '在吗' } });
      backend.server.stop = () => {
        backend.server.detail = badGateway;
        return stopAnswer(name)();
      };
      await pressStop(backend);
      await screen.findByText(UNREADABLE);
      expect(stop()).toBeNull();
      expect(screen.queryByText(/停止请求失败/)).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      backend.server.state = {};
      backend.server.detail = null;
      await waitFor(() => expect(send()).toBeEnabled(), { timeout: STAGING_REFRESH_MS * 2 });
      expect(backend.stops()).toHaveLength(1);
    },
    SLOW,
  );

  it('STOP is pending only for its own request', async () => {
    const { backend } = await openRunning();
    let answer: (response: Response) => void = () => {};
    backend.server.stop = () => new Promise<Response>((resolve) => (answer = resolve));
    await pressStop(backend);
    await waitFor(() => expect(stop()).toBeDisabled());
    backend.server.detail = () => new Promise<Response>(() => {}); // the read after it hangs
    await act(async () => answer(stopAnswer('stop_requested')()));
    await waitFor(() => expect(stop()).toBeEnabled(), { timeout: 500 });
  });

  it('two clicks in one tick send one STOP; a later one is sent again', async () => {
    const { backend } = await openRunning();
    backend.server.stop = stopAnswer('stop_requested');
    act(() => {
      rowButton('停止生成').click();
      rowButton('停止生成').click();
    });
    await waitFor(() => expect(stop()).toBeEnabled());
    await wait(50);
    expect(backend.stops()).toHaveLength(1);
    fireEvent.click(rowButton('停止生成'));
    await waitFor(() => expect(backend.stops()).toHaveLength(2));
  });

  /** Both conversations run in the background; B answers its STOP with 200. */
  const openBoth = async () => {
    const otherStop = vi.fn<() => Response | Promise<Response>>(stopAnswer('stop_requested'));
    const page = renderWithOther(
      { state: { backend_turn_running: true } },
      { state: { backend_turn_running: true }, stop: otherStop },
    );
    await screen.findByText('A 的消息');
    await screen.findByText(RUNNING);
    return { ...page, otherStop };
  };
  const goTo = async (name: 'A' | 'B') => {
    fireEvent.click(screen.getByText(name === 'A' ? '回 A' : '去 B'));
    await screen.findByText(`${name} 的消息`);
    await waitFor(() => expect(stop()).not.toBeNull());
  };

  it.each([
    ['404 wait', stopAnswer('not_found'), STOP_WAITING],
    ['failure', () => jsonResponse({ error: '后端说明' }, 500), '停止请求失败：后端说明（可重试）'],
  ])('the %s of A shows neither in B nor back in A', async (_label, answer, text) => {
    const { backend } = await openBoth();
    backend.server.stop = answer;
    await pressStop(backend);
    await screen.findByText(text);
    for (const name of ['B', 'A'] as const) {
      await goTo(name);
      await wait(50);
      expect(screen.getByText(RUNNING)).toBeInTheDocument();
      expect(screen.queryByText(text)).toBeNull();
      expect(stop()).toBeEnabled();
    }
  });

  it('a STOP of A still under way leaves B alone, and its late answer shows nowhere', async () => {
    const { backend, otherStop } = await openBoth();
    let answer: (response: Response) => void = () => {};
    backend.server.stop = () => new Promise<Response>((resolve) => (answer = resolve));
    await pressStop(backend);
    await goTo('B');
    expect(stop()).toBeEnabled();
    fireEvent.click(rowButton('停止生成'));
    await waitFor(() => expect(otherStop).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(stop()).toBeEnabled());

    await act(async () => answer(jsonResponse({ error: '后端说明' }, 500)));
    await wait(50);
    expect(screen.queryByRole('alert')).toBeNull();
    await goTo('A');
    await wait(50);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(stop()).toBeEnabled();
    expect(backend.stops()).toHaveLength(1);
  });

  it.each([
    ['200', stopAnswer('stop_requested')],
    ['500', () => jsonResponse({ error: '后端说明' }, 500)],
  ])('the %s of an old STOP of A does not free the one B has under way', async (_label, answerOfA) => {
    const { backend, otherStop } = await openBoth();
    let answerA: (response: Response) => void = () => {};
    let answerB: (response: Response) => void = () => {};
    backend.server.stop = () => new Promise<Response>((resolve) => (answerA = resolve));
    otherStop.mockImplementation(() => new Promise<Response>((resolve) => (answerB = resolve)));
    await pressStop(backend);
    await goTo('B');

    // Hold every query notification back: the button has not caught up, only the guard is left.
    const held: (() => void)[] = [];
    notifyManager.setScheduler((notify) => held.push(notify));
    try {
      rowButton('停止生成').click();
      await waitFor(() => expect(otherStop).toHaveBeenCalledTimes(1));
      await act(async () => answerA(answerOfA()));
      await wait(50);
      expect(stop()).toBeEnabled();
      rowButton('停止生成').click();
      await wait(50);
    } finally {
      notifyManager.setScheduler((notify) => setTimeout(notify, 0)); // the default
      act(() => held.forEach((notify) => notify()));
    }
    expect(otherStop).toHaveBeenCalledTimes(1);
    expect(stop()).toBeDisabled();

    await act(async () => answerB(stopAnswer('stop_requested')()));
    await waitFor(() => expect(stop()).toBeEnabled());
    fireEvent.click(rowButton('停止生成'));
    await waitFor(() => expect(otherStop).toHaveBeenCalledTimes(2));
  });

  it('back in A before the old STOP is answered, a new one can be sent and the old answer stays out', async () => {
    const { backend } = await openBoth();
    let answer: (response: Response) => void = () => {};
    backend.server.stop = () => new Promise<Response>((resolve) => (answer = resolve));
    await pressStop(backend);
    await goTo('B');
    await goTo('A');
    expect(stop()).toBeEnabled();
    const answerOld = answer;
    fireEvent.click(rowButton('停止生成'));
    await waitFor(() => expect(backend.stops()).toHaveLength(2));
    await waitFor(() => expect(stop()).toBeDisabled());
    await act(async () => answerOld(jsonResponse({ error: '后端说明' }, 500)));
    await wait(50);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(stop()).toBeDisabled(); // still waiting for its own answer
    await act(async () => answer(stopAnswer('stop_requested')()));
    await waitFor(() => expect(stop()).toBeEnabled());
  });

  it('a local async turn keeps its own STOP with the token and hides the background line', async () => {
    saveTransportPreference('async');
    const { backend, textbox } = await openPage({
      routes: [
        { test: `${CHAT}status/`, handler: () => jsonResponse({ status: 'processing', events: [], cursor: 0 }) },
      ],
    });
    backend.server.chat = () => {
      backend.server.state = { backend_turn_running: true };
      return jsonResponse({ message_id: 'tok60abc', status: 'processing' });
    };
    fireEvent.change(textbox, { target: { value: '在吗' } });
    pressSend(textbox);
    await waitFor(() => expect(backend.posts()).toBe(1));
    returnToTab();
    await wait(200);
    expect(screen.queryByText(RUNNING)).toBeNull();
    backend.server.stop = stopAnswer('stop_requested');
    fireEvent.click(rowButton('停止生成'));
    await waitFor(() => expect(backend.stops()).toHaveLength(1));
    expect(backend.stops()[0].url.search).toBe('?message_id=tok60abc');
  });
});
