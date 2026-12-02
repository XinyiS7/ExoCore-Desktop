import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { installFetch, jsonResponse, renderApp, renderV4, unmockFetch } from './helpers';
import { ChatComposer } from '../features/chat/ChatComposer';
import type { ComposeAttachmentApi } from '../features/chat/attachments/useComposeAttachments';
import type { UserAttachmentManagerApi } from '../features/chat/attachments/useUserAttachmentManager';
import type { AudioRecorderApi } from '../features/chat/audio/useAudioRecorder';
import type { AudioRecoveryApi } from '../features/chat/audio/audioRecoveryMachine';

afterEach(() => {
  unmockFetch();
});

const USER_PRESET = {
  id: 2,
  name: 'Alicia',
  description: null,
  agent_type: 'user',
  default_model: '',
  system_prompt: '',
  is_visible: false,
};

const AGENT_PRESET = {
  id: 1,
  name: 'Alessandro',
  description: null,
  agent_type: 'g045',
  default_model: 'gemini-4-argon',
  system_prompt: '',
  is_visible: true,
};

function makeConv(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `会话 ${id}`,
    created_at: '2026-12-01T10:00:00Z',
    frozen_project_ids: [],
    project: 0,
    project_name: null,
    agent_type: 'g045',
    agent_preset_id: 1,
    last_message_at: '2026-12-01T12:00:00Z',
    thinking_level: 'auto',
    memory_injection_enabled: true,
    is_prime: false,
    tags: [],
    session_prompt: '',
    ...overrides,
  };
}

describe('Home whiteboard page', () => {
  it('renders Welcome <user.name> with MoreMenu dropdown, 4 recent chats, and 4 hub entries', async () => {
    installFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([AGENT_PRESET, USER_PRESET]) },
      {
        test: '/api/agents/conversations/',
        handler: () =>
          jsonResponse([
            makeConv(11, { name: '暴雨' }),
            makeConv(12, { name: '晚风' }),
            makeConv(13, { name: '咖啡' }),
            makeConv(14, { name: '冬日' }),
            makeConv(15, { name: '第五条不显示' }),
          ]),
      },
    ]);

    renderApp(['/home']);

    const nameTrigger = await screen.findByRole('button', { name: /Alicia/ });
    fireEvent.click(nameTrigger);
    expect(screen.getByRole('menuitem', { name: '账号 / Profile' })).toHaveAttribute('href', '/account');
    expect(screen.getByRole('menuitem', { name: '设置中心' })).toHaveAttribute('href', '/settings/keys');

    const recentList = await screen.findByRole('list', { name: '最近四个活跃会话' });
    expect(within(recentList).getAllByRole('link')).toHaveLength(4);
    expect(within(recentList).getByText('暴雨')).toBeTruthy();
    expect(within(recentList).queryByText('第五条不显示')).toBeNull();

    const hubList = screen.getByRole('list', { name: '快捷空间入口' });
    const hubLinks = within(hubList).getAllByRole('link');
    expect(hubLinks.map((a) => a.getAttribute('href'))).toEqual([
      '/agents',
      '/projects',
      '/river',
      '/library',
    ]);
  });
});

