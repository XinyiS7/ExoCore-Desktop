import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { Link, Route, Routes } from 'react-router-dom';
import { ConversationPage } from '../features/chat/ConversationPage';
import { NotificationRuntime } from '../features/notifications/NotificationRuntime';
import { STAGING_REFRESH_MS } from '../features/chat/queries';
import { installRuntimeFetch, jsonResponse, renderV4, runtimeTestPreset, unmockFetch } from './helpers';
import { inlineState } from './inlineStateFixture';

/**
 * #176 — the page brings the timeline in line by itself. What it reads for that
 * counts only if nothing changed the shown history since the read was asked for,
 * whoever changed it. Each case here is one way of changing it.
 */

const ID = 60;
const CHAT = `/api/agents/chat/${ID}/`;
const DETAIL = `/api/agents/conversations/${ID}/`;
const REPLY = '后台写好了';
const SLOW = 20_000;
const SYNC_FAILED = '消息记录同步失败，正在自动重试';
const EDITOR = /^编辑(回复| .+ 消息)$/;
const EDIT = /^编辑此条(回复| .+ 消息)$/;

function startBackend(texts: string[], pageSize: number, running: boolean) {
  const row = (content: string, index: number) => ({
    id: 501 + index,
    role: index % 2 === 0 ? 'user' : 'assistant',
    content,
    created_at: '2026-12-26T10:00:00+00:00',
    index_in_session: index,
  });
  const server = {
    running,
    arrived: null as number | null,
    rows: texts.map(row),
    add: (content: string) => server.rows.push({ ...row(content, server.rows.length), role: 'assistant' }),
    /** Takes the next history reads (`offset` tells which) out of the normal flow. */
    hold: null as ((offset: number) => boolean) | null,
    held: [] as (() => Promise<void>)[],
  };
  const { calls } = installRuntimeFetch([
    { test: '/api/agents/presets/', handler: () => jsonResponse([runtimeTestPreset(5)]) },
    {
      test: DETAIL,
      handler: () =>
        jsonResponse({
          id: ID,
          name: 'conv',
          created_at: '2026-09-01T10:00:00Z',
          frozen_project_ids: [],
          project: 0,
          project_name: null,
          agent_type: 'standard',
          agent_preset_id: 5,
          last_message_at: null,
          thinking_level: 'auto',
          memory_injection_enabled: null,
          is_prime: false,
          inline_state: inlineState({ backend_turn_running: server.running }),
        }),
    },
    {
      test: '/api/push/assistant-arrivals/',
      handler: (url) => {
        const id = url.searchParams.get('after') === '10' ? server.arrived : null;
        const event = {
          kind: 'assistant-message-arrived',
          version: 1,
          event_id: 11,
          message_id: id,
          conversation_id: ID,
          agent: { id: 5, name: 'Agent' },
          title_hint: 'Agent',
          preview: { policy: 'bounded_text', text: 'x', truncated: false },
          register_ack: null,
          ignore: { allowed: true },
          committed_at: '2026-12-26T10:00:00Z',
          dedupe_key: `assistant-message:${id}`,
          target: { kind: 'conversation_message', conversation_id: ID, message_id: id },
        };
        return jsonResponse({ events: id === null ? [] : [event], next_cursor: id === null ? 10 : 11, has_more: false });
      },
    },
    {
      test: CHAT,
      method: 'GET',
      handler: (url) => {
        const offset = Number(url.searchParams.get('offset') ?? 0);
        const end = server.rows.length - offset;
        const start = Math.max(0, end - (offset === 0 ? pageSize : 250));
        // Written down now: a held answer tells what the history was when asked.
        const answer = jsonResponse({
          messages: server.rows.slice(start, end),
          total_count: server.rows.length,
          has_more: start > 0,
        });
        if (!server.hold?.(offset)) return answer;
        return new Promise<Response>((resolve) => {
          server.held.push(() => act(async () => resolve(answer)));
        });
      },
    },
    {
      test: new RegExp(`^${DETAIL}messages/\\d+/$`),
      method: 'PATCH',
      handler: (url, init) => {
        const target = server.rows.find((r) => r.id === Number(url.pathname.split('/').at(-2)));
        if (!target) return jsonResponse({ error: 'x' }, 404);
        target.content = (JSON.parse(String(init?.body)) as { content: string }).content;
        return jsonResponse(target);
      },
    },
    {
      test: `${DETAIL}attachments/`,
      method: 'GET',
      handler: () =>
        jsonResponse([
          { source: 'user', id: 1, display_name: 'f1.png', original_filename: 'f1.png', mime_type: 'image/png', file_size: 16, created_at: '2026-09-01T10:00:00Z' },
        ]),
    },
    {
      test: `${DETAIL}attachments/delete/`,
      method: 'DELETE',
      handler: () => {
        server.rows[0].content = '附件已移除的消息';
        return new Response(null, { status: 204 });
      },
    },
  ]);
  return {
    server,
    /** Reads of the newest window. */
    windows: () => calls.filter((c) => c.url.pathname === CHAT && (c.url.searchParams.get('offset') ?? '0') === '0').length,
  };
}

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

