import { useState } from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureTestLocalStorage, renderV4 } from './helpers';
import { MessageContent, type MessageContentProps } from '../features/chat/MessageContent';
import { MessageTimeline, type MessageTimelineProps } from '../features/chat/MessageTimeline';
import { normalizeMessageRow } from '../features/chat/api';
import { hasVisibleBody, shownSpeakIndexes } from '../features/chat/inlineTags/placeholders';
import type { MessageRow, MessageView } from '../features/chat/types';

/** #176 C2 — what a `<speak>` looks like through its life (contract v2 §12.1, Plan §5.2). */

ensureTestLocalStorage();
beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

const src = (mediaId: number) => `/api/agents/conversations/41/message-attachments/${mediaId}/content/`;

const voice = (id: number, inlineTagIndex: number | null, status = 'ready') => ({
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
    status,
    position: 0,
    display_name: `voice-${id}`,
    mime_type: 'audio/wav',
    file_size: 2048,
    content_url: src(id),
    duration_ms: 1200,
    error_code: null,
  },
  inline_tag_index: inlineTagIndex,
});

const attempt = (tag_index: number, status: string, error_code: string | null = null, retryable?: boolean) => ({
  tag_index,
  status,
  error_code,
  retryable: retryable ?? (status === 'failed' || status === 'unrendered'),
});

const message = (content: string, over: Record<string, unknown> = {}): MessageView =>
  normalizeMessageRow({
    id: 1,
    role: 'assistant',
    content,
    reasoning_content: null,
    platform: null,
    model_version: null,
    token_count: null,
    index_in_session: 1,
    attachment_ids: [],
    attachments: [],
    attachments_meta: null,
    created_at: '2026-12-28T10:00:00Z',
    ...over,
  } as unknown as MessageRow);

type SpeakProps = Pick<MessageTimelineProps, 'getSpeakUiState' | 'onRetrySpeak'>;

const timeline = (messages: MessageView[], props: Partial<MessageTimelineProps> = {}) => (
  <MessageTimeline
    messages={messages}
    conversationId={41}
    hasOlder={false}
    loadingMore={false}
    onLoadMore={() => undefined}
    {...props}
  />
);

const render = (content: string, over: Record<string, unknown> = {}, props: SpeakProps = {}) =>
  renderV4(timeline([message(content, over)], props)).container;

const card = (root: ParentNode) => root.querySelector('[data-itag="speak"]') as HTMLElement;
const label = (root: ParentNode) => card(root).querySelector('.app-itag-speak-label')?.textContent;
const code = (root: ParentNode) => card(root).querySelector('.app-itag-speak-code')?.textContent ?? null;
const srcs = (root: ParentNode | null) =>
  Array.from(root?.querySelectorAll('audio') ?? []).map((audio) => audio.getAttribute('src'));

const ui = (over: Partial<ReturnType<NonNullable<SpeakProps['getSpeakUiState']>>>): SpeakProps => ({
  getSpeakUiState: () => ({ pending: false, staleRetrying: false, transientError: null, ...over }),
});

describe('streaming', () => {
  it('an open speak hides its text and says it is speaking', () => {
    const { container } = renderV4(<MessageContent content="前<speak>悄悄话" inlineTags="assistant" streaming />);
    expect(label(container)).toBe('正在说话…');
    expect(container.textContent).not.toContain('悄悄话');
  });

  it('a closed speak waits for its voice', () => {
    const { container } = renderV4(
      <MessageContent content="<speak>悄悄话</speak>" inlineTags="assistant" streaming />,
    );
    expect(label(container)).toBe('正在合成语音…');
    expect(container.textContent).not.toContain('悄悄话');
  });

  const overlay = (over: Record<string, unknown>) =>
    timeline([], {
      runtimeAssistant: {
        clientKey: 'k',
        content: '<speak>悄悄话</speak>',
        thinking: '',
        isStreaming: false,
        ...over,
      } as unknown as MessageTimelineProps['runtimeAssistant'],
    });

  it('a finished reply that is not persisted yet still waits, it is not called unavailable', () => {
    expect(label(renderV4(overlay({ terminalKind: 'done' })).container)).toBe('正在合成语音…');
  });

  it('a reply that ended in an error does not wait forever', () => {
    const { container } = renderV4(overlay({ terminalKind: 'error', error: { message: '出错了' } }));
    expect(label(container)).toBe('语音不可用');
  });
});