describe('In-conversation SessionSettingTag (#122)', () => {
  it('pulls open the session settings sheet and saves updated session_prompt', async () => {
    window.localStorage.clear();
    const conv = makeConv(101, { name: '暴雨', session_prompt: '初始设定' });
    const { calls } = installFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([AGENT_PRESET]) },
      { test: '/api/agents/conversations/101/', method: 'GET', handler: () => jsonResponse(conv) },
      {
        test: '/api/agents/conversations/101/',
        method: 'PATCH',
        handler: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}'));
          return jsonResponse({
            ...conv,
            ...body,
            session_prompt_revision: {
              id: 4,
              modified_by: 'Alicia',
              modified_at: '2026-12-02T20:15:00Z',
              before: '初始设定',
            },
          });
        },
      },
      { test: '/api/agents/conversations/101/theater-documents/', handler: () => jsonResponse({ injected: false, total_chars: 0, limit: 15000, documents: [] }) },
      { test: '/api/agents/chat/101/', handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }) },
    ]);

    renderApp(['/chat/101']);

    const tagBtn = await screen.findByRole('button', { name: '打开会话设定' });
    fireEvent.click(tagBtn);

    const dialog = await screen.findByRole('dialog', { name: '会话设定' });
    const textarea = within(dialog).getByLabelText('会话设定');
    expect(textarea).toHaveValue('初始设定');

    fireEvent.change(textarea, { target: { value: '十二月汉堡雨夜' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '会话设定' })).toBeNull());
    const patch = calls.find((c) => c.url.pathname === '/api/agents/conversations/101/' && c.init?.method === 'PATCH');
    expect(patch).toBeTruthy();
    expect(JSON.parse(String(patch?.init?.body))).toEqual({
      tags: [],
      session_prompt: '十二月汉堡雨夜',
    });
    // Self-save marks its own revision seen so no false unread dot appears.
    expect(screen.queryByTestId('session-tag-unread-dot')).toBeNull();
  });

  it('lights up unread dot for external Alessandro revision, refetches on open, shows diff, and supports reload/cancel', async () => {
    window.localStorage.clear();
    let getCount = 0;
    let pendingReload: Record<string, unknown> | null = {
      id: 5,
      version: 1,
      status: 'pending',
      reason: '晚间试菜补丁',
      requested_by: 'Alessandro',
      requested_at: '2026-12-02T20:13:00Z',
      created_at: '2026-12-02T20:13:00Z',
      cancelled_at: null,
      consumed_at: null,
      consumed_path: null,
      old_generation: null,
      new_generation: null,
      instructions_changed: null,
      last_failure_code: null,
      last_failed_at: null,
    };
    const buildConv = (promptText: string, revId: number, beforeText: string) =>
      makeConv(185, {
        name: '暴雨',
        session_prompt: promptText,
        session_prompt_revision: {
          id: revId,
          modified_by: 'Alessandro',
          modified_at: '2026-12-02T20:13:00Z',
          before: beforeText,
        },
        session_reload: pendingReload,
      });

    installFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([AGENT_PRESET]) },
      {
        test: '/api/agents/conversations/185/',
        method: 'GET',
        handler: () => {
          getCount += 1;
          // Second GET (triggered on popover open) returns an even fresher CLI edit.
          if (getCount === 1) return jsonResponse(buildConv('第一版', 2, '旧版'));
          return jsonResponse(buildConv('第一版\n晚间试菜补丁', 3, '第一版'));
        },
      },
      {
        test: '/api/agents/conversations/185/session-reload/',
        method: 'DELETE',
        handler: () => {
          const cancelled = { ...pendingReload, status: 'cancelled' };
          pendingReload = null;
          return jsonResponse({ cancelled });
        },
      },
      {
        test: '/api/agents/conversations/185/session-reload/',
        method: 'POST',
        handler: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}'));
          pendingReload = {
            id: 6,
            version: 1,
            status: 'pending',
            reason: body.reason ?? null,
            requested_by: 'Alicia',
            requested_at: '2026-12-02T20:15:00Z',
            created_at: '2026-12-02T20:15:00Z',
            cancelled_at: null,
            consumed_at: null,
            consumed_path: null,
            old_generation: null,
            new_generation: null,
            instructions_changed: null,
            last_failure_code: null,
            last_failed_at: null,
          };
          return jsonResponse({ reload: pendingReload, created: true });
        },
      },
      { test: '/api/agents/conversations/185/theater-documents/', handler: () => jsonResponse({ injected: false, total_chars: 0, limit: 15000, documents: [] }) },
      { test: '/api/agents/chat/185/', handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }) },
    ]);

    renderApp(['/chat/185']);

    // Unread red dot lights up immediately for Alessandro's unseen revision.
    expect(await screen.findByTestId('session-tag-unread-dot')).toBeTruthy();

    // Clicking "设" opens the sheet and refetches latest detail from server.
    fireEvent.click(screen.getByRole('button', { name: '打开会话设定（有新变更）' }));
    const dialog = await screen.findByRole('dialog', { name: '会话设定' });

    await waitFor(() => expect(getCount).toBeGreaterThanOrEqual(2));
    await waitFor(() =>
      expect(within(dialog).getByLabelText('会话设定')).toHaveValue('第一版\n晚间试菜补丁'),
    );
    expect(within(dialog).getAllByText('Alessandro').length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByText('新变更')).toBeTruthy();

    // Diff preview toggles cleanly.
    fireEvent.click(within(dialog).getByRole('button', { name: '查看变更' }));
    expect(within(dialog).getByLabelText('会话设定变更对比')).toHaveTextContent('晚间试菜补丁');

    // Pending reload is visible and can be cancelled, then re-booked inside the popover.
    expect(within(dialog).getByText('待下轮生效')).toBeTruthy();
    expect(within(dialog).getByText('原因：晚间试菜补丁')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: '撤回预约' }));
    await waitFor(() => expect(within(dialog).queryByText('待下轮生效')).toBeNull());

    fireEvent.change(within(dialog).getByLabelText('会话重载原因'), { target: { value: '手动刷新' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '预约重载' }));
    await waitFor(() => expect(within(dialog).getByText('待下轮生效')).toBeTruthy());
    expect(within(dialog).getByText(/手动刷新/)).toBeTruthy();

    // Closing the popover keeps the red dot cleared because revision #3 was seen.
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭会话设定' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '会话设定' })).toBeNull());
    expect(screen.queryByTestId('session-tag-unread-dot')).toBeNull();
  });

  it('protects dirty local draft when open-time refetch returns a newer server prompt', async () => {
    window.localStorage.clear();
    let resolveSecondGet: ((res: Response) => void) | null = null;
    let getCount = 0;

    installFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([AGENT_PRESET]) },
      {
        test: '/api/agents/conversations/186/',
        method: 'GET',
        handler: () => {
          getCount += 1;
          if (getCount === 1) {
            return jsonResponse(makeConv(186, { name: '草稿测试', session_prompt: '旧设定' }));
          }
          return new Promise<Response>((resolve) => {
            resolveSecondGet = resolve;
          });
        },
      },
      { test: '/api/agents/conversations/186/theater-documents/', handler: () => jsonResponse({ injected: false, total_chars: 0, limit: 15000, documents: [] }) },
      { test: '/api/agents/chat/186/', handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }) },
    ]);

    renderApp(['/chat/186']);
    fireEvent.click(await screen.findByRole('button', { name: '打开会话设定' }));
    const dialog = await screen.findByRole('dialog', { name: '会话设定' });
    const textarea = within(dialog).getByLabelText('会话设定');

    // User edits locally while refetch is in flight.
    fireEvent.change(textarea, { target: { value: '我的未保存草稿' } });

    await waitFor(() => expect(resolveSecondGet).not.toBeNull());
    resolveSecondGet!(
      jsonResponse(
        makeConv(186, {
          name: '草稿测试',
          session_prompt: '远端最新设定',
          session_prompt_revision: {
            id: 9,
            modified_by: 'Alessandro',
            modified_at: '2026-12-02T20:16:00Z',
            before: '旧设定',
          },
        }),
      ),
    );

    // Dirty draft stays intact and offers explicit load-latest action.
    await screen.findByText(/会话设定在外部有更新/);
    expect(textarea).toHaveValue('我的未保存草稿');

    fireEvent.click(within(dialog).getByRole('button', { name: '载入最新' }));
    expect(textarea).toHaveValue('远端最新设定');
  });

  it('supports pulling the tag downward to unroll and pushing upward to roll back up', async () => {
    window.localStorage.clear();
    installFetch([
      { test: '/api/agents/presets/', handler: () => jsonResponse([AGENT_PRESET]) },
      { test: '/api/agents/conversations/187/', method: 'GET', handler: () => jsonResponse(makeConv(187, { name: '卷轴测试', session_prompt: '卷轴内容' })) },
      { test: '/api/agents/conversations/187/theater-documents/', handler: () => jsonResponse({ injected: false, total_chars: 0, limit: 15000, documents: [] }) },
      { test: '/api/agents/chat/187/', handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }) },
    ]);

    renderApp(['/chat/187']);
    const tagBtn = await screen.findByRole('button', { name: '打开会话设定' });

    // Pull down across threshold -> unrolls dialog
    fireEvent.pointerDown(tagBtn, { pointerId: 1, button: 0, pointerType: 'mouse', clientY: 100 });
    fireEvent.pointerMove(tagBtn, { pointerId: 1, clientY: 132 });
    fireEvent.pointerUp(tagBtn, { pointerId: 1, clientY: 132 });

    expect(await screen.findByRole('dialog', { name: '会话设定' })).toBeTruthy();

    // Push upward across threshold -> rolls back up and unmounts dialog
    fireEvent.pointerDown(tagBtn, { pointerId: 2, button: 0, pointerType: 'mouse', clientY: 400 });
    fireEvent.pointerMove(tagBtn, { pointerId: 2, clientY: 368 });
    fireEvent.pointerUp(tagBtn, { pointerId: 2, clientY: 368 });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '会话设定' })).toBeNull());
  });
});

