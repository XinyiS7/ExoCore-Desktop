import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Link, Route, Routes } from 'react-router-dom';
import { ConversationPage } from '../features/chat/ConversationPage';
import { useComposeAttachments } from '../features/chat/attachments/useComposeAttachments';
import { queryKeys, STAGING_REFRESH_MS } from '../features/chat/queries';
import { saveTransportPreference } from '../features/chat/runtime/storage';
import type { ConversationDetail } from '../features/chat/types';
import contract from './fixtures/inline_tags_contract_v1.json';
import { installFetch, jsonResponse, renderV4, RUNTIME_TEST_MODEL_CATALOG, runtimeTestPreset, unmockFetch } from './helpers';
import { inlineState } from './inlineStateFixture';

/** #176 — a recording is uploaded once, becomes an ordinary attachment, and goes out through the ordinary send. */

const A = 60;
const B = 61;
const SLOW = 20_000;
const CREATED_AT = '2026-12-26T10:00:00+00:00';
const BAD_GATEWAY = () => jsonResponse({ error: 'x' }, 502);

type Answer = () => Response | Promise<Response>;

const uploaded = (ids: number[]) =>
  jsonResponse(
    {
      attachments: [],
      failures: [],
      results: ids.map((id, input_index) => ({
        input_index,
        status: 'ok',
        attachment: { id, display_name: `f${id}`, original_filename: `f${id}`, mime_type: 'audio/webm', file_size: 5 },
        diagnostics: [],
      })),
    },
    201,
  );

const rejectedUpload = (code: string) =>
  jsonResponse(
    {
      attachments: [],
      results: [{ input_index: 0, status: 'failed', attachment: null, diagnostics: [{ stage: 'preflight', code, message: 'x', level: 'error' }] }],
    },
    422,
  );

const sse = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
const sseError = () => sse('event: error\ndata: {"code":"service_unavailable","message":"模型不可用"}\n\n');

/** A promise the test lands itself. */
function held() {
  let land!: (response: Response) => void;
  const promise = new Promise<Response>((resolve) => (land = resolve));
  return { answer: () => promise, land: (response: Response) => act(async () => land(response)) };
}