describe('persisted, unclosed', () => {
  it('shows the received text as ordinary Markdown, without the tag head or a card', () => {
    const container = render('前文 <speak emotion="warm">说到 **一半**');
    expect(card(container)).toBeNull();
    expect(container.querySelector('.app-md')?.textContent).toBe('前文 说到 一半');
    expect(container.querySelector('.app-md strong')?.textContent).toBe('一半');
  });

  it('code inside the shown text stays code, unknown tags stay text', () => {
    const container = render('`x` <speak>看 `<b>` 和 <foo>');
    expect([...container.querySelectorAll('.app-inline-code')].map((el) => el.textContent)).toEqual(['x', '<b>']);
    expect(container.querySelector('.app-md')?.textContent).toBe('x 看 <b> 和 <foo>');
  });

  it('blank text leaves neither a visible body nor a bubble', () => {
    expect(hasVisibleBody('<speak>  \n ', 'assistant')).toBe(false);
    expect(hasVisibleBody('<speak>  \n ', 'assistant', true)).toBe(true);
    expect(render('<speak>  \n ').querySelector('article')).toBeNull();
  });

  it('an orphan voice of an unclosed speak stays in the bottom row', () => {
    expect(shownSpeakIndexes('<speak>一</speak><speak>二', 'assistant')).toEqual(new Set([0]));
    const container = render('<speak>没说完', { presentations: [voice(12, 0)] });
    expect(srcs(container.querySelector('[data-testid="message-presentation-media"]'))).toEqual([src(12)]);
  });
});

describe('persisted, closed', () => {
  const S = '<speak>你好</speak>';

  it('rendered: plays in place only; an ordinary voice stays in the bottom row only', () => {
    const container = render(S, {
      presentations: [voice(11, null), voice(12, 0)],
      inline_speaks: [attempt(0, 'rendered')],
    });
    expect(srcs(card(container))).toEqual([src(12)]);
    expect(srcs(container.querySelector('[data-testid="message-presentation-media"]'))).toEqual([src(11)]);
    expect(srcs(container)).toHaveLength(2);
  });

  it('a voice outranks a leftover attempt', () => {
    const container = render(S, { presentations: [voice(12, 0)], inline_speaks: [attempt(0, 'failed', 'x')] });
    expect(srcs(card(container))).toEqual([src(12)]);
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  });

  it.each([
    ['no attempt', {}],
    ['rendered without a presentation', { inline_speaks: [attempt(0, 'rendered')] }],
    [
      'rendered with an unusable presentation',
      { inline_speaks: [attempt(0, 'rendered')], presentations: [voice(12, 0, 'failed')] },
    ],
    ['a malformed attempt', { inline_speaks: [attempt(0, 'unrendered', null, false)] }],
  ])('%s: a static notice, nothing to press', (_label, over) => {
    const container = render(S, over);
    expect(label(container)).toBe('语音不可用');
    expect(card(container).querySelector('button, audio')).toBeNull();
    expect(card(container).className).not.toContain('--live');
  });

  it('failed: readable main text, the code as a weak visible line, a retry', () => {
    const onRetrySpeak = vi.fn();
    const container = render(
      `<roll=1d6>${S}`,
      { inline_speaks: [attempt(1, 'failed', 'artifact_publish_failed')] },
      { onRetrySpeak },
    );
    expect(label(container)).toBe('音频保存失败，可点击重试');
    expect(card(container).getAttribute('aria-label')).toBe('音频保存失败，可点击重试');
    expect(code(container)).toBe('code: artifact_publish_failed');
    expect(card(container).getAttribute('data-error-code')).toBe('artifact_publish_failed');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetrySpeak.mock.calls).toEqual([[1, 1]]);
  });

  it('failed and not retryable: the same text and code, no button', () => {
    const container = render(S, { inline_speaks: [attempt(0, 'failed', 'voice_not_configured', false)] });
    expect(label(container)).toBe('当前角色未配置可用声线');
    expect(code(container)).toBe('code: voice_not_configured');
    expect(card(container).querySelector('button')).toBeNull();
  });

  it('unrendered: the card itself asks for the voice', () => {
    const onRetrySpeak = vi.fn();
    render(S, { inline_speaks: [attempt(0, 'unrendered')] }, { onRetrySpeak });
    fireEvent.click(screen.getByRole('button', { name: '语音尚未生成 · 点击合成' }));
    expect(onRetrySpeak.mock.calls).toEqual([[1, 0]]);
  });

  it.each([
    ['retrying on the server', [attempt(0, 'retrying')], {}],
    ['a request of this page', [attempt(0, 'failed', 'x')], ui({ pending: true })],
    ['a request of this page after the wait ran out', [attempt(0, 'retrying')], ui({ pending: true, staleRetrying: true })],
  ])('%s: busy, nothing to press', (_label, inline_speaks, props) => {
    const container = render(S, { inline_speaks }, props);
    expect(label(container)).toBe('正在重新合成…');
    expect(card(container).getAttribute('aria-busy')).toBe('true');
    expect(card(container).querySelector('button:not(:disabled)')).toBeNull();
  });

  it('retrying past the wait: can be asked again', () => {
    const onRetrySpeak = vi.fn();
    const container = render(
      S,
      { inline_speaks: [attempt(0, 'retrying')] },
      { ...ui({ staleRetrying: true }), onRetrySpeak },
    );
    expect(label(container)).toBe('语音合成等待超时，可尝试重新合成');
    fireEvent.click(screen.getByRole('button', { name: '重新合成' }));
    expect(onRetrySpeak).toHaveBeenCalledTimes(1);
  });

  it('a transient error is an extra line with its own code, never the main text', () => {
    const container = render(
      S,
      { inline_speaks: [attempt(0, 'unrendered')] },
      ui({ transientError: { message: '音频保存失败，可点击重试', code: 'artifact_publish_failed' } }),
    );
    expect(label(container)).toBe('语音尚未生成 · 点击合成');
    expect(card(container).querySelector('.app-itag-speak-note')?.textContent).toBe('音频保存失败，可点击重试');
    expect(code(container)).toBe('code: artifact_publish_failed');
  });
});

