import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { MessageTimeline, type MessageTimelineProps } from '../features/chat/MessageTimeline';
import { formatTimeOfDay } from '../features/chat/time';
import type { MessageView } from '../features/chat/types';
import { renderV4 } from './helpers';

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
