import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { STAGING_REFRESH_MS } from '../features/chat/queries';
import { formatDateTime } from '../features/chat/time';
import contract from './fixtures/inline_tags_contract_v1.json';
import { installRuntimeFetch, jsonResponse, renderApp, runtimeTestPreset, unmockFetch } from './helpers';
import { inlineState } from './inlineStateFixture';

/** #176 — failed timers stay above the composer until they are dismissed. */

const ID = 60;
const DETAIL = `/api/agents/conversations/${ID}/`;
const CLOSE_FAILED = '关闭失败，请重试';
const SLOW = 15_000;
const UNREADABLE = /会话状态(读取失败|数据异常)/;

/** Newest id first, so neither id nor time order could pass for the server's. */
const TIMERS = [
  { id: 9, title: '看火', fire_at: '2026-12-25T19:05:00+00:00', failed_at: '2026-12-25T19:07:30+00:00', failure_code: 'provider_timeout' },
  contract.inline_state.failed_timers[0],
  { id: 5, title: '喝水', fire_at: '2026-12-25T19:20:00+00:00', failed_at: '2026-12-25T19:20:02+00:00', failure_code: 'model_unavailable' },
];
const [FIRE, LOGS, WATER] = TIMERS.map((timer) => timer.title);

type Answer = () => Response | Promise<Response>;
const gone = () => jsonResponse(null, 204);
const notFound = () =>
  jsonResponse(contract.timer_dismiss_responses.not_found.body, contract.timer_dismiss_responses.not_found.status);

function startBackend(state: Record<string, unknown> = {}) {
  const server = {
    timers: [...TIMERS],
    state,
    /** Overrides the detail for a while; `null` = the normal answer. */
    detail: null as Answer | null,
    /** Answer per timer id; by default it is dismissed. */
    dismiss: {} as Record<number, Answer>,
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
        thinking_level: 'auto',
        memory_injection_enabled: null,
        is_prime: false,
        inline_state: inlineState({ ...server.state, failed_timers: server.timers }),
      }),
    drop: (id: number) => {
      server.timers = server.timers.filter((timer) => timer.id !== id);
    },
  };
  const { calls } = installRuntimeFetch([
    { test: '/api/agents/presets/', handler: () => jsonResponse([runtimeTestPreset(5)]) },
    { test: DETAIL, method: 'GET', handler: () => server.detail?.() ?? server.detailNow() },
    {
      test: new RegExp(`^${DETAIL}timers/\\d+/$`),
      method: 'DELETE',
      handler: (url) => {
        const id = Number(url.pathname.split('/').at(-2));
        if (server.dismiss[id]) return server.dismiss[id]();
        server.drop(id);
        return gone();
      },
    },
    {
      test: `/api/agents/chat/${ID}/`,
      method: 'GET',
      handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }),
    },
    { test: `/api/agents/chat/${ID}/`, method: 'POST', handler: () => new Promise<Response>(() => {}) },
  ]);
  return {
    server,
    calls,
    reads: () => calls.filter((c) => c.url.pathname === DETAIL).length,
    dismissals: () => calls.filter((c) => c.init?.method === 'DELETE').map((c) => c.url.pathname),
  };
}

const rows = () => screen.queryAllByRole('listitem').filter((el) => el.dataset.itag === 'failed-timer');
const titles = () => rows().map((row) => TIMERS.find((timer) => row.textContent?.includes(timer.title))?.title);
const closeButton = (title: string) => screen.getByRole('button', { name: `关闭失败定时：${title}` });
const rowOf = (title: string) => closeButton(title).closest('li') as HTMLElement;
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