function startBackend({ managedRuntime = false } = {}) {
  let nextAttachment = 11;
  const conversationOf = (id: number) => ({
    state: {} as Record<string, unknown>,
    rows: [{ id: id * 10, role: 'user', content: `会话 ${id} 的消息`, created_at: CREATED_AT, index_in_session: 0 }] as Record<string, unknown>[],
    /** Overrides; `null` = the normal answer. */
    detail: null as Answer | null,
    upload: null as Answer | null,
    window: null as Answer | null,
    dismiss: null as Answer | null,
    chat: null as ((body: Record<string, unknown>) => Response | Promise<Response>) | null,
    uploads: 0,
    details: 0,
    windows: 0,
    posts: [] as Record<string, unknown>[],
  });
  const servers: Record<number, ReturnType<typeof conversationOf>> = { [A]: conversationOf(A), [B]: conversationOf(B) };
  const of = (url: URL) => servers[Number(/\/(\d+)\//.exec(url.pathname)?.[1])];
  const detailBody = (id: number) => ({
    id,
    name: `conv ${id}`,
    created_at: CREATED_AT,
    frozen_project_ids: [],
    project: 0,
    project_name: null,
    agent_type: 'standard',
    agent_preset_id: 5,
    last_message_at: null,
    thinking_level: 'auto',
    memory_injection_enabled: null,
    is_prime: false,
    inline_state: inlineState(servers[id].state),
  });
  const endpoint = RUNTIME_TEST_MODEL_CATALOG.endpoints[0];
  const catalog = {
    ...RUNTIME_TEST_MODEL_CATALOG,
    models: RUNTIME_TEST_MODEL_CATALOG.models.map((model) => ({ ...model, abilities: ['fc', 'audio'] })),
    endpoints: [
      managedRuntime
        ? { ...endpoint, execution_type: 'managed_runtime', attachment_transports: [], runtime_attachment_mimes: ['audio/*'] }
        : { ...endpoint, attachment_transports: ['inline_text', 'inline_audio'] },
    ],
  };
  installFetch([
    { test: '/api/agents/presets/', handler: () => jsonResponse([runtimeTestPreset(5)]) },
    { test: '/api/core/model-catalog/', handler: () => jsonResponse(catalog) },
    {
      test: /^\/api\/agents\/conversations\/\d+\/$/,
      method: 'GET',
      handler: (url) => {
        of(url).details += 1;
        return of(url).detail?.() ?? jsonResponse(detailBody(Number(/(\d+)\/$/.exec(url.pathname)?.[1])));
      },
    },
    { test: /^\/api\/agents\/conversations\/\d+\/attachments\/$/, method: 'GET', handler: () => jsonResponse([]) },
    {
      test: /^\/api\/agents\/conversations\/\d+\/attachments\/$/,
      method: 'POST',
      handler: (url, init) => {
        of(url).uploads += 1;
        const files = (init?.body as FormData).getAll('files');
        return of(url).upload?.() ?? uploaded(files.map(() => nextAttachment++));
      },
    },
    {
      test: /^\/api\/agents\/chat\/\d+\/$/,
      method: 'GET',
      handler: (url) => {
        of(url).windows += 1;
        return (
          of(url).window?.() ??
          jsonResponse({ messages: of(url).rows, total_count: of(url).rows.length, has_more: false })
        );
      },
    },
    {
      test: /^\/api\/agents\/conversations\/\d+\/timers\/\d+\/$/,
      method: 'DELETE',
      handler: (url) => of(url).dismiss?.() ?? jsonResponse({ error: 'x' }, 500),
    },
    {
      test: /^\/api\/agents\/chat\/\d+\/$/,
      method: 'POST',
      handler: (url, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        of(url).posts.push(body);
        return of(url).chat?.(body) ?? sse('event: done\ndata: [DONE]\n\n');
      },
    },
    { test: /\/stop\/$/, method: 'POST', handler: () => jsonResponse(contract.stop_responses.stop_requested.body) },
  ]);
  return { a: servers[A], b: servers[B], detailBody };
}

function openPage() {
  let queryClient!: QueryClient;
  const Grab = () => {
    queryClient = useQueryClient();
    return null;
  };
  renderV4(
    <>
      <Grab />
      <Link to={`/chat/${A}`}>去 A</Link>
      <Link to={`/chat/${B}`}>去 B</Link>
      <Routes>
        <Route path="/chat/:conversationId" element={<ConversationPage />} />
      </Routes>
    </>,
    [`/chat/${A}`],
  );
  return {
    refreshDetail: () => void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(A) }),
    cachedDetail: () => queryClient.getQueryData<ConversationDetail>(queryKeys.conversation(A)),
  };
}

class FakeMediaRecorder {
  static isTypeSupported = () => true;
  state = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) });
    this.onstop?.();
  }
}

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const textbox = () => screen.getByRole('textbox', { name: /消息输入框/ }) as HTMLTextAreaElement;
const sendButton = () => screen.getByRole('button', { name: '发送消息' });
const type = (text: string) => fireEvent.change(textbox(), { target: { value: text } });
const pressSend = (force = false) => fireEvent.keyDown(textbox(), { key: 'Enter', shiftKey: true, ctrlKey: force });
const chips = () => screen.queryAllByRole('button', { name: /^移除附件 / });
const voiceChip = () => screen.queryByRole('button', { name: /^移除附件 recording-/ });
const clip = () => screen.queryByRole('button', { name: '发送语音' });

async function record() {
  await screen.findByRole('textbox', { name: /消息输入框/ });
  fireEvent.click(screen.getByRole('button', { name: '展开语音输入与 Force Cache' }));
  await waitFor(() => expect(screen.getByRole('menuitem', { name: '开始录音' })).toBeEnabled());
  fireEvent.click(screen.getByRole('menuitem', { name: '开始录音' }));
  fireEvent.click((await screen.findAllByRole('button', { name: '停止录音' }))[0]);
  await screen.findByRole('button', { name: '发送语音' });
}

