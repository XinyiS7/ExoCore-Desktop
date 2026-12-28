import { StrictMode, type ReactNode } from 'react';
import { act, fireEvent, renderHook, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMessageRow, retryInlineSpeak } from '../features/chat/api';
import { ConversationPage } from '../features/chat/ConversationPage';
import { patchMessageAcrossPages, queryKeys } from '../features/chat/queries';
import {
  SPEAK_RETRY_STALE_UI_MS,
  useInlineSpeakController,
} from '../features/chat/inlineTags/useInlineSpeakController';
import type { MessagePage, MessageRow, MessageView } from '../features/chat/types';
import {
  ensureTestLocalStorage,
  installFetch,
  installRuntimeFetch,
  jsonResponse,
  renderV4,
  runtimeTestPreset,
  unmockFetch,
} from './helpers';
import { inlineState } from './inlineStateFixture';

/** #176 C2 — asking for a `<speak>` voice again, and following one the backend is making (Plan §5.3). */

ensureTestLocalStorage();

const A = 41;
const B = 42;
const MSG = 801;

const attempt = (tag_index: number, status: string, error_code: string | null = null) => ({
  tag_index,
  status,
  error_code,
  retryable: status === 'failed' || status === 'unrendered',
});

const voice = (id: number, inline_tag_index: number | null) => ({
  key: `assistant_artifact:${id}`,
  surface: 'voice',
  owner: 'send_voice_msg',
  position: id,
  label: '语音消息',
  card: null,
  media: {
    ref: { type: 'message_attachment', id },
    kind: 'audio',
    source: 'voice_msg',
    status: 'ready',
    position: 0,
    display_name: `voice-${id}`,
    mime_type: 'audio/wav',
    file_size: 2048,
    content_url: `/api/agents/conversations/${A}/message-attachments/${id}/content/`,
    duration_ms: 1200,
    error_code: null,
  },
  inline_tag_index,
});

const wireRow = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  role: 'assistant',
  content: `消息${id}`,
  reasoning_content: null,
  platform: null,
  model_version: null,
  token_count: null,
  index_in_session: id,
  attachment_ids: [],
  attachments: [],
  attachments_meta: null,
  created_at: '2026-12-28T10:00:00Z',
  ...over,
});

const view = (id: number, over: Record<string, unknown> = {}): MessageView =>
  normalizeMessageRow(wireRow(id, over) as unknown as MessageRow);

const rendered = (tag = 0, id = 90) => ({
  status: 'rendered',
  inline_speak: attempt(tag, 'rendered'),
  presentation: voice(id, tag),
});

const failure = (code: string, tag = 0) => ({
  status: 'failed',
  code,
  error: '后端文案',
  inline_speak: attempt(tag, 'failed', code),
});

const RETRY = `/api/agents/conversations/${A}/messages/${MSG}/speak/0/retry/`;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  unmockFetch();
  window.localStorage.clear();
});

