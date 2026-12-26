import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { ChatComposer, type ChatComposerProps } from '../features/chat/ChatComposer';
import type { AudioRecorderApi } from '../features/chat/audio/useAudioRecorder';
import type { AudioRecoveryApi } from '../features/chat/audio/audioRecoveryMachine';
import type { TurnAcceptance } from '../features/chat/runtime/types';
import { IDLE_STATE_REFRESH_MS, STAGING_REFRESH_MS } from '../features/chat/queries';
import { formatBlockRemaining } from '../features/chat/inlineTags/blockTime';
import { installRuntimeFetch, jsonResponse, renderApp, renderV4, unmockFetch } from './helpers';
import { inlineState } from './inlineStateFixture';

/** #130 CP4 / #176 — the block countdown and the text-only composer (D-E). */

describe('block countdown', () => {
  it('formats the remaining block time and ends at zero', () => {
    const now = Date.parse('2026-11-13T16:00:00Z');
    expect(formatBlockRemaining('2026-11-13T16:01:05Z', now)).toBe('1:05');
    expect(formatBlockRemaining('2026-11-13T17:02:03Z', now)).toBe('1:02:03');
    expect(formatBlockRemaining('2026-11-13T16:00:00.400Z', now)).toBe('0:01');
    expect(formatBlockRemaining('2026-11-13T16:00:00Z', now)).toBeNull();
    expect(formatBlockRemaining('not a date', now)).toBeNull();
  });
});

const PRESET = {
  id: 5,
  name: 'Ecki',
  description: null,
  agent_type: 'standard',
  default_model: 'deepseek-v4-flash',
  system_prompt: null,
  is_visible: true,
};

const conversation = (state: Record<string, unknown>) => ({
  id: 60,
  name: 'conv 60',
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
  inline_state: inlineState(state),
});

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const EMPTY_PAGE = { messages: [], total_count: 0, has_more: false };

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  unmockFetch();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('blocked conversation', () => {
  it('a block shows the countdown above the composer; uploads and recording are disabled', async () => {
    installRuntimeFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([PRESET]) },
      {
        test: '/api/agents/conversations/60/',
        handler: () =>
          jsonResponse(conversation({ block: { unblock_at: inMinutes(3) }, pending_queue_count: 1 })),
      },
      { test: '/api/agents/chat/60/', handler: () => jsonResponse(EMPTY_PAGE) },
    ]);
    renderApp(['/chat/60']);

    const countdown = await screen.findByText(/禁言中 · 剩余/);
    expect(countdown.textContent).toMatch(/禁言中 · 剩余 (2:5\d|3:00)/);
    expect(countdown.closest('.app-scroll')).toBeNull();
    expect(screen.getByRole('button', { name: '选择图片附件' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '展开更多附件与游乐抽屉' }));
    expect(screen.getByRole('menuitem', { name: '选择文件附件' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '展开语音输入与 Force Cache' }));
    expect(screen.getByRole('menuitem', { name: '开始录音' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: /消息输入框/ })).toBeEnabled();
  });

  it('without a block uploads stay enabled', async () => {
    installRuntimeFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([PRESET]) },
      { test: '/api/agents/conversations/60/', handler: () => jsonResponse(conversation({})) },
      { test: '/api/agents/chat/60/', handler: () => jsonResponse(EMPTY_PAGE) },
    ]);
    renderApp(['/chat/60']);
    await screen.findByText('还没有消息');
    expect(screen.queryByText(/禁言中/)).toBeNull();
    expect(screen.getByRole('button', { name: '选择图片附件' })).toBeEnabled();
  });

  it('when the countdown runs out the detail is re-read and the composer unlocks', async () => {
    let block: unknown = { unblock_at: new Date(Date.now() + 1200).toISOString() };
    installRuntimeFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([PRESET]) },
      { test: '/api/agents/conversations/60/', handler: () => jsonResponse(conversation({ block })) },
      { test: '/api/agents/chat/60/', handler: () => jsonResponse(EMPTY_PAGE) },
    ]);
    renderApp(['/chat/60']);
    await screen.findByText(/禁言中/);
    expect(screen.getByRole('button', { name: '选择图片附件' })).toBeDisabled();
    block = null;
    await waitFor(() => expect(screen.queryByText(/禁言中/)).toBeNull(), { timeout: 4000 });
    expect(screen.getByRole('button', { name: '选择图片附件' })).toBeEnabled();
  });
});