async function attachDocument() {
  await screen.findByRole('textbox', { name: /消息输入框/ });
  const input = document.querySelectorAll('input[type=file]')[1];
  fireEvent.change(input, { target: { files: [new File(['doc'], 'doc.txt', { type: 'text/plain' })] } });
  await waitFor(() => expect(sendButton()).toBeEnabled());
}

beforeEach(() => {
  window.localStorage.clear();
  saveTransportPreference('sse');
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  vi.stubGlobal('isSecureContext', true);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }) },
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:clip');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  unmockFetch();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
});

describe('sending a recording', () => {
  it.each([false, true])('goes out with the attachments already there, voice last (force cache: %s)', async (force) => {
    const { a } = startBackend();
    openPage();
    await attachDocument();
    await record();
    type('听听这个');
    pressSend(force);
    await waitFor(() => expect(a.posts).toHaveLength(1));
    expect(a.uploads).toBe(2); // the document, the recording
    expect(a.posts[0]).toMatchObject({ content: '听听这个', pending_attachments: [11, 12] });
    expect(a.posts[0].force_cache_rebuild).toBe(force ? true : undefined);
    await waitFor(() => expect(textbox()).toHaveValue(''));
    expect(chips()).toHaveLength(0);
    expect(clip()).toBeNull();
  });

  it('is uploaded and posted once however often send is pressed, with the composer frozen meanwhile', async () => {
    const { a } = startBackend();
    openPage();
    await attachDocument();
    await record();
    type('一次');
    const upload = held();
    a.upload = upload.answer;
    const voice = clip() as HTMLElement;
    act(() => {
      voice.click();
      voice.click();
    });
    pressSend();
    pressSend(true);
    expect(a.uploads).toBe(2);
    expect(textbox()).toBeDisabled();
    expect(sendButton()).toBeDisabled();
    for (const chip of chips()) expect(chip).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消录音' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '选择图片附件' })).toBeDisabled();
    for (const name of ['编辑此条消息', '重新生成回答']) expect(screen.getByRole('button', { name })).toBeDisabled();
    expect(a.posts).toHaveLength(0);

    await upload.land(uploaded([12]));
    await waitFor(() => expect(a.posts).toHaveLength(1));
    await wait(100);
    expect(a.posts).toHaveLength(1);
    expect(a.uploads).toBe(2);
  });

  it('a failed upload sends nothing and keeps text, attachments and the recording for another try', async () => {
    const { a } = startBackend();
    openPage();
    await attachDocument();
    await record();
    type('别丢');
    a.upload = () => rejectedUpload('audio_too_large');
    pressSend();
    expect(await screen.findByText('语音超过 10 MiB 上限')).toBeInTheDocument();
    expect(a.posts).toHaveLength(0);
    expect(textbox()).toHaveValue('别丢');
    expect(chips()).toHaveLength(1);
    expect(voiceChip()).toBeNull();
    expect(clip()).toBeEnabled();

    a.upload = null;
    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(1));
    expect(a.posts[0]).toMatchObject({ content: '别丢', pending_attachments: [11, 12] });
    expect(screen.queryByText('语音超过 10 MiB 上限')).toBeNull();
  });
});