describe('retryInlineSpeak', () => {
  const ask = async (body: unknown, status = 200) => {
    const { calls } = installFetch([{ test: RETRY, method: 'POST', handler: () => jsonResponse(body, status) }]);
    const outcome = await retryInlineSpeak(A, MSG, 0);
    expect(calls).toHaveLength(1);
    expect(calls[0].init?.body).toBeUndefined();
    return outcome;
  };

  it('200 with a matching attempt and voice', async () => {
    expect(await ask(rendered())).toMatchObject({
      kind: 'rendered',
      attempt: { tagIndex: 0, status: 'rendered' },
      presentation: { inlineTagIndex: 0, media: { key: 'message_attachment:90' } },
    });
  });

  it.each([
    ['nothing', {}],
    ['another status', { ...rendered(), status: 'failed' }],
    ['no voice', { ...rendered(), presentation: null }],
    ['the voice of another tag', { ...rendered(), presentation: voice(90, 1) }],
    ['the attempt of another tag', { ...rendered(), inline_speak: attempt(1, 'rendered') }],
  ])('200 with %s is not a success', async (_label, body) => {
    expect((await ask(body)).kind).toBe('malformed_response');
  });

  it.each([
    [422, 'voice_not_configured'],
    [500, 'artifact_publish_failed'],
    [502, 'synthesis_failed'],
    [503, 'runtime_unavailable'],
    [504, 'generation_timeout'],
  ])('%i with a failed attempt', async (status, code) => {
    expect(await ask(failure(code), status)).toEqual({
      kind: 'failed',
      attempt: { tagIndex: 0, status: 'failed', errorCode: code, retryable: true },
    });
  });

  it.each([
    [500, { code: 'artifact_publish_failed', inline_speak: null }, { kind: 'failed_unpersisted', code: 'artifact_publish_failed' }],
    [422, { code: 'speak_tag_not_closed', error: '未闭合' }, { kind: 'stale_or_ineligible', message: '未闭合' }],
    [404, { code: 'not_found', error: '没有了' }, { kind: 'stale_or_ineligible', message: '没有了' }],
    [409, { code: 'speak_content_changed', error: '改了', inline_speak: null }, { kind: 'content_changed', message: '改了' }],
    [409, { code: 'speak_retry_in_progress', error: 'x' }, { kind: 'in_progress', message: '该段语音仍在后台合成中，请稍后再试' }],
    [409, { code: 'speak_retry_superseded', error: '被接管' }, { kind: 'superseded', message: '被接管' }],
    [409, { code: 'conversation_deleting', error: '删除中' }, { kind: 'rejected', message: '删除中' }],
    [502, '<html>bad gateway</html>', { kind: 'transport_error', message: '网络连接异常，请检查服务后重试' }],
  ])('%i %j', async (status, body, expected) => {
    expect(await ask(body, status)).toMatchObject(expected);
  });

  it('no answer at all', async () => {
    installFetch([
      {
        test: RETRY,
        handler: () => {
          throw new TypeError('Failed to fetch');
        },
      },
    ]);
    expect((await retryInlineSpeak(A, MSG, 0)).kind).toBe('transport_error');
  });
});

it('patchMessageAcrossPages replaces the one row and keeps every other page', () => {
  const client = new QueryClient();
  const page = (messages: MessageView[], offset: number): MessagePage => ({ messages, offset, hasMore: false, totalCount: 2 });
  const pages = [page([view(802)], 0), page([view(MSG)], 1)];
  client.setQueryData(queryKeys.messages(A), { pages, pageParams: [0, 1] });

  patchMessageAcrossPages(client, A, MSG, (row) => ({ ...row, content: 'new' }));

  const after = client.getQueryData<InfiniteData<MessagePage, number>>(queryKeys.messages(A));
  expect(after?.pages[1].messages[0].content).toBe('new');
  expect(after?.pages[0]).toBe(pages[0]);
});

// ── On the page ───────────────────────────────────────────────────────────

const flush = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/** Two conversations; A's older page is loaded on demand. `answers` are what the POST gives. */
function startBackend(target: Record<string, unknown>) {
  const server = {
    rows: {
      [A]: [wireRow(700), wireRow(MSG, target), wireRow(802, { content: '<speak>别的</speak>', inline_speaks: [attempt(0, 'unrendered')] })],
      [B]: [wireRow(900, { content: 'B的消息' })],
    } as Record<number, Record<string, unknown>[]>,
    historyDown: false,
    settle: (_response: Response | Error) => undefined as void,
    reads: (id: number) => calls.filter((c) => c.url.pathname === `/api/agents/chat/${id}/`).length,
    posts: () => calls.filter((c) => c.init?.method === 'POST' && c.url.pathname.endsWith('/retry/')),
  };
  const { calls } = installRuntimeFetch([
    { test: '/api/agents/presets/', handler: () => jsonResponse([runtimeTestPreset(5)]) },
    {
      test: /^\/api\/agents\/conversations\/4[12]\/$/,
      handler: (url) =>
        jsonResponse({
          id: Number(url.pathname.split('/').at(-2)),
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
          inline_state: inlineState(),
        }),
    },
    {
      test: /^\/api\/agents\/chat\/4[12]\/$/,
      method: 'GET',
      handler: (url) => {
        if (server.historyDown) return jsonResponse({ error: 'x' }, 502);
        const rows = server.rows[Number(url.pathname.split('/').at(-2))];
        return jsonResponse({ messages: rows, total_count: rows.length, has_more: false });
      },
    },
    {
      test: /\/speak\/\d+\/retry\/$/,
      method: 'POST',
      handler: () =>
        new Promise<Response>((resolve, reject) => {
          server.settle = (answer) => (answer instanceof Error ? reject(answer) : resolve(answer));
        }),
    },
  ]);
  return server;
}

