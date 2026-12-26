import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { installFetch, jsonResponse, renderApp, unmockFetch, type MockRoute } from './helpers';
import { detailItem, listItem } from './collection_fixtures';
import {
  parseTargetMessageId,
  readTargetMessageIndex,
  stripMessageParam,
  stripTargetMessageIndexState,
} from '../features/chat/messageFocus';
import {
  estimateJumpBatchLimit,
  JUMP_FALLBACK_BATCH,
  JUMP_MAX_BATCH,
  MISSING_SOURCE_MESSAGE_NOTICE,
} from '../features/chat/useMessageJump';
import { inlineState } from './inlineStateFixture';

const PRESET = {
  id: 5,
  name: 'Ecki',
  description: null,
  agent_type: 'standard',
  default_model: 'deepseek-v4-flash',
  system_prompt: null,
  is_visible: true,
};

const convRow = (id: number) => ({
  id,
  name: `conv ${id}`,
  created_at: '2026-09-01T10:00:00Z',
  frozen_project_ids: [],
  project: 0,
  project_name: null,
  agent_type: 'standard',
  agent_preset_id: 5,
  last_message_at: '2026-09-01T10:00:00Z',
  thinking_level: 'auto',
  memory_injection_enabled: null,
  is_prime: false,
  inline_state: inlineState(),
});

const mkMsg = (id: number, role: string, content: string, indexInSession: number) => ({
  id,
  role,
  content,
  reasoning_content: null,
  platform: 'deepseek',
  model_version: 'v4-flash',
  token_count: null,
  index_in_session: indexInSession,
  attachment_ids: [],
  attachments_meta: null,
  created_at: '2026-09-01T10:00:00Z',
});

function chatRoutes(
  id: number,
  pageHandler: (url: URL) => Response | Promise<Response>,
  extra: MockRoute[] = [],
): MockRoute[] {
  return [
    ...extra,
    { test: '/api/agents/presets/', handler: () => jsonResponse([PRESET]) },
    { test: `/api/agents/conversations/${id}/`, handler: () => jsonResponse(convRow(id)) },
    { test: new RegExp(`^/api/agents/chat/${id}/$`), handler: (url) => pageHandler(url) },
  ];
}

describe('messageFocus query helpers', () => {
  it('parses strictly positive integer message ids only', () => {
    expect(parseTargetMessageId('?message=88')).toBe(88);
    expect(parseTargetMessageId('?foo=1&message=42')).toBe(42);
    expect(parseTargetMessageId('')).toBeNull();
    expect(parseTargetMessageId('?message=0')).toBeNull();
    expect(parseTargetMessageId('?message=-5')).toBeNull();
    expect(parseTargetMessageId('?message=abc')).toBeNull();
    expect(parseTargetMessageId('?message=12.5')).toBeNull();
  });

  it('strips only the message param while keeping sibling params', () => {
    expect(stripMessageParam('?message=88')).toBe('');
    expect(stripMessageParam('?foo=1&message=88&bar=2')).toBe('?foo=1&bar=2');
    expect(stripMessageParam('?foo=1')).toBe('?foo=1');
  });

  it('reads and strips targetMessageIndex state without clobbering sibling state', () => {
    expect(readTargetMessageIndex({ targetMessageIndex: 12 })).toBe(12);
    expect(readTargetMessageIndex({ targetMessageIndex: 0 })).toBe(0);
    expect(readTargetMessageIndex({ targetMessageIndex: -1 })).toBeNull();
    expect(readTargetMessageIndex({ targetMessageIndex: '12' })).toBeNull();
    expect(readTargetMessageIndex(null)).toBeNull();

    expect(stripTargetMessageIndexState({ targetMessageIndex: 12 })).toBeNull();
    expect(
      stripTargetMessageIndexState({ targetMessageIndex: 12, backTarget: { path: '/', label: 'Home' } }),
    ).toEqual({ backTarget: { path: '/', label: 'Home' } });
  });

  it('estimates batch limit from index_in_session gap with cushion, cap, and fallback', () => {
    expect(estimateJumpBatchLimit(550, 120)).toBe(455); // 550 - 120 + 25
    expect(estimateJumpBatchLimit(550, 540)).toBe(50); // clamped to minimum 50
    expect(estimateJumpBatchLimit(1500, 10)).toBe(JUMP_MAX_BATCH); // clamped to 500
    expect(estimateJumpBatchLimit(550, null)).toBe(JUMP_FALLBACK_BATCH); // no hint -> 250
    expect(estimateJumpBatchLimit(100, 120)).toBe(JUMP_FALLBACK_BATCH); // stale hint -> 250
  });
});