describe('leaving while a recording is on its way', () => {
  const leave = {
    'A→B': async () => {
      fireEvent.click(screen.getByText('去 B'));
      await screen.findByText(`会话 ${B} 的消息`);
    },
    'A→B→A': async () => {
      fireEvent.click(screen.getByText('去 B'));
      await screen.findByText(`会话 ${B} 的消息`);
      fireEvent.click(screen.getByText('去 A'));
      await screen.findByText(`会话 ${A} 的消息`);
    },
    unmount: async () => cleanup(),
  };

  it.each(Object.keys(leave) as (keyof typeof leave)[])('%s during the upload posts nothing', async (how) => {
    const { a, b } = startBackend();
    openPage();
    await record();
    const upload = held();
    a.upload = upload.answer;
    pressSend();
    await waitFor(() => expect(a.uploads).toBe(1));
    await leave[how]();
    await upload.land(uploaded([12]));
    await wait(50);
    expect([...a.posts, ...b.posts]).toEqual([]);
    expect(voiceChip()).toBeNull();
  });

  it.each(Object.keys(leave) as (keyof typeof leave)[])('%s during the confirming read posts nothing', async (how) => {
    const { a, b, detailBody } = startBackend();
    openPage();
    await record();
    const confirm = held();
    const upload = held();
    a.upload = upload.answer;
    pressSend();
    a.detail = confirm.answer;
    const details = a.details;
    await upload.land(uploaded([12]));
    await waitFor(() => expect(a.details).toBe(details + 1));
    a.detail = null;
    await leave[how]();
    await confirm.land(jsonResponse(detailBody(A)));
    await wait(50);
    expect([...a.posts, ...b.posts]).toEqual([]);
  });

  it('an old submission that ends does not unlock the new one', async () => {
    const { a, b } = startBackend();
    openPage();
    await record();
    const uploadA = held();
    a.upload = uploadA.answer;
    pressSend();
    await waitFor(() => expect(a.uploads).toBe(1));
    await leave['A→B']();
    await record();
    const uploadB = held();
    b.upload = uploadB.answer;
    pressSend();
    await waitFor(() => expect(b.uploads).toBe(1));

    await uploadA.land(uploaded([12]));
    await wait(50);
    expect(textbox()).toBeDisabled();
    pressSend();
    expect(b.uploads).toBe(1);

    await uploadB.land(uploaded([13]));
    await waitFor(() => expect(b.posts).toHaveLength(1));
    expect(b.posts[0]).toMatchObject({ pending_attachments: [13] });
    expect(a.posts).toHaveLength(0);
  });
});

describe('the confirming read before dispatch', () => {
  /** Sends a recording whose confirming read is answered by `answer`. */
  async function sendWithConfirm(a: ReturnType<typeof startBackend>['a'], answer: () => void) {
    await record();
    type('等一下');
    const upload = held();
    a.upload = upload.answer;
    pressSend();
    await waitFor(() => expect(a.uploads).toBe(1));
    answer();
    const details = a.details;
    await upload.land(uploaded([12]));
    await waitFor(() => expect(a.details).toBeGreaterThan(details));
    await waitFor(() => expect(textbox()).toBeEnabled());
  }

  it.each([
    ['a running turn', { backend_turn_running: true }],
    ['a block', { block: { unblock_at: '2099-01-01T00:00:00+00:00' } }],
  ])('%s holds it back; the uploaded voice goes out later without a second upload', async (_label, state) => {
    const { a } = startBackend();
    openPage();
    await sendWithConfirm(a, () => (a.state = state));
    await wait(50);
    expect(a.posts).toHaveLength(0);
    expect(textbox()).toHaveValue('等一下');
    expect(voiceChip()).toBeInTheDocument();
    expect(clip()).toBeNull();

    a.state = {};
    const details = a.details;
    await waitFor(() => expect(a.details).toBeGreaterThan(details), { timeout: STAGING_REFRESH_MS * 2 });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(1));
    expect(a.posts[0]).toMatchObject({ content: '等一下', pending_attachments: [12] });
    expect(a.uploads).toBe(1);
  }, SLOW);

  it.each([
    ['a 502', BAD_GATEWAY],
    ['a detail without inline_state', () => jsonResponse({ id: A, name: 'x', created_at: CREATED_AT })],
  ])('%s holds it back and keeps sending locked until the state is readable', async (_label, answer) => {
    const { a } = startBackend();
    openPage();
    await sendWithConfirm(a, () => (a.detail = answer));
    expect(await screen.findByText(/^会话状态(读取失败|数据异常)，暂时不能发送/)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
    fireEvent.click(sendButton());
    pressSend();
    await wait(50);
    expect(a.posts).toHaveLength(0);
    expect(textbox()).toHaveValue('等一下');
    expect(voiceChip()).toBeInTheDocument();

    a.detail = null;
    await waitFor(() => expect(sendButton()).toBeEnabled(), { timeout: STAGING_REFRESH_MS * 2 });
    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(1));
    expect(a.uploads).toBe(1);
  }, SLOW);

  it('an older poll that lands after it cannot bring the old state back', async () => {
    const { a, detailBody } = startBackend();
    const page = openPage();
    const oldPoll = held();
    const oldBody = detailBody(A);
    await sendWithConfirm(a, () => {
      a.detail = oldPoll.answer;
      page.refreshDetail();
      a.detail = null;
      a.state = { backend_turn_running: true };
    });
    expect(page.cachedDetail()?.inlineState.backendTurnRunning).toBe(true);
    await oldPoll.land(jsonResponse(oldBody));
    await wait(50);
    expect(page.cachedDetail()?.inlineState.backendTurnRunning).toBe(true);
    expect(a.posts).toHaveLength(0);
  });

  it('a 409 after an open answer keeps everything; sending again uploads nothing', async () => {
    const { a } = startBackend();
    const { status, body } = contract.chat_responses.conversation_turn_in_progress;
    a.chat = () => jsonResponse(body, status);
    openPage();
    await record();
    type('撞车');
    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(1));
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(textbox()).toHaveValue('撞车');
    expect(voiceChip()).toBeInTheDocument();

    a.chat = null;
    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(2));
    expect(a.posts[1]).toMatchObject({ content: '撞车', pending_attachments: [11] });
    expect(a.uploads).toBe(1);
  });
});