async function openPage(server: ReturnType<typeof startBackend>) {
  const utils = renderV4(
    <>
      <Link to={`/chat/${A}`}>去A</Link>
      <Link to={`/chat/${B}`}>去B</Link>
      <Routes>
        <Route path="/chat/:conversationId" element={<ConversationPage />} />
      </Routes>
    </>,
    [`/chat/${A}`],
  );
  await flush(50);
  return {
    ...utils,
    card: () => document.querySelector(`[data-message-id="${MSG}"] [data-itag="speak"]`) as HTMLElement | null,
    label: () => document.querySelector(`[data-message-id="${MSG}"] .app-itag-speak-label`)?.textContent,
    note: () => document.querySelector(`[data-message-id="${MSG}"] .app-itag-speak-note`)?.textContent,
    button: () =>
      document.querySelector(`[data-message-id="${MSG}"] [data-itag="speak"] button`) as HTMLButtonElement | null,
    answer: async (response: Response | Error) => {
      server.settle(response);
      await flush(50);
    },
  };
}

const FAILED_TARGET = {
  content: '开头<speak>你好</speak>',
  inline_speaks: [attempt(0, 'failed', 'synthesis_failed')],
  presentations: [voice(11, null)],
};

const go = async (name: string) => {
  fireEvent.click(screen.getByRole('link', { name }));
  await flush(50);
};

describe('asking again on the page', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('one empty POST; busy at once; the voice takes the place of the card and nothing else moves', async () => {
    const server = startBackend(FAILED_TARGET);
    const page = await openPage(server);
    const reads = server.reads(A);
    const button = page.button() as HTMLButtonElement;
    act(() => {
      button.click();
      button.click();
    });
    expect(page.label()).toBe('正在重新合成…');
    expect(server.posts().map((c) => [c.url.pathname, c.init?.body])).toEqual([[RETRY, undefined]]);

    await page.answer(jsonResponse(rendered()));
    expect(page.card()?.querySelector('audio')?.getAttribute('src')).toContain('/90/content/');
    const message = document.querySelector(`[data-message-id="${MSG}"]`) as HTMLElement;
    expect(message.querySelector('[data-testid="message-presentation-media"] audio')?.getAttribute('src')).toContain('/11/content/');
    expect(message.querySelector('.app-md')?.textContent).toContain('开头');
    expect(screen.getByRole('button', { name: '语音尚未生成 · 点击合成' })).toBeTruthy();
    expect(server.reads(A)).toBe(reads);
  });

  it('a recorded failure updates the card in place', async () => {
    const server = startBackend(FAILED_TARGET);
    const page = await openPage(server);
    fireEvent.click(page.button() as HTMLButtonElement);
    await page.answer(jsonResponse(failure('runtime_unavailable'), 503));
    expect(page.label()).toBe('语音服务暂时不可用，请稍后重试');
    expect(page.button()?.textContent).toBe('重试');
  });

  it('offline: unlocked with a hint, the history stays on screen though its re-read fails too', async () => {
    const server = startBackend(FAILED_TARGET);
    const page = await openPage(server);
    const player = document.querySelector('audio');
    const reads = server.reads(A);
    fireEvent.click(page.button() as HTMLButtonElement);
    server.historyDown = true;
    await page.answer(new TypeError('Failed to fetch'));

    expect(server.reads(A)).toBe(reads + 1);
    expect(page.note()).toBe('网络连接异常，请检查服务后重试');
    expect(page.button()?.disabled).toBe(false);
    expect(document.querySelector('audio')).toBe(player);
    expect(screen.getByText(/消息记录同步失败/)).toBeTruthy();
    expect(server.posts()).toHaveLength(1);

    server.historyDown = false;
    fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
    await flush(50);
    expect(screen.queryByText(/消息记录同步失败/)).toBeNull();
  });

  it('500 without an attempt: nothing is made up, the code is shown, the history is read again', async () => {
    const server = startBackend(FAILED_TARGET);
    const page = await openPage(server);
    const reads = server.reads(A);
    fireEvent.click(page.button() as HTMLButtonElement);
    await page.answer(
      jsonResponse({ status: 'failed', code: 'artifact_publish_failed', error: 'x', inline_speak: null }, 500),
    );
    expect(page.label()).toBe('语音合成失败，可点击重试');
    expect(page.note()).toBe('音频保存失败，可点击重试');
    expect(page.card()?.textContent).toContain('code: artifact_publish_failed');
    expect(page.card()?.querySelector('audio')).toBeNull();
    expect(server.reads(A)).toBe(reads + 1);
  });

  it.each([
    [404, { code: 'not_found', error: '未找到对应的语音消息' }],
    [422, { code: 'speak_tag_not_closed', error: '语音标签未闭合，无法合成' }],
    [409, { code: 'speak_content_changed', error: '消息内容已修改，请重新合成', inline_speak: null }],
    [409, { code: 'speak_retry_superseded', error: '该次重试已被更新的请求接管' }],
    [200, { status: 'rendered' }],
  ])('%i %j: a hint and one re-read, never a second POST; an outdated card goes', async (status, body) => {
    const server = startBackend(FAILED_TARGET);
    const page = await openPage(server);
    const reads = server.reads(A);
    fireEvent.click(page.button() as HTMLButtonElement);
    await page.answer(jsonResponse(body, status));
    expect(page.note()).toBe('error' in body ? body.error : '语音响应格式异常，正在同步最新状态');
    expect(page.button()?.disabled).toBe(false);
    expect(server.reads(A)).toBe(reads + 1);

    fireEvent.click(page.button() as HTMLButtonElement);
    server.rows[A][1] = wireRow(MSG, { content: '已经改掉了' });
    await page.answer(jsonResponse(body, status));
    expect(page.card()).toBeNull();
    expect(server.posts()).toHaveLength(2);
  });

  it.each([
    ['200', () => jsonResponse(rendered())],
    ['404', () => jsonResponse({ code: 'not_found', error: 'x' }, 404)],
    ['409', () => jsonResponse({ code: 'speak_content_changed', error: 'x', inline_speak: null }, 409)],
    ['422', () => jsonResponse({ code: 'invalid_speak_content', error: 'x' }, 422)],
    ['500 null', () => jsonResponse({ code: 'artifact_publish_failed', inline_speak: null }, 500)],
    ['offline', () => new TypeError('Failed to fetch')],
  ])('A → B → A, answered with %s meanwhile: B is not read, A shows the truth', async (_label, response) => {
    const server = startBackend(FAILED_TARGET);
    const page = await openPage(server);
    fireEvent.click(page.button() as HTMLButtonElement);
    await go('去B');
    expect(screen.getByText('B的消息')).toBeTruthy();
    const readsB = server.reads(B);
    const readsA = server.reads(A);

    server.rows[A][1] = wireRow(MSG, {
      ...FAILED_TARGET,
      inline_speaks: [attempt(0, 'rendered')],
      presentations: [voice(90, 0)],
    });
    await page.answer(response());
    expect(server.reads(B)).toBe(readsB);
    expect(server.reads(A)).toBe(readsA);
    expect(screen.queryByRole('status', { name: /语音/ })).toBeNull();

    await go('去A');
    expect(page.card()?.querySelector('audio')?.getAttribute('src')).toContain('/90/content/');
  });
});