const detailReads = (calls: { url: URL; init?: RequestInit }[]) =>
  calls.filter((c) => (c.init?.method ?? 'GET') === 'GET' && c.url.pathname === '/api/agents/conversations/60/').length;

describe('detail refresh cadence', () => {
  it('polls every 2s while a queue is pending and slows to 5s once the state is idle', async () => {
    let state: Record<string, unknown> = { pending_queue_count: 1 };
    // The queued row and the count are one fact: the release changes both.
    const page = () => ({
      messages: [
        {
          id: 501,
          role: 'user',
          content: '在吗',
          created_at: '2026-12-25T18:58:00+00:00',
          index_in_session: 0,
          delivery_state: state.pending_queue_count ? 'queued' : 'admitted',
        },
      ],
      total_count: 1,
      has_more: false,
    });
    const { calls } = installRuntimeFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([PRESET]) },
      { test: '/api/agents/conversations/60/', handler: () => jsonResponse(conversation(state)) },
      { test: '/api/agents/chat/60/', handler: () => jsonResponse(page()) },
    ]);
    renderApp(['/chat/60']);
    await screen.findByRole('textbox', { name: /消息输入框/ });
    const first = detailReads(calls);
    await waitFor(() => expect(detailReads(calls)).toBeGreaterThan(first), { timeout: STAGING_REFRESH_MS * 1.5 });

    state = {};
    await waitFor(() => expect(detailReads(calls)).toBeGreaterThan(first + 1), { timeout: STAGING_REFRESH_MS * 1.5 });
    const settled = detailReads(calls);
    await act(() => new Promise((resolve) => setTimeout(resolve, IDLE_STATE_REFRESH_MS * 0.7)));
    expect(detailReads(calls)).toBe(settled);
    await waitFor(() => expect(detailReads(calls)).toBe(settled + 1), { timeout: IDLE_STATE_REFRESH_MS });
  }, 20000);
});

