import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MessageContent } from '../features/chat/MessageContent';
import {
  LIFEUP_CLAIMS_STORAGE_KEY,
  MAX_LIFEUP_CLAIMS,
  clearLifeUpClaimFallbackForTests,
  isClaimableLifeUpHref,
  parseLifeUpApiMethod,
} from '../features/chat/lifeup/lifeupLinks';

/**
 * #136 LifeUp links (`lifeup:` protocol):
 * - Markdown `[text](lifeup://...)` renders as `<a href>` with the exact URL preserved
 *   (no double percent-encoding, no decoding) and no `target="_blank"`.
 * - Only `lifeup` on `href` is additionally allowed; `javascript:` and other non-allowlisted
 *   protocols remain stripped.
 */
describe('MessageContent lifeup:// links (#136)', () => {
  it('renders lifeup:// Markdown links with href preserved verbatim and no target=_blank', () => {
    const href = 'lifeup://api/add_task?todo=%E4%BB%8A%E6%97%A5%E4%B8%B4%E6%91%B9&notes=a%20b&coin=10';
    const { container } = render(
      <MessageContent content={`[在人升里接下这个任务](${href})`} inlineTags="assistant" />,
    );

    const anchor = container.querySelector('a');
    expect(anchor).not.toBeNull();
    expect(anchor?.textContent).toBe('在人升里接下这个任务');
    expect(anchor?.getAttribute('href')).toBe(href);
    expect(anchor?.getAttribute('target')).toBeNull();
    expect(container.querySelector('[data-local-file]')).toBeNull();
  });

  it.each([
    ['reward', 'lifeup://api/reward?type=coin&number=5&content=%E5%B0%8F%E5%A5%96%E5%8A%B1'],
    ['toast', 'lifeup://api/toast?text=%E5%AE%8C%E6%88%90%E5%95%A6%20%21&type=1'],
  ])('preserves lifeup://api/%s href verbatim', (_endpoint, href) => {
    const { container } = render(
      <MessageContent content={`[触发](${href})`} inlineTags="assistant" />,
    );

    const anchor = container.querySelector('a');
    expect(anchor?.getAttribute('href')).toBe(href);
  });

  it('keeps filtering javascript:, data:, and other unallowlisted protocols', () => {
    const content = [
      '[js-md](javascript:alert(1))',
      '',
      '<a href="javascript:alert(2)">js-html</a>',
      '',
      '[data-md](data:text/html,hi)',
      '',
      '[custom-md](customapp://open)',
    ].join('\n');
    const { container } = render(<MessageContent content={content} inlineTags="assistant" />);

    const anchors = Array.from(container.querySelectorAll('a'));
    expect(anchors).toHaveLength(4);
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href');
      expect(href === null || href === '').toBe(true);
    }
  });

  it('only allows lifeup: on href, not on img src', () => {
    const { container } = render(
      <MessageContent content='<img src="lifeup://api/toast?text=hi" alt="x">' inlineTags="assistant" />,
    );

    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    const src = img?.getAttribute('src');
    expect(src === null || src === '').toBe(true);
  });

  it('leaves standard https:// links unaffected', () => {
    const href = 'https://example.com/a?x=1&y=2';
    const { container } = render(
      <MessageContent content={`[doc](${href})`} inlineTags="assistant" />,
    );

    expect(container.querySelector('a')?.getAttribute('href')).toBe(href);
  });
});

function readStoredItems(): Record<string, string> {
  const raw = window.localStorage.getItem(LIFEUP_CLAIMS_STORAGE_KEY);
  if (!raw) return {};
  const parsed = JSON.parse(raw) as { v: number; items: Record<string, string> };
  return parsed.items;
}