describe('following a voice the backend is making', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('re-reads every 2s until it is done, then stops', async () => {
    const server = startBackend({ ...FAILED_TARGET, inline_speaks: [attempt(0, 'retrying')] });
    const page = await openPage(server);
    expect(page.label()).toBe('正在重新合成…');
    const reads = server.reads(A);
    await flush(2000);
    await flush(2000);
    expect(server.reads(A)).toBe(reads + 2);

    server.rows[A][1] = wireRow(MSG, { ...FAILED_TARGET, inline_speaks: [attempt(0, 'failed', 'generation_timeout')] });
    await flush(2000);
    expect(page.label()).toBe('语音合成超时，可点击重试');
    const settled = server.reads(A);
    await flush(10_000);
    expect(server.reads(A)).toBe(settled);
    expect(server.posts()).toHaveLength(0);
  });

  it('a failed re-read is a hint on the card; the next beat reads again', async () => {
    const server = startBackend({ ...FAILED_TARGET, inline_speaks: [attempt(0, 'retrying')] });
    const page = await openPage(server);
    const card = page.card();
    server.historyDown = true;
    await flush(2050);
    expect(page.note()).toBe('语音状态同步失败，正在重试');
    expect(page.card()).toBe(card);

    server.historyDown = false;
    await flush(2050);
    expect(page.note()).toBeUndefined();
    expect(page.label()).toBe('正在重新合成…');
    expect(server.posts()).toHaveLength(0);
  });

  it('409 in progress from another device turns into following it', async () => {
    const server = startBackend(FAILED_TARGET);
    const page = await openPage(server);
    fireEvent.click(page.button() as HTMLButtonElement);
    server.rows[A][1] = wireRow(MSG, { ...FAILED_TARGET, inline_speaks: [attempt(0, 'retrying')] });
    await page.answer(jsonResponse({ code: 'speak_retry_in_progress', error: 'x' }, 409));
    expect(page.label()).toBe('正在重新合成…');
    const reads = server.reads(A);
    await flush(2050);
    expect(server.reads(A)).toBe(reads + 1);
  });

  it('after 65s it can be asked again; still in progress unlocks at once and does not wait anew', async () => {
    const server = startBackend({ ...FAILED_TARGET, inline_speaks: [attempt(0, 'retrying')] });
    const page = await openPage(server);
    await flush(SPEAK_RETRY_STALE_UI_MS);
    expect(page.label()).toBe('语音合成等待超时，可尝试重新合成');

    fireEvent.click(page.button() as HTMLButtonElement);
    expect(page.label()).toBe('正在重新合成…');
    await page.answer(jsonResponse({ code: 'speak_retry_in_progress', error: 'x' }, 409));
    expect(page.button()?.textContent).toBe('重新合成');
    expect(page.note()).toBe('该段语音仍在后台合成中，请稍后再试');

    fireEvent.click(page.button() as HTMLButtonElement);
    await page.answer(jsonResponse(rendered()));
    expect(page.card()?.querySelector('audio')).not.toBeNull();
    expect(server.posts()).toHaveLength(2);
  });
});