async function openPage(state: Record<string, unknown> = {}) {
  const backend = startBackend(state);
  const page = renderApp([`/chat/${ID}`]);
  await waitFor(() => expect(rows()).toHaveLength(3));
  return { ...backend, page };
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  unmockFetch();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('failed timers', () => {
  it('shows every one in server order with title, local failure time and exact code', async () => {
    await openPage();
    expect(titles()).toEqual([FIRE, LOGS, WATER]);
    TIMERS.forEach((timer, i) => {
      expect(rows()[i]).toHaveTextContent(timer.title);
      expect(rows()[i]).toHaveTextContent(formatDateTime(timer.failed_at));
      expect(rows()[i]).toHaveTextContent(timer.failure_code);
    });
  });

  it('shows nothing without any', async () => {
    const backend = startBackend();
    backend.server.timers = [];
    renderApp([`/chat/${ID}`]);
    await screen.findByRole('textbox', { name: /消息输入框/ });
    await waitFor(() => expect(screen.getByRole('heading', { name: /conv 60/ })).toBeInTheDocument());
    expect(rows()).toEqual([]);
  });

  it.each([
    ['204', gone],
    ['404', notFound],
  ])('%s removes only its own row, after the answer and without an error', async (_label, answer) => {
    const { server, dismissals } = await openPage();
    let land: () => void = () => {};
    server.dismiss[3] = () =>
      new Promise<Response>((resolve) => {
        land = () => {
          server.drop(3);
          resolve(answer());
        };
      });
    fireEvent.click(closeButton(LOGS));
    await waitFor(() => expect(closeButton(LOGS)).toBeDisabled());
    expect(closeButton(FIRE)).toBeEnabled();
    expect(closeButton(WATER)).toBeEnabled();
    expect(titles()).toEqual([FIRE, LOGS, WATER]);

    server.detail = () => new Promise<Response>(() => {}); // the re-read hangs: the row goes without it
    await act(async () => land());
    await waitFor(() => expect(titles()).toEqual([FIRE, WATER]));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(dismissals()).toEqual([`${DETAIL}timers/3/`]);
  });

  it('the detail is read again after a dismissal', async () => {
    const { server, reads } = await openPage();
    server.dismiss[3] = () => {
      server.timers = [TIMERS[2]]; // another page dismissed 9 meanwhile
      return gone();
    };
    const before = reads();
    fireEvent.click(closeButton(LOGS));
    await waitFor(() => expect(titles()).toEqual([WATER]), { timeout: 1000 });
    expect(reads()).toBe(before + 1);
  });

  it('an old detail that lands late does not bring the row back', async () => {
    const { server, reads } = await openPage();
    const old = server.detailNow();
    let landOld: () => void = () => {};
    server.detail = () => new Promise<Response>((resolve) => (landOld = () => resolve(old)));
    const before = reads();
    act(() => {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    });
    await waitFor(() => expect(reads()).toBe(before + 1));
    const landFirst = landOld;

    fireEvent.click(closeButton(LOGS)); // the re-read hangs as well
    await waitFor(() => expect(titles()).toEqual([FIRE, WATER]));
    await act(async () => landFirst());
    await wait(100);
    expect(titles()).toEqual([FIRE, WATER]);
  });

  it.each([
    ['500', () => jsonResponse({ error: '后端说明' }, 500)],
    ['no network', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('%s keeps the row, says so on it alone, and can be tried again', async (_label, answer) => {
    const { server } = await openPage();
    server.dismiss[3] = answer;
    fireEvent.click(closeButton(LOGS));
    expect(await within(rowOf(LOGS)).findByRole('alert')).toHaveTextContent(CLOSE_FAILED);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(titles()).toEqual([FIRE, LOGS, WATER]);

    // Dismissing another one leaves this failure readable.
    fireEvent.click(closeButton(FIRE));
    await waitFor(() => expect(titles()).toEqual([LOGS, WATER]));
    expect(within(rowOf(LOGS)).getByRole('alert')).toHaveTextContent(CLOSE_FAILED);

    delete server.dismiss[3];
    fireEvent.click(closeButton(LOGS));
    await waitFor(() => expect(titles()).toEqual([WATER]));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('two can be dismissed at once', async () => {
    const { server } = await openPage();
    const land: Record<number, () => void> = {};
    for (const id of [9, 5]) {
      server.dismiss[id] = () =>
        new Promise<Response>((resolve) => {
          land[id] = () => {
            server.drop(id);
            resolve(gone());
          };
        });
    }
    fireEvent.click(closeButton(FIRE));
    fireEvent.click(closeButton(WATER));
    await waitFor(() => expect(closeButton(WATER)).toBeDisabled());
    expect(closeButton(FIRE)).toBeDisabled();
    await act(async () => land[5]());
    await waitFor(() => expect(titles()).toEqual([FIRE, LOGS]));
    expect(closeButton(FIRE)).toBeDisabled();
    await act(async () => land[9]());
    await waitFor(() => expect(titles()).toEqual([LOGS]));
  });

  it('a running turn neither hides them nor keeps them from being dismissed', async () => {
    await openPage({ backend_turn_running: true });
    await screen.findByText('后台回复进行中，结束后可继续发送');
    fireEvent.click(closeButton(LOGS));
    await waitFor(() => expect(titles()).toEqual([FIRE, WATER]));
  });

  it('neither does a reply this page is waiting for', async () => {
    const { calls } = await openPage();
    const textbox = await screen.findByRole('textbox', { name: /消息输入框/ });
    fireEvent.change(textbox, { target: { value: '在吗' } });
    await waitFor(() => expect(screen.getByRole('button', { name: '发送消息' })).toBeEnabled());
    fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true });
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'POST' && c.url.pathname === `/api/agents/chat/${ID}/`)).toBe(true));
    await screen.findByRole('button', { name: '停止生成' });
    fireEvent.click(closeButton(LOGS));
    await waitFor(() => expect(titles()).toEqual([FIRE, WATER]));
  });

  it(
    'an unreadable state keeps the ones already shown',
    async () => {
      const { server } = await openPage();
      server.detail = () => jsonResponse({ error: 'bad gateway' }, 502);
      act(() => {
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      });
      await screen.findByText(/会话状态读取失败/, undefined, { timeout: STAGING_REFRESH_MS * 2 });
      expect(titles()).toEqual([FIRE, LOGS, WATER]);
    },
    SLOW,
  );

  describe.each([
    ['502', () => jsonResponse({ error: 'bad gateway' }, 502)],
    ['a broken contract', () => jsonResponse({ id: ID, name: `conv ${ID}` })],
  ])('while the state is unreadable (%s)', (_reason, unreadable) => {
    it.each([
      ['204', gone],
      ['404', notFound],
    ])(
      'a dismissal answered %s does not reopen sending; only the next good read does',
      async (_label, answer) => {
        const { server, calls } = await openPage();
        const posts = () => calls.filter((c) => c.init?.method === 'POST' && c.url.pathname === `/api/agents/chat/${ID}/`);
        const textbox = await screen.findByRole('textbox', { name: /消息输入框/ });
        const send = () => screen.getByRole('button', { name: '发送消息' });
        fireEvent.change(textbox, { target: { value: '在吗' } });
        await waitFor(() => expect(send()).toBeEnabled());

        server.detail = unreadable;
        act(() => {
          document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
        });
        await screen.findByText(UNREADABLE);
        expect(send()).toBeDisabled();

        let land: () => void = () => {};
        server.detail = () => new Promise<Response>((resolve) => (land = () => resolve(server.detailNow())));
        server.dismiss[3] = () => {
          server.drop(3);
          return answer();
        };
        fireEvent.click(closeButton(LOGS));
        await waitFor(() => expect(titles()).toEqual([FIRE, WATER]));
        await wait(100);
        expect(screen.getByText(UNREADABLE)).toBeInTheDocument();
        expect(send()).toBeDisabled();
        fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true });
        await wait(50);
        expect(posts()).toHaveLength(0);

        server.state = { backend_turn_running: true };
        await act(async () => land());
        await screen.findByText('后台回复进行中，结束后可继续发送');
        expect(screen.queryByText(UNREADABLE)).toBeNull();
        expect(screen.queryByRole('button', { name: '发送消息' })).toBeNull(); // STOP took its place
        expect(titles()).toEqual([FIRE, WATER]);

        server.state = {};
        server.detail = null;
        await waitFor(() => expect(send()).toBeEnabled(), { timeout: STAGING_REFRESH_MS * 2 });
        expect(textbox).toHaveValue('在吗');
      },
      SLOW,
    );
  });

  it('opening the page again shows what was not dismissed', async () => {
    const { page } = await openPage();
    fireEvent.click(closeButton(LOGS));
    await waitFor(() => expect(titles()).toEqual([FIRE, WATER]));
    page.unmount();
    renderApp([`/chat/${ID}`]);
    await waitFor(() => expect(titles()).toEqual([FIRE, WATER]));
  });
});