describe('MessageContent lifeup:// one-time claim (#138)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearLifeUpClaimFallbackForTests();
  });

  afterEach(() => {
    window.localStorage.clear();
    clearLifeUpClaimFallbackForTests();
    vi.restoreAllMocks();
  });

  it.each([
    ['goto', 'lifeup://api/goto?page=task_detail&task_gid=12'],
    ['toast', 'lifeup://api/toast?text=%E6%8F%90%E7%A4%BA'],
    ['query', 'lifeup://api/query?key=coin'],
    ['query_skill', 'lifeup://api/query_skill?id=1'],
    ['query_skill_group', 'lifeup://api/query_skill_group?id=1'],
    ['bare lifeup://', 'lifeup://open'],
  ])('keeps repeatable %s links clickable without recording claims', (_label, href) => {
    const { container } = render(
      <MessageContent
        content={`[查看任务](${href})`}
        conversationId={1}
        messageId={90}
        inlineTags="assistant"
      />,
    );

    const anchor = container.querySelector('a');
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute('href')).toBe(href);
    expect(anchor?.getAttribute('data-lifeup-state')).toBeNull();

    const dispatched = fireEvent.click(anchor!);
    expect(dispatched).toBe(true);
    expect(window.localStorage.getItem(LIFEUP_CLAIMS_STORAGE_KEY)).toBeNull();
    expect(container.querySelector('a')?.getAttribute('href')).toBe(href);
    expect(container.querySelector('[data-lifeup-state="claimed"]')).toBeNull();
  });

  it('classifies LifeUp methods case-insensitively', () => {
    expect(parseLifeUpApiMethod('LIFEUP://API/REWARD/?type=coin&number=1')).toBe('reward');
    expect(parseLifeUpApiMethod('lifeup://api/loot_box/v2?id=3')).toBe('loot_box/v2');
    expect(parseLifeUpApiMethod('lifeup://open')).toBeNull();
    expect(isClaimableLifeUpHref('LIFEUP://API/REWARD/?type=coin&number=1')).toBe(true);
    expect(isClaimableLifeUpHref('LIFEUP://API/GOTO?page=task_detail')).toBe(false);
  });

  it.each([
    ['reward', 'lifeup://api/reward?type=coin&number=10&content=%E5%B0%8F%E5%A5%96%E5%8A%B1'],
    ['add_task', 'lifeup://api/add_task?todo=%E5%96%9D%E6%B0%B4&frequency=0'],
    ['add_item', 'lifeup://api/add_item?name=%E5%B0%8F%E7%BA%A2%E8%8A%B1&unlist=true'],
    ['complete', 'lifeup://api/complete?gid=5'],
    ['confirm_dialog', 'lifeup://api/confirm_dialog?title=%E7%A1%AE%E8%AE%A4'],
    ['loot_box/v2', 'lifeup://api/loot_box/v2?id=3'],
    ['uppercase method & trailing slash', 'lifeup://API/REWARD/?type=coin&number=1'],
  ])('claims %s synchronously without preventing navigation and locks link', (_label, href) => {
    const { container } = render(
      <MessageContent
        content={`[领取奖励](${href})`}
        conversationId={1}
        messageId={100}
        inlineTags="assistant"
      />,
    );

    const anchor = container.querySelector('a');
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute('href')).toBe(href);
    expect(anchor?.getAttribute('data-lifeup-state')).toBe('unclaimed');

    const notPrevented = fireEvent.click(anchor!);
    expect(notPrevented).toBe(true);

    const claimed = container.querySelector('[data-lifeup-state="claimed"]');
    expect(claimed).not.toBeNull();
    expect(claimed?.textContent).toContain('领取奖励');
    expect(claimed?.textContent).toContain('已领取 ·');
    expect(container.querySelector('a')).toBeNull();
    expect(Object.keys(readStoredItems())).toHaveLength(1);
  });

  it('persists claimed state across unmount and remount', () => {
    const href = 'lifeup://api/reward?type=coin&number=20&content=hi';
    const first = render(
      <MessageContent
        content={`[领金币](${href})`}
        conversationId={1}
        messageId={101}
        inlineTags="assistant"
      />,
    );

    fireEvent.click(first.container.querySelector('a')!);
    expect(first.container.querySelector('[data-lifeup-state="claimed"]')).not.toBeNull();
    first.unmount();

    const second = render(
      <MessageContent
        content={`[领金币](${href})`}
        conversationId={1}
        messageId={101}
        inlineTags="assistant"
      />,
    );
    expect(second.container.querySelector('a')).toBeNull();
    expect(second.container.querySelector('[data-lifeup-state="claimed"]')?.textContent).toContain('已领取 ·');
  });

  it('tracks duplicate identical links in the same message independently', () => {
    const href = 'lifeup://api/reward?type=coin&number=5&content=dup';
    const { container } = render(
      <MessageContent
        content={`[第一份](${href}) 和 [第二份](${href})`}
        conversationId={1}
        messageId={102}
        inlineTags="assistant"
      />,
    );

    const linksBefore = container.querySelectorAll('a[data-lifeup-state="unclaimed"]');
    expect(linksBefore).toHaveLength(2);
    expect(linksBefore[0].getAttribute('data-lifeup-occ')).toBeNull();

    fireEvent.click(linksBefore[0]);

    expect(container.querySelectorAll('[data-lifeup-state="claimed"]')).toHaveLength(1);
    const remaining = container.querySelectorAll('a[data-lifeup-state="unclaimed"]');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].textContent).toBe('第二份');
  });

  it('isolates identical URLs across different messageIds', () => {
    const href = 'lifeup://api/add_item?name=ticket&unlist=true';
    const msgA = render(
      <MessageContent content={`[礼券](${href})`} conversationId={1} messageId={103} inlineTags="assistant" />,
    );
    fireEvent.click(msgA.container.querySelector('a')!);
    expect(msgA.container.querySelector('[data-lifeup-state="claimed"]')).not.toBeNull();

    const msgB = render(
      <MessageContent content={`[礼券](${href})`} conversationId={1} messageId={104} inlineTags="assistant" />,
    );
    expect(msgB.container.querySelector('a[data-lifeup-state="unclaimed"]')).not.toBeNull();
    expect(msgB.container.querySelector('[data-lifeup-state="claimed"]')).toBeNull();
  });

  it('isolates links inside <spoiler> from identical links outside <spoiler>', () => {
    const href = 'lifeup://api/reward?type=coin&number=9&content=secret';
    const content = `[外层奖励](${href})\n\n<spoiler cover="彩蛋">[内层奖励](${href})</spoiler>`;
    const { container } = render(
      <MessageContent content={content} conversationId={1} messageId={105} inlineTags="assistant" />,
    );

    fireEvent.click(screen.getByRole('button', { name: /彩蛋/ }));

    const links = Array.from(container.querySelectorAll('a[data-lifeup-state="unclaimed"]'));
    expect(links).toHaveLength(2);
    const inner = links.find((el) => el.textContent === '内层奖励')!;
    fireEvent.click(inner);

    expect(container.querySelectorAll('[data-lifeup-state="claimed"]')).toHaveLength(1);
    const remaining = container.querySelector('a[data-lifeup-state="unclaimed"]');
    expect(remaining?.textContent).toBe('外层奖励');
  });

  it('preserves claimed state when surrounding prose is edited in place', () => {
    const href = 'lifeup://api/reward?type=coin&number=8&content=edit';
    const view = render(
      <MessageContent
        content={`原始前缀 [奖励](${href}) 原始后缀`}
        conversationId={1}
        messageId={106}
        inlineTags="assistant"
      />,
    );

    fireEvent.click(view.container.querySelector('a')!);
    expect(view.container.querySelector('[data-lifeup-state="claimed"]')).not.toBeNull();

    view.rerender(
      <MessageContent
        content={`修改后的文字 [奖励](${href}) 新后缀`}
        conversationId={1}
        messageId={106}
        inlineTags="assistant"
      />,
    );
    expect(view.container.querySelector('a')).toBeNull();
    expect(view.container.querySelector('[data-lifeup-state="claimed"]')).not.toBeNull();
  });

  it('holds claimable links during streaming without messageId while keeping goto links active', () => {
    const claimHref = 'lifeup://api/reward?type=coin&number=10&content=stream';
    const gotoHref = 'lifeup://api/goto?page=task_detail&task_gid=7';
    const { container } = render(
      <MessageContent
        content={`[领金币](${claimHref}) · [去查看](${gotoHref})`}
        streaming
        localFilePending
        inlineTags="assistant"
      />,
    );

    const pending = container.querySelector('[data-lifeup-state="pending"]');
    expect(pending).not.toBeNull();
    expect(pending?.textContent).toContain('领金币');
    expect(pending?.textContent).toContain('回复完成后可领取');

    const anchors = container.querySelectorAll('a');
    expect(anchors).toHaveLength(1);
    expect(anchors[0].getAttribute('href')).toBe(gotoHref);
  });

  it('supports inline two-step reopen confirmation and updates timestamp only on confirm', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'));
      const href = 'lifeup://api/confirm_dialog?title=test';
      const { container } = render(
        <MessageContent content={`[弹窗领奖](${href})`} conversationId={1} messageId={107} inlineTags="assistant" />,
      );

      fireEvent.click(container.querySelector('a')!);
      const initialStamp = Object.values(readStoredItems())[0];
      expect(initialStamp).toBe('2026-11-20T10:00:00.000Z');

      vi.setSystemTime(new Date('2026-11-20T10:05:00.000Z'));
      fireEvent.click(screen.getByRole('button', { name: '重新打开人升链接' }));
      expect(screen.getByText('重新打开？')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '取消' }));
      expect(screen.queryByText('重新打开？')).toBeNull();
      expect(Object.values(readStoredItems())[0]).toBe(initialStamp);

      fireEvent.click(screen.getByRole('button', { name: '重新打开人升链接' }));
      const confirmAnchor = screen.getByRole('link', { name: '打开' });
      expect(confirmAnchor.getAttribute('href')).toBe(href);

      const reopenAllowed = fireEvent.click(confirmAnchor);
      expect(reopenAllowed).toBe(true);
      expect(screen.queryByText('重新打开？')).toBeNull();
      expect(Object.values(readStoredItems())[0]).toBe('2026-11-20T10:05:00.000Z');
    } finally {
      vi.useRealTimers();
    }
  });

  it('degrades safely on corrupt localStorage JSON and allows claiming', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    window.localStorage.setItem(LIFEUP_CLAIMS_STORAGE_KEY, '{corrupt json');

    const href = 'lifeup://api/reward?type=coin&number=3&content=recover';
    const { container } = render(
      <MessageContent content={`[恢复后领取](${href})`} conversationId={1} messageId={108} inlineTags="assistant" />,
    );

    const anchor = container.querySelector('a[data-lifeup-state="unclaimed"]');
    expect(anchor).not.toBeNull();
    fireEvent.click(anchor!);

    expect(container.querySelector('[data-lifeup-state="claimed"]')).not.toBeNull();
    expect(Object.keys(readStoredItems())).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('falls back to in-memory state when localStorage.setItem throws QuotaExceededError', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });

    const href = 'lifeup://api/reward?type=coin&number=4&content=quota';
    const { container } = render(
      <MessageContent content={`[满额兜底](${href})`} conversationId={1} messageId={109} inlineTags="assistant" />,
    );

    const anchor = container.querySelector('a[data-lifeup-state="unclaimed"]')!;
    const allowed = fireEvent.click(anchor);
    expect(allowed).toBe(true);
    expect(container.querySelector('[data-lifeup-state="claimed"]')).not.toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('evicts the oldest entries when exceeding MAX_LIFEUP_CLAIMS', () => {
    const seed: Record<string, string> = {};
    const baseMs = Date.parse('2026-01-01T00:00:00.000Z');
    for (let i = 0; i < MAX_LIFEUP_CLAIMS; i += 1) {
      seed[`999||0|${i.toString(16).padStart(8, '0')}`] = new Date(baseMs + i * 1000).toISOString();
    }
    window.localStorage.setItem(LIFEUP_CLAIMS_STORAGE_KEY, JSON.stringify({ v: 1, items: seed }));

    const href = 'lifeup://api/reward?type=coin&number=50&content=newest';
    const { container } = render(
      <MessageContent content={`[最新奖励](${href})`} conversationId={1} messageId={110} inlineTags="assistant" />,
    );

    fireEvent.click(container.querySelector('a')!);
    const stored = readStoredItems();
    const keys = Object.keys(stored);
    expect(keys).toHaveLength(MAX_LIFEUP_CLAIMS);
    expect(stored['999||0|00000000']).toBeUndefined();
    expect(stored['999||0|00000001']).toBeDefined();
    expect(keys.some((k) => k.startsWith('110||0|'))).toBe(true);
  });
});