function scrollReader(position: 'up' | 'bottom') {
  const el = document.querySelector('.app-msg')?.closest('.app-scroll') as HTMLElement;
  Object.defineProperty(el, 'scrollHeight', { value: 2000, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: 500, configurable: true });
  el.scrollTop = position === 'up' ? 100 : 1500;
  fireEvent.scroll(el);
}

async function openPage(texts: string[], pageSize = 50, running = true) {
  const backend = startBackend(texts, pageSize, running);
  renderV4(
    <NotificationRuntime>
      <Link to={`/chat/${ID}?message=501`}>跳到最早</Link>
      <Routes>
        <Route path="/chat/:conversationId" element={<ConversationPage />} />
      </Routes>
    </NotificationRuntime>,
    [`/chat/${ID}`],
  );
  await screen.findByText(texts.at(-1) as string);
  if (running) await screen.findByText('后台回复进行中，结束后可继续发送');
  return backend;
}

/** The background turn ends; the read that follows is held. Returns how to land it. */
async function holdSync({ server, windows }: Awaited<ReturnType<typeof openPage>>) {
  const before = windows();
  const heldBefore = server.held.length;
  const others = server.hold;
  server.hold = (offset) => offset === 0 || (others?.(offset) ?? false);
  server.add(REPLY);
  server.running = false;
  await waitFor(() => expect(windows()).toBe(before + 1), { timeout: STAGING_REFRESH_MS * 2 });
  server.hold = others;
  return server.held[heldBefore];
}

/** The debt is paid by one more read, and then it is quiet. */
async function convergesOnce({ windows }: { windows: () => number }, before: number) {
  expect(screen.queryByText(SYNC_FAILED)).toBeNull(); // discarding is not a failure
  expect(await screen.findByText(REPLY, {}, { timeout: STAGING_REFRESH_MS * 2 })).toBeInTheDocument();
  await wait(STAGING_REFRESH_MS * 1.5);
  expect(windows()).toBe(before + 1);
  expect(screen.getByText(REPLY)).toBeInTheDocument();
}

const originalScrollIntoView = Element.prototype.scrollIntoView;
beforeEach(() => {
  window.localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  unmockFetch();
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = originalScrollIntoView;
});