describe('the subtree survives updates (CP5-F02)', () => {
  const CONTENT = [
    '<speak>一</speak><speak>二</speak><spoiler cover="结局">他活下来了</spoiler>',
    '',
    '[笔记](file:///D:/a.md) [领取](lifeup://api/add_coin?content=a&number=1)',
  ].join('\n');

  const props = (over: Partial<MessageContentProps> = {}): MessageContentProps => {
    const view = message(CONTENT, {
      presentations: [voice(12, 0)],
      inline_speaks: [attempt(0, 'rendered'), attempt(1, 'failed', 'x')],
    });
    return {
      content: CONTENT,
      inlineTags: 'assistant',
      conversationId: 41,
      messageId: 1,
      inlineVoices: view.presentations,
      inlineSpeaks: view.inlineSpeaks,
      ...over,
    };
  };

  function Harness({ steps }: { steps: MessageContentProps[] }) {
    const [step, setStep] = useState(0);
    return (
      <>
        <button type="button" onClick={() => setStep(step + 1)}>
          next
        </button>
        <MessageContent {...steps[step]} />
      </>
    );
  }

  const next = () => fireEvent.click(screen.getByRole('button', { name: 'next' }));

  it('another speak changing, a pending click and new ids keep the player and the open spoiler', () => {
    const busy = ui({ pending: true }).getSpeakUiState;
    const { container } = renderV4(
      <Harness
        steps={[
          props(),
          props({ inlineSpeaks: [{ tagIndex: 1, status: 'retrying', errorCode: null, retryable: false }] }),
          props({ getSpeakUiState: busy }),
          props({ messageId: 2, localFilePending: true, assistantName: 'Ecki' }),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /结局/ }));
    const player = container.querySelector('audio');
    const spoiler = container.querySelector('.app-itag-spoiler--open');
    expect(player).not.toBeNull();
    expect(spoiler).not.toBeNull();

    for (let step = 1; step <= 3; step += 1) {
      next();
      expect(container.querySelector('audio')).toBe(player);
      expect(container.querySelector('.app-itag-spoiler--open')).toBe(spoiler);
      expect(screen.getByText('他活下来了')).toBeTruthy();
    }
  });

  it('links read the current message: ids, pending state and LifeUp scope', () => {
    const { container } = renderV4(
      <Harness
        steps={[
          props({ messageId: undefined, localFilePending: true }),
          props({ messageId: 7 }),
          props({ messageId: 7, lifeupScope: 'tag:9' }),
        ]}
      />,
    );
    expect(screen.getByText('消息完成后可预览')).toBeTruthy();
    expect(container.querySelector('[data-lifeup-state="pending"]')).not.toBeNull();

    next();
    expect(screen.queryByText('消息完成后可预览')).toBeNull();
    expect(screen.getByRole('button', { name: '笔记' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: '领取' }));
    expect(container.querySelector('[data-lifeup-state="unclaimed"]')).toBeNull();

    // Another scope is another claim: a link still holding the old one would show it as claimed.
    next();
    expect(container.querySelector('[data-lifeup-state="unclaimed"]')).not.toBeNull();
  });
});