describe('text-only composer with a kept clip / attachment / recovery (CP4-F03)', () => {
  function Harness({
    onSend,
    sendRecorded,
    onRetryAudio,
    withClip,
    withAttachment,
    withRecovery,
    editing,
  }: {
    onSend: ChatComposerProps['onSend'];
    sendRecorded: AudioRecoveryApi['sendRecorded'];
    onRetryAudio: () => void;
    withClip?: boolean;
    withAttachment?: boolean;
    withRecovery?: boolean;
    editing?: boolean;
  }) {
    const [textOnly, setTextOnly] = useState(true);
    const [recorded, setRecorded] = useState(false);
    const cancel = vi.fn(() => setRecorded(false));
    const recorder: AudioRecorderApi = {
      status: recorded ? 'recorded' : 'idle',
      recordingSeconds: 0,
      blob: recorded ? new Blob(['x']) : null,
      blobUrl: null,
      error: null,
      errorMessage: '',
      mimeType: recorded ? 'audio/webm' : null,
      start: vi.fn(),
      stop: vi.fn(),
      cancel,
      fail: vi.fn(),
    };
    const audioRecovery: AudioRecoveryApi = {
      state: withRecovery
        ? {
            kind: 'active',
            snapshot: {
              conversationId: 42,
              attemptKey: 'k',
              originalText: '语音',
              dispatchSettings: { model: 'deepseek-v4-flash', endpoint: 7, thinkingLevel: 'medium', cacheEnabled: true, sessionType: 'full' },
              attachmentIds: [9],
              audioAttachmentIds: [9],
              persistence: { kind: 'unknown', reason: 'x' },
              terminal: 'error',
            },
          } as unknown as AudioRecoveryApi['state']
        : null,
      uploading: false,
      uploadError: null,
      retryDecision: { enabled: true, mode: 'ordinary' },
      onRuntimeOutcome: vi.fn(),
      sendRecorded,
      retry: vi.fn(),
      purgeAttachmentId: vi.fn(),
      abandon: vi.fn(),
      dismissUploadError: vi.fn(),
      isUploading: () => false,
      hasSnapshot: () => false,
    };
    const ids = withAttachment ? [8] : [];
    const props: ChatComposerProps = {
      conversationId: 42,
      status: 'idle',
      busy: false,
      dispatchSettings: { model: 'deepseek-v4-flash', endpoint: 7, thinkingLevel: 'medium', cacheEnabled: true, sessionType: 'full' },
      targetNotice: null,
      projectId: null,
      pendingProjectInsert: null,
      onProjectInsertConsumed: vi.fn(),
      onSend,
      onStop: vi.fn(),
      editingTarget: editing ? ({ id: 3, content: '原文' } as ChatComposerProps['editingTarget']) : null,
      onCancelEdit: vi.fn(),
      onConfirmEdit: vi.fn(async () => 'accepted' as TurnAcceptance),
      compose: {
        entries: [], anyUploading: false, successfulIds: ids, getSuccessfulIds: () => ids, uploadingCount: 0,
        addFiles: vi.fn(), removeEntry: vi.fn(), purgeAttachmentId: vi.fn(), clearCompose: vi.fn(), restoreEntries: vi.fn(),
      },
      attachmentManager: {
        rows: [], loading: false, notice: null, frozenInCache: false, deletePending: false,
        isDeletePending: () => false, refresh: vi.fn(), remove: vi.fn(), dismissNotice: vi.fn(),
      },
      recorder,
      audioGate: { state: 'supported', target: { model: 'deepseek-v4-flash', endpoint: 7 } },
      audioRecovery,
      onRetryAudio,
      textOnly,
    };
    return (
      <>
        <button type="button" onClick={() => setRecorded(Boolean(withClip))}>mount-clip</button>
        <button type="button" onClick={() => setTextOnly(false)}>unlock</button>
        <ChatComposer {...props} />
      </>
    );
  }

  function mount(opts: { withClip?: boolean; withAttachment?: boolean; withRecovery?: boolean; editing?: boolean }) {
    const onSend = vi.fn(async (): Promise<TurnAcceptance> => 'accepted');
    const sendRecorded = vi.fn().mockResolvedValue('accepted' as TurnAcceptance);
    const onRetryAudio = vi.fn();
    renderV4(<Harness onSend={onSend} sendRecorded={sendRecorded} onRetryAudio={onRetryAudio} {...opts} />);
    fireEvent.click(screen.getByRole('button', { name: 'mount-clip' }));
    return { onSend, sendRecorded, onRetryAudio };
  }

  const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

  it('a recorded clip cannot be sent by the voice button, the main button or the shortcut; it is kept and sendable after unlock', async () => {
    const { onSend, sendRecorded } = mount({ withClip: true });
    expect(btn('发送语音').disabled).toBe(true);
    expect(screen.getByText(/暂存期间只能发送文字：录音与附件会保留/)).toBeInTheDocument();
    expect(btn('发送消息').disabled).toBe(true);
    fireEvent.click(btn('发送语音'));
    fireEvent.click(btn('发送消息'));
    const textbox = screen.getByRole('textbox', { name: /消息输入框/ });
    fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(textbox, { key: 'Enter', ctrlKey: true, shiftKey: true });
    await act(() => Promise.resolve());
    expect(sendRecorded).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(btn('取消录音')).toBeEnabled();

    fireEvent.click(btn('unlock'));
    expect(btn('发送语音').disabled).toBe(false);
    fireEvent.click(btn('发送语音'));
    await waitFor(() => expect(sendRecorded).toHaveBeenCalledTimes(1));
  });

  it('an uploaded compose attachment blocks the main send and the cache send while text-only', async () => {
    const { onSend } = mount({ withAttachment: true });
    expect(btn('发送消息').disabled).toBe(true);
    fireEvent.click(btn('展开语音输入与 Force Cache'));
    expect((screen.getByRole('menuitem', { name: '生成Cache并发送' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole('textbox', { name: /消息输入框/ }), { key: 'Enter', shiftKey: true });
    await act(() => Promise.resolve());
    expect(onSend).not.toHaveBeenCalled();
  });

  it('plain text still sends while text-only', async () => {
    const { onSend } = mount({});
    fireEvent.change(screen.getByRole('textbox', { name: /消息输入框/ }), { target: { value: '只是文字' } });
    fireEvent.click(btn('发送消息'));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
  });

  it('audio recovery retry is disabled with the reason, kept, and enabled after unlock', () => {
    const { onRetryAudio } = mount({ withRecovery: true });
    expect(btn('重试语音发送').disabled).toBe(true);
    expect(screen.getByText(/语音会保留，等暂存发出后再重试/)).toBeInTheDocument();
    fireEvent.click(btn('重试语音发送'));
    expect(onRetryAudio).not.toHaveBeenCalled();
    fireEvent.click(btn('unlock'));
    expect(btn('重试语音发送').disabled).toBe(false);
  });

  it('an edit cannot be confirmed while text-only', async () => {
    mount({ editing: true });
    expect(btn('确认修改并发送').disabled).toBe(true);
    expect(btn('确认修改并发送').title).toBe('禁言或暂存期间无法编辑或重新生成消息');
  });
});