describe('a timeline read outdated by a change of the history', () => {
  it('an edited reply stays edited', async () => {
    const backend = await openPage(['问题', '原来的回复']);
    const landOld = await holdSync(backend);
    const before = backend.windows();
    await waitFor(() => expect(screen.getByRole('button', { name: EDIT })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: EDIT }));
    fireEvent.change(screen.getByRole('textbox', { name: EDITOR }), { target: { value: '改过的回复' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: EDITOR })).toBeNull());
    expect(screen.getByText('改过的回复')).toBeInTheDocument();

    await landOld();
    expect(screen.getByText('改过的回复')).toBeInTheDocument();
    expect(screen.queryByText('原来的回复')).toBeNull();
    await convergesOnce(backend, before);
    expect(screen.getByText('改过的回复')).toBeInTheDocument();
  }, SLOW);

  it.each(['still under way', 'done'])('a deleted attachment stays deleted (its own re-read %s)', async (reread) => {
    const backend = await openPage(['带附件的消息', '回复']);
    const { server, windows } = backend;
    fireEvent.click(screen.getByRole('button', { name: '展开附件管理' }));
    await screen.findByRole('button', { name: '删除附件 f1.png' });
    const landOld = await holdSync(backend);
    const before = windows();
    if (reread === 'still under way') server.hold = (offset) => offset === 0;
    await waitFor(() => expect(screen.getByRole('button', { name: '删除附件 f1.png' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '删除附件 f1.png' }));
    await waitFor(() => expect(windows()).toBe(before + 1));
    server.hold = null;
    if (reread === 'done') await screen.findByText('附件已移除的消息');

    await landOld();
    if (reread === 'done') expect(screen.getByText('附件已移除的消息')).toBeInTheDocument();
    else {
      expect(screen.queryByText(REPLY)).toBeNull(); // the old page is not shown
      await server.held.at(-1)?.();
    }
    await convergesOnce(backend, before + 1);
    expect(screen.getByText('附件已移除的消息')).toBeInTheDocument();
    expect(screen.queryByText('带附件的消息')).toBeNull();
  }, SLOW);

  it('older messages brought in by a jump stay', async () => {
    const backend = await openPage(['最早的问题', '最早的回复', '问题', '回复'], 2);
    expect(screen.queryByText('最早的问题')).toBeNull();
    const landOld = await holdSync(backend);
    const before = backend.windows();
    fireEvent.click(screen.getByText('跳到最早'));
    await screen.findByText('最早的问题');
    await waitFor(() => expect(document.querySelector('.app-msg--flash')).not.toBeNull());

    await landOld();
    expect(screen.getByText('最早的问题')).toBeInTheDocument();
    scrollReader('up');
    await wait(STAGING_REFRESH_MS * 1.5);
    expect(screen.getByText('最早的问题')).toBeInTheDocument();
    expect(backend.windows()).toBe(before);
    scrollReader('bottom');
    await convergesOnce(backend, before);
  }, SLOW);

  it('no read starts while older messages are being loaded, whose landing would undo it', async () => {
    const backend = await openPage(['最早的问题', '最早的回复', '问题', '回复'], 2);
    const { server, windows } = backend;
    server.hold = (offset) => offset > 0;
    fireEvent.click(screen.getByRole('button', { name: '加载更早消息' }));
    await waitFor(() => expect(server.held).toHaveLength(1));
    const before = windows();
    server.add(REPLY);
    server.running = false;
    await waitFor(() => expect(screen.queryByText('后台回复进行中，结束后可继续发送')).toBeNull(), { timeout: STAGING_REFRESH_MS * 2 });
    await wait(STAGING_REFRESH_MS * 1.2);
    expect(windows()).toBe(before);
    server.hold = null;
    await server.held[0]();
    await convergesOnce(backend, before);
  }, SLOW);

  it('the read made for an arrival does not bring a deleted attachment back', async () => {
    const backend = await openPage(['带附件的消息', '回复'], 50, false);
    const { server } = backend;
    fireEvent.click(screen.getByRole('button', { name: '展开附件管理' }));
    await screen.findByRole('button', { name: '删除附件 f1.png' });
    await wait(100); // the first arrivals poll has set its cursor
    server.hold = (offset) => offset === 0;
    server.add(REPLY);
    server.arrived = server.rows.at(-1)?.id ?? null;
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(server.held.length).toBeGreaterThan(0));
    await wait(100);
    server.hold = null;
    fireEvent.click(screen.getByRole('button', { name: '删除附件 f1.png' }));
    await screen.findByText('附件已移除的消息');

    for (const land of server.held) await land();
    expect(screen.getByText('附件已移除的消息')).toBeInTheDocument();
    expect(screen.queryByText('带附件的消息')).toBeNull();
    expect(screen.getByText(REPLY)).toBeInTheDocument();
  }, SLOW);
});