describe('V4 Library -> Chat message deep-link (#90)', () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  let scrollIntoViewSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    scrollIntoViewSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewSpy as unknown as typeof Element.prototype.scrollIntoView;
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView;
    unmockFetch();
    vi.restoreAllMocks();
  });

  it('scrolls and flashes a target message already on the first page', async () => {
    const { calls } = installFetch(
      chatRoutes(12, () =>
        jsonResponse({
          messages: [
            mkMsg(87, 'user', '前一条消息', 2),
            mkMsg(88, 'assistant', '目标消息内容', 3),
            mkMsg(89, 'user', '最新消息', 4),
          ],
          total_count: 3,
          has_more: false,
        }),
      ),
    );

    renderApp(['/chat/12?message=88']);
    await screen.findByText('目标消息内容');

    await waitFor(() => {
      const target = document.querySelector('[data-message-id="88"]') as HTMLElement;
      expect(target).not.toBeNull();
      expect(target).toHaveClass('app-msg--flash');
    });
    expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);
    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
    expect(calls.filter((c) => c.url.pathname === '/api/agents/chat/12/')).toHaveLength(1);
  });

  it('automatically loads older pages until the target message is found (even with index gaps)', async () => {
    const { calls } = installFetch(
      chatRoutes(12, (url) => {
        const offset = Number(url.searchParams.get('offset') ?? '0');
        if (offset === 0) {
          return jsonResponse({
            messages: [mkMsg(30, 'user', '最新页消息', 40), mkMsg(31, 'assistant', '最新回复', 41)],
            total_count: 6,
            has_more: true,
          });
        }
        if (offset === 2) {
          return jsonResponse({
            messages: [mkMsg(20, 'user', '中间页消息', 20), mkMsg(21, 'assistant', '中间回复', 25)],
            total_count: 6,
            has_more: true,
          });
        }
        return jsonResponse({
          messages: [mkMsg(10, 'user', '早期目标消息', 1), mkMsg(11, 'assistant', '早期回复', 5)],
          total_count: 6,
          has_more: false,
        });
      }),
    );

    renderApp(['/chat/12?message=10']);

    expect(await screen.findByText('早期目标消息')).toBeTruthy();
    await waitFor(() => {
      const target = document.querySelector('[data-message-id="10"]') as HTMLElement;
      expect(target).toHaveClass('app-msg--flash');
    });
    expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);
    const chatCalls = calls.filter((c) => c.url.pathname === '/api/agents/chat/12/');
    expect(chatCalls.map((c) => c.url.searchParams.get('offset'))).toEqual(['0', '2', '4']);
    // Direct URL without index hint uses the large fallback batch limit (250).
    expect(chatCalls.slice(1).map((c) => c.url.searchParams.get('limit'))).toEqual([
      String(JUMP_FALLBACK_BATCH),
      String(JUMP_FALLBACK_BATCH),
    ]);
  });

  it('uses index_in_session from Library router state to estimate a single large batch fetch', async () => {
    const { calls } = installFetch(
      chatRoutes(
        12,
        (url) => {
          const offset = Number(url.searchParams.get('offset') ?? '0');
          if (offset === 0) {
            return jsonResponse({
              messages: [mkMsg(500, 'user', '最新页最早一条', 300), mkMsg(501, 'assistant', '最新回复', 301)],
              total_count: 302,
              has_more: true,
            });
          }
          return jsonResponse({
            messages: [mkMsg(88, 'assistant', '早期藏品来源消息', 3)],
            total_count: 302,
            has_more: false,
          });
        },
        [
          { test: '/api/collection/items/', method: 'GET', handler: () => jsonResponse({ items: [listItem(5)], next_cursor: null }) },
          { test: '/api/collection/items/5/', method: 'GET', handler: () => jsonResponse(detailItem(5)) },
          { test: '/api/collection/tags/', handler: () => jsonResponse({ items: [] }) },
        ],
      ),
    );

    renderApp(['/library/items/5']);
    fireEvent.click(await screen.findByRole('link', { name: '打开来源会话' }));

    expect(await screen.findByText('早期藏品来源消息')).toBeTruthy();
    await waitFor(() => {
      expect(document.querySelector('[data-message-id="88"]')).toHaveClass('app-msg--flash');
    });

    const chatCalls = calls.filter((c) => c.url.pathname === '/api/agents/chat/12/');
    expect(chatCalls).toHaveLength(2);
    // oldestLoadedIndex(300) - targetIndex(3) + cushion(25) = 322 in one shot.
    expect(chatCalls[1].url.searchParams.get('offset')).toBe('2');
    expect(chatCalls[1].url.searchParams.get('limit')).toBe('322');
  });

  it('parks at the top and displays a dismissible notice when the target message was deleted', async () => {
    installFetch(
      chatRoutes(12, (url) => {
        const offset = Number(url.searchParams.get('offset') ?? '0');
        if (offset === 0) {
          return jsonResponse({
            messages: [mkMsg(20, 'user', '较新消息', 10)],
            total_count: 2,
            has_more: true,
          });
        }
        return jsonResponse({
          messages: [mkMsg(10, 'user', '最早消息', 0)],
          total_count: 2,
          has_more: false,
        });
      }),
    );

    renderApp(['/chat/12?message=999']);

    expect(await screen.findByText('最早消息')).toBeTruthy();
    const noticeText = await screen.findByText(MISSING_SOURCE_MESSAGE_NOTICE);
    expect(noticeText.closest('[role="status"]')).not.toBeNull();
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();

    const scroller = document.querySelector('.app-scroll') as HTMLDivElement;
    expect(scroller.scrollTop).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: '关闭控制提示' }));
    expect(screen.queryByText(MISSING_SOURCE_MESSAGE_NOTICE)).toBeNull();
  });

  it('navigates from Library PolaroidExpanded source link directly to the target message', async () => {
    installFetch(
      chatRoutes(
        12,
        () =>
          jsonResponse({
            messages: [
              mkMsg(88, 'assistant', '来自藏品的原消息', 3),
              mkMsg(89, 'user', '后续消息', 4),
            ],
            total_count: 2,
            has_more: false,
          }),
        [
          { test: '/api/collection/items/', method: 'GET', handler: () => jsonResponse({ items: [listItem(5)], next_cursor: null }) },
          { test: '/api/collection/items/5/', method: 'GET', handler: () => jsonResponse(detailItem(5)) },
          { test: '/api/collection/tags/', handler: () => jsonResponse({ items: [] }) },
        ],
      ),
    );

    renderApp(['/library/items/5']);
    const link = await screen.findByRole('link', { name: '打开来源会话' });
    expect(link.getAttribute('href')).toBe('/chat/12?message=88');
    fireEvent.click(link);

    expect(await screen.findByText('来自藏品的原消息')).toBeTruthy();
    await waitFor(() => {
      expect(document.querySelector('[data-message-id="88"]')).toHaveClass('app-msg--flash');
    });
    expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);
  });

  it('ignores malformed ?message= values without triggering extra pagination', async () => {
    const { calls } = installFetch(
      chatRoutes(12, () =>
        jsonResponse({
          messages: [mkMsg(20, 'user', '当前页消息', 10)],
          total_count: 2,
          has_more: true,
        }),
      ),
    );

    renderApp(['/chat/12?message=not-a-number']);
    expect(await screen.findByText('当前页消息')).toBeTruthy();

    await waitFor(() => {
      expect(calls.filter((c) => c.url.pathname === '/api/agents/chat/12/')).toHaveLength(1);
    });
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    expect(screen.queryByText(MISSING_SOURCE_MESSAGE_NOTICE)).toBeNull();
  });

  it('aborts auto-paging if the user interacts with the scroll container while loading', async () => {
    let resolvePage2!: (res: Response) => void;
    const page2Promise = new Promise<Response>((resolve) => {
      resolvePage2 = resolve;
    });

    const { calls } = installFetch(
      chatRoutes(12, (url) => {
        const offset = Number(url.searchParams.get('offset') ?? '0');
        if (offset === 0) {
          return jsonResponse({
            messages: [mkMsg(30, 'user', '最新页消息', 30)],
            total_count: 3,
            has_more: true,
          });
        }
        if (offset === 1) return page2Promise;
        return jsonResponse({
          messages: [mkMsg(10, 'user', '最老页消息', 1)],
          total_count: 3,
          has_more: false,
        });
      }),
    );

    renderApp(['/chat/12?message=10']);
    await screen.findByText('最新页消息');

    // Wait until page 2 request is in-flight.
    await waitFor(() => {
      expect(calls.filter((c) => c.url.pathname === '/api/agents/chat/12/')).toHaveLength(2);
    });

    const scroller = document.querySelector('.app-scroll') as HTMLDivElement;
    fireEvent.wheel(scroller);

    resolvePage2(
      jsonResponse({
        messages: [mkMsg(20, 'user', '中间页消息', 20)],
        total_count: 3,
        has_more: true,
      }),
    );

    // Aborted batch is discarded cleanly: neither page 2 nor page 3 is committed or fetched.
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByText('中间页消息')).toBeNull();
    expect(calls.filter((c) => c.url.pathname === '/api/agents/chat/12/')).toHaveLength(2);
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    expect(screen.queryByText(MISSING_SOURCE_MESSAGE_NOTICE)).toBeNull();
  });
});