describe('other work of the page meanwhile', () => {
  it.each([
    ['204', () => jsonResponse(null, 204)],
    ['404', () => jsonResponse(contract.timer_dismiss_responses.not_found.body, 404)],
  ])('dismissing a failed timer (%s) during the confirming read is no answer to it', async (_label, dismissed) => {
    const { a } = startBackend();
    a.state = { failed_timers: contract.inline_state.failed_timers };
    openPage();
    await record();
    type('别乱发');
    const confirm = held();
    a.upload = () => {
      a.detail = confirm.answer;
      return uploaded([11]);
    };
    const before = a.details;
    pressSend();
    await waitFor(() => expect(a.details).toBe(before + 1));

    a.dismiss = () => {
      a.state = {};
      a.detail = null;
      return dismissed();
    };
    fireEvent.click(screen.getByRole('button', { name: /^关闭失败定时/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^关闭失败定时/ })).toBeNull());
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await wait(100);
    expect(a.posts).toEqual([]);
    expect(textbox()).toHaveValue('别乱发');
    expect(voiceChip()).not.toBeNull();

    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(1));
    await wait(50);
    expect(a.posts).toHaveLength(1);
    expect(a.posts[0]).toMatchObject({ content: '别乱发', pending_attachments: [11] });
    expect(a.uploads).toBe(1);
  });

  it(
    'a timeline window that lands during the upload is not applied; the debt is paid later',
    async () => {
      const { a } = startBackend();
      const page = openPage();
      await record();
      a.state = { backend_turn_running: true };
      act(() => page.refreshDetail());
      await screen.findByText('后台回复进行中，结束后可继续发送');
      const old = held();
      a.window = old.answer;
      a.rows = [...a.rows, { id: 601, role: 'assistant', content: '后台写好了', created_at: CREATED_AT, index_in_session: 1 }];
      a.state = {};
      const windows = a.windows;
      act(() => page.refreshDetail());
      await waitFor(() => expect(a.windows).toBe(windows + 1));

      const upload = held();
      a.upload = upload.answer;
      await waitFor(() => expect(clip()).toBeEnabled());
      pressSend();
      await waitFor(() => expect(a.uploads).toBe(1));
      a.window = null;
      await old.land(jsonResponse({ messages: a.rows, total_count: 2, has_more: false }));
      await wait(STAGING_REFRESH_MS * 1.2); // past the retry pause: no new read either
      expect(screen.queryByText('后台写好了')).toBeNull();
      expect(a.windows).toBe(windows + 1);

      await upload.land(rejectedUpload('audio_too_large'));
      expect(await screen.findByText('后台写好了', {}, { timeout: STAGING_REFRESH_MS * 2 })).toBeInTheDocument();
      expect(a.posts).toEqual([]);
    },
    SLOW,
  );
});

