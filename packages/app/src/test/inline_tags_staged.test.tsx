import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { MessageContent } from '../features/chat/MessageContent';
import { MessageTimeline } from '../features/chat/MessageTimeline';
import { splitStagedSections, withoutStagedMarkers } from '../features/chat/inlineTags/staged';
import type { MessageView } from '../features/chat/types';
import { renderV4 } from './helpers';

/** #130 — staged sends drawn as separate user bubbles. */

const STAGED = '<staged at="01:55">\n第一条\n\n<staged at="01:57">\n第二条\n\n还是第二条';

function renderUser(content: string) {
  const message = {
    id: 1,
    role: 'user',
    content,
    createdAt: '2026-12-25T02:30:00+01:00',
    indexInSession: 0,
  } as unknown as MessageView;
  const { container } = renderV4(
    <MessageTimeline messages={[message]} hasOlder={false} loadingMore={false} onLoadMore={() => {}} />,
  );
  return container;
}

const texts = (container: HTMLElement, selector: string) =>
  [...container.querySelectorAll(selector)].map((el) => el.textContent?.trim());

describe('staged sends', () => {
  it('splits a flushed batch per marker and leaves other text alone', () => {
    expect(splitStagedSections(STAGED)).toEqual([
      { at: '01:55', content: '第一条' },
      { at: '01:57', content: '第二条\n\n还是第二条' },
    ]);
    expect(splitStagedSections('普通消息')).toBeNull();
    expect(splitStagedSections('`<staged at="01:55">`')).toBeNull();
    expect(withoutStagedMarkers(STAGED)).toBe('第一条\n\n第二条\n\n还是第二条');
  });

  it('draws one bubble per send with its caption outside the bubble', () => {
    const container = renderUser(STAGED);
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(texts(container, '.app-msg-staged-meta')).toEqual(['暂存 · 01:55', '暂存 · 01:57']);
    const bodies = texts(container, '.app-msg-body');
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe('第一条');
    expect(bodies[1]).toContain('还是第二条');
    expect(container.querySelector('.app-msg-body .app-msg-staged-meta')).toBeNull();
    expect(container.textContent).not.toContain('<staged');
  });

  it('skips the bubble of a send that shows nothing', () => {
    const container = renderUser('<staged at="01:55">\n<pin>牛奶</pin>\n\n<staged at="01:57">\n在吗');
    expect(texts(container, '.app-msg-staged-meta')).toEqual(['暂存 · 01:57']);
    expect(texts(container, '.app-msg-body')).toEqual(['在吗']);
  });

  it('keeps an ordinary message in one uncaptioned bubble', () => {
    const container = renderUser('在吗');
    expect(container.querySelectorAll('.app-msg-body')).toHaveLength(1);
    expect(container.querySelector('.app-msg-staged-meta')).toBeNull();
  });

  it('copies the sends without markers', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const container = renderUser(STAGED);
    fireEvent.click(container.querySelector('[aria-label="复制消息内容"]') as HTMLElement);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('第一条\n\n第二条\n\n还是第二条'));
  });

  it('shows an assistant-written marker verbatim', () => {
    const { container } = render(<MessageContent content={'写法是 <staged at="01:55"> 这样'} inlineTags="assistant" />);
    expect(container.textContent).toContain('<staged at="01:55">');
  });
});