// ── The clock alone ───────────────────────────────────────────────────────

describe('the 65s wait', () => {
  let visibility: DocumentVisibilityState;
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  });

  const show = (state: DocumentVisibilityState) =>
    act(async () => {
      visibility = state;
      document.dispatchEvent(new Event('visibilitychange'));
    });

  const RETRYING = [view(MSG, { inline_speaks: [attempt(0, 'retrying')] })];

  function follow(initial: { rows?: readonly MessageView[]; isFetchingMessages?: boolean } = {}) {
    const refetchCurrentPages = vi.fn(async () => ({ isError: false }));
    const client = new QueryClient();
    const hook = renderHook(
      (props: { rows: readonly MessageView[]; isFetchingMessages: boolean }) =>
        useInlineSpeakController({ conversationId: A, refetchCurrentPages, ...props }),
      {
        initialProps: { rows: RETRYING, isFetchingMessages: false, ...initial },
        wrapper: ({ children }: { children?: ReactNode }) => (
          <StrictMode>
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
          </StrictMode>
        ),
      },
    );
    return { ...hook, refetchCurrentPages, stale: () => hook.result.current.getSpeakUiState(MSG, 0).staleRetrying };
  }

  it('ends at exactly 65,000ms though the data never changes, and the clock stops', async () => {
    const page = follow();
    await flush(64_999);
    expect(page.stale()).toBe(false);
    await flush(1);
    expect(page.stale()).toBe(true);
    const reads = page.refetchCurrentPages.mock.calls.length;
    expect(reads).toBe(32);
    await flush(20_000);
    expect(page.refetchCurrentPages).toHaveBeenCalledTimes(reads);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a hidden page asks for nothing; shown again it judges the time and reads once', async () => {
    const page = follow();
    await show('hidden');
    await flush(66_000);
    expect(page.refetchCurrentPages).not.toHaveBeenCalled();
    await show('visible');
    expect(page.stale()).toBe(true);
    expect(page.refetchCurrentPages).toHaveBeenCalledTimes(1);
  });

  it('shown again within the wait: reads at once and keeps following', async () => {
    const page = follow();
    await show('hidden');
    await flush(10_000);
    await show('visible');
    expect(page.stale()).toBe(false);
    expect(page.refetchCurrentPages).toHaveBeenCalledTimes(1);
    await flush(2000);
    expect(page.refetchCurrentPages).toHaveBeenCalledTimes(2);
  });

  it('leaves a read under way alone', async () => {
    const page = follow({ isFetchingMessages: true });
    await flush(4000);
    expect(page.refetchCurrentPages).not.toHaveBeenCalled();
    page.rerender({ rows: RETRYING, isFetchingMessages: false });
    await flush(2000);
    expect(page.refetchCurrentPages).toHaveBeenCalledTimes(1);
  });

  it('unmounting leaves no timer and no listener', async () => {
    const page = follow();
    page.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await show('visible');
    expect(page.refetchCurrentPages).not.toHaveBeenCalled();
  });
});