describe('ChatComposer clipboard image paste', () => {
  it('passes pasted image files into compose.addFiles', () => {
    const addFiles = vi.fn().mockResolvedValue(undefined);
    const compose: ComposeAttachmentApi = {
      entries: [],
      anyUploading: false,
      successfulIds: [],
      getSuccessfulIds: () => [],
      uploadingCount: 0,
      addFiles,
      removeEntry: vi.fn(),
      purgeAttachmentId: vi.fn(),
      clearCompose: vi.fn(),
      restoreEntries: vi.fn(),
    };
    const attachmentManager: UserAttachmentManagerApi = {
      rows: [],
      loading: false,
      notice: null,
      frozenInCache: false,
      deletePending: false,
      isDeletePending: () => false,
      refresh: vi.fn(),
      remove: vi.fn(),
      dismissNotice: vi.fn(),
    };
    const recorder: AudioRecorderApi = {
      status: 'idle',
      recordingSeconds: 0,
      blob: null,
      blobUrl: null,
      error: null,
      errorMessage: '',
      mimeType: null,
      start: vi.fn(),
      stop: vi.fn(),
      cancel: vi.fn(),
      fail: vi.fn(),
    };
    const audioRecovery: AudioRecoveryApi = {
      state: null,
      uploading: false,
      uploadError: null,
      retryDecision: { enabled: false, reason: 'none' },
      onRuntimeOutcome: vi.fn(),
      sendRecorded: vi.fn().mockResolvedValue('accepted'),
      retry: vi.fn(),
      purgeAttachmentId: vi.fn(),
      abandon: vi.fn(),
      dismissUploadError: vi.fn(),
      isUploading: () => false,
      hasSnapshot: () => false,
    };

    renderV4(
      <ChatComposer
        conversationId={101}
        status="idle"
        busy={false}
        dispatchSettings={{ model: 'gemini-4-argon', endpoint: 1, thinkingLevel: 'auto', cacheEnabled: true, sessionType: 'lite', memoryInjectionEnabled: true }}
        targetNotice={null}
        projectId={null}
        pendingProjectInsert={null}
        onProjectInsertConsumed={vi.fn()}
        onSend={vi.fn().mockResolvedValue('accepted')}
        onStop={vi.fn()}
        editingTarget={null}
        onCancelEdit={vi.fn()}
        onConfirmEdit={vi.fn().mockResolvedValue('accepted')}
        compose={compose}
        attachmentManager={attachmentManager}
        recorder={recorder}
        audioGate={{ state: 'supported', target: { model: 'gemini-4-argon', endpoint: 1 } }}
        audioRecovery={audioRecovery}
        onRetryAudio={vi.fn()}
      />,
    );

    const textarea = screen.getByRole('textbox', { name: '消息输入框' });
    const imgFile = new File(['png-bytes'], 'clip.png', { type: 'image/png' });
    fireEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => imgFile }],
        files: [imgFile],
        getData: () => '',
      },
    });

    expect(addFiles).toHaveBeenCalledTimes(1);
    expect(addFiles.mock.calls[0][0]).toHaveLength(1);
    expect(addFiles.mock.calls[0][0][0].type).toBe('image/png');
  });
});