describe('after the turn was accepted', () => {
  const persist = (a: ReturnType<typeof startBackend>['a'], body: Record<string, unknown>) => {
    a.rows = [
      ...a.rows,
      { id: 700, role: 'user', content: body.content, created_at: CREATED_AT, index_in_session: 1, client_turn_id: body.client_turn_id, attachment_ids: body.pending_attachments },
    ];
  };

  async function sendVoice(a: ReturnType<typeof startBackend>['a']) {
    openPage();
    await record();
    type('说给你听');
    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(1));
  }

  it('a failure that wrote no user row puts text and uploaded voice back', async () => {
    const { a } = startBackend();
    a.chat = sseError;
    await sendVoice(a);
    await waitFor(() => expect(voiceChip()).toBeInTheDocument());
    expect(textbox()).toHaveValue('说给你听');
    expect(clip()).toBeNull();

    a.chat = null;
    await waitFor(() => expect(sendButton()).toBeEnabled());
    pressSend();
    await waitFor(() => expect(a.posts).toHaveLength(2));
    expect(a.posts[1]).toMatchObject({ content: '说给你听', pending_attachments: [11] });
    expect(a.uploads).toBe(1);
  });

  it('a failure with the user row in history restores nothing', async () => {
    const { a } = startBackend();
    a.chat = (body) => {
      persist(a, body);
      return sseError();
    };
    await sendVoice(a);
    await screen.findByText('模型不可用');
    await wait(100);
    expect(textbox()).toHaveValue('');
    expect(chips()).toHaveLength(0);
    expect(a.posts).toHaveLength(1);
  });

  it('a stream cut off without an outcome restores and resends nothing', async () => {
    const { a } = startBackend();
    a.chat = () => sse('event: thinking\ndata: 想\n\n');
    await sendVoice(a);
    await waitFor(() => expect(screen.getByRole('button', { name: '发送消息' })).toBeInTheDocument());
    await wait(100);
    expect(textbox()).toHaveValue('');
    expect(chips()).toHaveLength(0);
    expect(a.posts).toHaveLength(1);
  });

  it('a stopped turn restores and resends nothing', async () => {
    const { a } = startBackend();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    a.chat = () =>
      new Response(new ReadableStream<Uint8Array>({ start: (controller) => void (stream = controller) }), {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    await sendVoice(a);
    fireEvent.click(await screen.findByRole('button', { name: '停止生成' }));
    await act(async () => {
      stream.enqueue(new TextEncoder().encode('event: stopped\ndata: [STOPPED]\n\n'));
      stream.close();
    });
    await screen.findByRole('button', { name: '发送消息' });
    await wait(100);
    expect(textbox()).toHaveValue('');
    expect(chips()).toHaveLength(0);
    expect(a.posts).toHaveLength(1);
  });

  it('an unknown network outcome stays locked until the user confirms it', async () => {
    const { a } = startBackend();
    a.chat = () => Promise.reject(new TypeError('Failed to fetch'));
    await sendVoice(a);
    await waitFor(() => expect(sendButton()).toBeDisabled());
    pressSend();
    await wait(100);
    expect(sendButton()).toBeDisabled();
    expect(a.posts).toHaveLength(1);
    expect(a.uploads).toBe(1);
  });

  it.each([
    ['direct', false],
    ['managed runtime', true],
  ])('a %s voice message is regenerated by its row, with current settings and no new attachments', async (_label, managedRuntime) => {
    const { a } = startBackend({ managedRuntime });
    a.rows = [{ id: 700, role: 'user', content: '说给你听', created_at: CREATED_AT, index_in_session: 0, attachment_ids: [12] }];
    openPage();
    await attachDocument();
    fireEvent.click(await screen.findByRole('button', { name: '重新生成回答' }));
    await waitFor(() => expect(a.posts).toHaveLength(1));
    expect(a.posts[0]).toMatchObject({ content: '', edit_message_id: 700, model: 'deepseek-v4-flash', endpoint: 7 });
    expect(a.posts[0]).not.toHaveProperty('pending_attachments');
    expect(chips()).toHaveLength(1);
  });
});

describe('what an upload hands back', () => {
  const file = (name: string) => new File(['x'], name, { type: 'text/plain' });
  const start = (answer: Answer) => {
    installFetch([{ test: /\/attachments\/$/, method: 'POST', handler: answer }]);
    return renderHook(({ id }) => useComposeAttachments(id), { initialProps: { id: A } });
  };

  it('only entries the composer still owns, in input order, readable at once', async () => {
    const upload = held();
    const { result } = start(upload.answer);
    let batch!: Awaited<ReturnType<typeof result.current.addFiles>>;
    let readAtOnce: (number | null)[] = [];
    act(() => {
      void result.current.addFiles([file('a'), file('b'), file('c')]).then((settled) => {
        batch = settled;
        readAtOnce = settled.kind === 'settled' ? settled.succeeded.map((entry) => entry.attachmentId) : [];
      });
    });
    act(() => {
      result.current.removeEntry(result.current.entries[1].clientId);
      result.current.purgeAttachmentId(33);
    });
    await upload.land(uploaded([31, 32, 33]));
    expect(batch).toMatchObject({ kind: 'settled', failed: [] });
    expect(readAtOnce).toEqual([31]);
    expect(result.current.getSuccessfulEntries().map((entry) => entry.attachmentId)).toEqual([31]);
    expect(result.current.entries.map((entry) => entry.attachmentId)).toEqual([31]);
  });

  it('an answer that does not name each input once succeeds for none of them', async () => {
    const { result } = start(() => uploaded([31]));
    let batch!: Awaited<ReturnType<typeof result.current.addFiles>>;
    await act(async () => {
      batch = await result.current.addFiles([file('a'), file('b')]);
    });
    if (batch.kind !== 'settled') throw new Error('stale');
    expect(batch.succeeded).toEqual([]);
    expect(batch.failed.map((entry) => entry.diagnostics[0].code)).toEqual(['results_ownership_invalid', 'results_ownership_invalid']);
    expect(result.current.getSuccessfulEntries()).toEqual([]);
  });

  it.each(['another conversation', 'unmount'])('is stale after %s', async (how) => {
    const upload = held();
    const { result, rerender, unmount } = start(upload.answer);
    let batch: unknown;
    act(() => void result.current.addFiles([file('a')]).then((settled) => (batch = settled)));
    if (how === 'unmount') unmount();
    else rerender({ id: B });
    await upload.land(uploaded([31]));
    expect(batch).toEqual({ kind: 'stale' });
  });
});

describe('a background turn that starts while recording', () => {
  it.each([
    ['running', { backend_turn_running: true }],
    ['flushing', { pending_queue_count: 1 }],
  ])('%s: the recording can still be ended or dropped, and is not sent', async (phase, state) => {
    const { a } = startBackend();
    const page = openPage();
    await screen.findByRole('textbox', { name: /消息输入框/ });
    const start = async () => {
      fireEvent.click(screen.getByRole('button', { name: '展开语音输入与 Force Cache' }));
      await waitFor(() => expect(screen.getByRole('menuitem', { name: '开始录音' })).toBeEnabled());
      fireEvent.click(screen.getByRole('menuitem', { name: '开始录音' }));
      await screen.findAllByRole('button', { name: '停止录音' });
      fireEvent.pointerDown(document.body);
    };
    await start();
    type('等一下');
    a.state = state;
    act(() => page.refreshDetail());
    const backgroundStop = () => screen.queryByRole('button', { name: '停止生成' });
    if (phase === 'running') await waitFor(() => expect(backgroundStop()).toBeEnabled());
    else await waitFor(() => expect(sendButton()).toBeDisabled());

    const end = within(document.querySelector('.app-audio-bar') as HTMLElement).getByRole('button', { name: '停止录音' });
    expect(end).toBeEnabled();
    fireEvent.click(end);
    await waitFor(() => expect(clip()).toBeDisabled());
    pressSend();
    pressSend(true);
    await wait(50);
    expect(a.uploads).toBe(0);
    expect(a.posts).toHaveLength(0);
    expect(textbox()).toHaveValue('等一下');

    a.state = {};
    act(() => page.refreshDetail());
    await waitFor(() => expect(clip()).toBeEnabled());
    a.state = state;
    act(() => page.refreshDetail());
    await waitFor(() => expect(clip()).toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: '取消录音' }));
    expect(clip()).toBeNull();
    expect(textbox()).toHaveValue('等一下');
  });
});
