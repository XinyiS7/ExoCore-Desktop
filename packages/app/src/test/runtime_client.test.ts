import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyRuntimeError,
  fetchChatSSEStream,
  isStagedAck,
  pollChatStatus,
  postChatAsync,
  postChatStop,
  postConversationBranch,
} from '../features/chat/runtime/client';
import { AppApiError } from '../features/chat/api';
import type { AsyncAckResponse } from '../features/chat/runtime/types';
import contract from './fixtures/inline_tags_contract_v1.json';
import { installFetch, jsonResponse, unmockFetch } from './helpers';

afterEach(() => unmockFetch());

describe('P1B Runtime Client & Error Classification (§5, §6.6)', () => {
  describe('classifyRuntimeError', () => {
    it('classifies synchronous 4xx errors as safe retryable', () => {
      const err = { status: 400, message: '内容不能为空' };
      const classified = classifyRuntimeError(err);
      expect(classified.retryClass).toBe('safe');
    });

    it('classifies network error or TypeError as uncertain', () => {
      const classified = classifyRuntimeError(new TypeError('Failed to fetch'), 'uncertain');
      expect(classified.code).toBe('NETWORK_ERROR');
      expect(classified.retryClass).toBe('uncertain');
    });

    it('classifies abort error as safe', () => {
      const abortErr = new Error('The user aborted a request.');
      abortErr.name = 'AbortError';
      const classified = classifyRuntimeError(abortErr);
      expect(classified.code).toBe('ABORTED');
      expect(classified.retryClass).toBe('safe');
    });

    it('classifies synchronous 422 preflight errors with backend code as safe', () => {
      const err = new AppApiError('Subscription Runtime accepts PNG, JPEG, and WebP images only', {
        status: 422,
        code: 'runtime_attachment_type_unsupported',
        body: { code: 'runtime_attachment_type_unsupported', message: 'Subscription Runtime accepts PNG, JPEG, and WebP images only' },
      });
      const classified = classifyRuntimeError(err);
      expect(classified.retryClass).toBe('safe');
      expect(classified.code).toBe('runtime_attachment_type_unsupported');
      expect(classified.message).toBe('Subscription Runtime accepts PNG, JPEG, and WebP images only');
    });
  });

  describe('fetchChatSSEStream', () => {
    it('serializes the complete P1D dispatch snapshot without retired fields', async () => {
      const { calls } = installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          handler: () =>
            new Response('event: done\ndata: [DONE]\n\n', {
              status: 200,
              headers: { 'Content-Type': 'text/event-stream' },
            }),
        },
      ]);
      await fetchChatSSEStream({
        conversationId: 10,
        content: '@src/main.ts',
        model: 'deepseek-v4-flash',
        endpoint: 7,
        thinkingLevel: 'high',
        cacheEnabled: false,
        sessionType: 'full',
        memoryInjectionEnabled: true,
      });
      const body = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>;
      expect(body).toEqual({
        content: '@src/main.ts',
        model: 'deepseek-v4-flash',
        endpoint: 7,
        thinking_level: 'high',
        cache_enabled: false,
        session_type: 'full',
        memory_injection_enabled: true,
      });
      expect(body).not.toHaveProperty('temperature');
      expect(body).not.toHaveProperty('galatea_mcp');
      expect(body).not.toHaveProperty('session_id');
    });

    it('returns response with readable stream on successful SSE response', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          handler: () =>
            new Response('event: done\ndata: [DONE]\n\n', {
              status: 200,
              headers: { 'Content-Type': 'text/event-stream' },
            }),
        },
      ]);

      const res = (await fetchChatSSEStream({ conversationId: 10, content: 'test stream' })) as Response;
      expect(res.ok).toBe(true);
      expect(res.body).toBeTruthy();
    });

    it('rejects if server returns non-event-stream content type', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          handler: () => jsonResponse({ message: 'plain json' }),
        },
      ]);

      await expect(
        fetchChatSSEStream({ conversationId: 10, content: 'test' }),
      ).rejects.toThrow('非流式响应类型');
    });
  });

  describe('postChatAsync', () => {
    it('serializes the same P1D snapshot in async mode', async () => {
      const { calls } = installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          handler: () => jsonResponse({ message_id: 'a1b2c3d4', status: 'processing' }),
        },
      ]);
      await postChatAsync({
        conversationId: 10,
        content: 'turn',
        model: 'gemini-audio',
        endpoint: 9,
        thinkingLevel: 'auto',
        cacheEnabled: true,
        sessionType: 'lite',
      });
      expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({
        model: 'gemini-audio',
        endpoint: 9,
        thinking_level: 'auto',
        cache_enabled: true,
        session_type: 'lite',
      });
      expect(JSON.parse(String(calls[0].init?.body))).not.toHaveProperty('memory_injection_enabled');
    });

    it('returns opaque 8-character token upon success', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          handler: () => jsonResponse({ message_id: 'a1b2c3d4', status: 'processing' }),
        },
      ]);

      const res = (await postChatAsync({ conversationId: 10, content: 'test turn' })) as AsyncAckResponse;
      expect(res.message_id).toBe('a1b2c3d4');
      expect(res.status).toBe('processing');
    });

    it('throws ambiguousWrite error if 200 response lacks message_id', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          handler: () => jsonResponse({ status: 'processing' }), // missing message_id
        },
      ]);

      await expect(
        postChatAsync({ conversationId: 10, content: 'test turn' }),
      ).rejects.toThrow('未返回有效的恢复凭据');
    });
  });

  describe('pollChatStatus', () => {
    it('returns status, monotonic cursor, and events', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({
              status: 'processing',
              events: [{ event_type: 'content', delta: 'chunk text' }],
              cursor: 1, // requested 0 + 1 returned event (event-count advance)
              error_message: null,
            }),
        },
      ]);

      const res = await pollChatStatus(10, 'a1b2c3d4', 0);
      expect(res.status).toBe('processing');
      expect(res.cursor).toBe(1);
      expect(res.events).toHaveLength(1);
    });

    it('rejects an unknown status as CONTRACT', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({ status: 'lunchtime', events: [], cursor: 0, error_message: null }),
        },
      ]);
      await expect(pollChatStatus(10, 'tok', 0)).rejects.toThrow('未知的轮询状态');
    });

    it('rejects a negative cursor as CONTRACT', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({ status: 'processing', events: [], cursor: -1, error_message: null }),
        },
      ]);
      await expect(pollChatStatus(10, 'tok', 0)).rejects.toThrow('非负整数');
    });

    it('rejects a regressing cursor (below the requested one) as CONTRACT', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({ status: 'processing', events: [], cursor: 3, error_message: null }),
        },
      ]);
      await expect(pollChatStatus(10, 'tok', 5)).rejects.toThrow('cursor 出现回退');
    });

    it('rejects an event item missing delta as CONTRACT', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({ status: 'processing', events: [{ event_type: 'content' }], cursor: 1, error_message: null }),
        },
      ]);
      await expect(pollChatStatus(10, 'tok', 0)).rejects.toThrow('缺少 delta');
    });

    it('rejects a nonempty event list whose cursor did not advance by its count', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({
              status: 'processing',
              events: [{ event_type: 'content', delta: 'x' }],
              cursor: 1, // requested 0 + 1 event => expected 1 is fine
              error_message: null,
            }),
        },
        {
          test: /^\/api\/agents\/chat\/11\/status\//,
          handler: () =>
            jsonResponse({
              status: 'processing',
              events: [{ event_type: 'content', delta: 'x' }, { event_type: 'content', delta: 'y' }],
              cursor: 3, // expected 2 (0 + 2) — advanced too far
              error_message: null,
            }),
        },
      ]);
      await expect(pollChatStatus(10, 'tok', 0)).resolves.toBeTruthy();
      await expect(pollChatStatus(11, 'tok', 0)).rejects.toThrow('超前于事件数');
    });

    it('rejects a non-object/string error_message type as CONTRACT', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({
              status: 'error',
              events: [],
              cursor: 0,
              error_message: ['not', 'allowed'],
            }),
        },
      ]);
      await expect(pollChatStatus(10, 'tok', 0)).rejects.toThrow('error_message 类型异常');
    });

    it('rejects an async ack whose status is not processing as an uncertain write', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          method: 'POST',
          handler: () => jsonResponse({ message_id: 'abc12345', status: 'done' }, 200),
        },
      ]);
      await expect(postChatAsync({ conversationId: 10, content: 'x' })).rejects.toMatchObject({
        ambiguousWrite: true,
      });
    });

    it('never invents acceptance from a malformed stop 200 body', async () => {
      installFetch([
        {
          test: '/api/agents/chat/10/stop/',
          handler: () => new Response('<html>oops</html>', { status: 200 }),
        },
      ]);
      await expect(postChatStop(10)).rejects.toMatchObject({ ambiguousWrite: true });
    });

    it('preserves the backend machine code from HTTP error bodies', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/$/,
          method: 'POST',
          handler: () =>
            jsonResponse({ error: { code: 'rate_limited', message: '慢一点' } }, 429),
        },
      ]);
      let classified: ReturnType<typeof classifyRuntimeError> | null = null;
      try {
        await fetchChatSSEStream({ conversationId: 10, content: 'x' });
      } catch (e) {
        classified = classifyRuntimeError(e, 'uncertain');
      }
      expect(classified?.code).toBe('rate_limited');
      expect(classified?.status).toBe(429);
    });

    it('rejects an event item missing event_type as CONTRACT', async () => {
      installFetch([
        {
          test: /^\/api\/agents\/chat\/10\/status\//,
          handler: () =>
            jsonResponse({ status: 'processing', events: [{ delta: 'x' }], cursor: 1, error_message: null }),
        },
      ]);
      await expect(pollChatStatus(10, 'tok', 0)).rejects.toThrow('缺少 event_type');
    });

    it('retains typed backend error codes (stream_crashed) through classification', () => {
      const classified = classifyRuntimeError({ code: 'stream_crashed', message: 'generator path failed' }, 'terminal_persisted');
      expect(classified.code).toBe('stream_crashed');
      expect(classified.message).toBe('generator path failed');
      expect(classified.retryClass).toBe('terminal_persisted');
    });
  });

  describe('postChatStop', () => {
    it('handles 200 stop_requested cleanly', async () => {
      installFetch([
        {
          test: '/api/agents/chat/10/stop/',
          handler: () => jsonResponse({ status: 'stop_requested' }),
        },
      ]);

      const res = await postChatStop(10);
      expect(res.ok).toBe(true);
      expect(res.status).toBe('stop_requested');
    });

    it('handles 404 terminal race as honest not_found without throwing', async () => {
      installFetch([
        {
          test: '/api/agents/chat/10/stop/',
          handler: () => new Response(JSON.stringify({ error: 'no active generation' }), { status: 404 }),
        },
      ]);

      const res = await postChatStop(10);
      expect(res.ok).toBe(false);
      expect(res.status).toBe('not_found');
    });
  });

  describe('postConversationBranch', () => {
    it('validates canonical positive conversation_id and never consumes session_id alias', async () => {
      installFetch([
        {
          test: '/api/agents/conversations/10/branch/',
          handler: () =>
            jsonResponse(
              { conversation_id: 88, session_id: 88, name: 'Branch from 10' },
              201,
            ),
        },
      ]);

      const res = await postConversationBranch({ conversationId: 10, branchFromMessageId: 101 });
      expect(res.conversationId).toBe(88);
      expect(res.name).toBe('Branch from 10');
    });

    it('locks repeated submission if 2xx response contains malformed or non-positive conversation_id', async () => {
      installFetch([
        {
          test: '/api/agents/conversations/10/branch/',
          handler: () => jsonResponse({ session_id: 88 }, 201), // missing conversation_id!
        },
      ]);

      await expect(
        postConversationBranch({ conversationId: 10, branchFromMessageId: 101 }),
      ).rejects.toThrow('缺少有效的会话编号');
    });
  });
});

describe('#130 CP4 staged chat POST', () => {
  afterEach(() => unmockFetch());

  it('SSE and async transports both read a JSON staged answer as StagedAck', async () => {
    installFetch([
      {
        test: /^\/api\/agents\/chat\/10\/(\?mode=async)?$/,
        handler: () => jsonResponse(contract.chat_responses.staged.body),
      },
    ]);
    const sse = await fetchChatSSEStream({ conversationId: 10, content: '在吗' });
    expect(isStagedAck(sse)).toBe(true);
    expect(sse).toEqual({ kind: 'staged', messageId: 501, unblockAt: '2026-12-25T19:00:00+00:00' });
    const ack = await postChatAsync({ conversationId: 10, content: '在吗' });
    expect(ack).toEqual({ kind: 'staged', messageId: 501, unblockAt: '2026-12-25T19:00:00+00:00' });
  });

  it.each([
    ['no message_id', { message_id: undefined }],
    ['message_id 0', { message_id: 0 }],
    ['a negative message_id', { message_id: -1 }],
    ['a fractional message_id', { message_id: 1.5 }],
    ['a string message_id', { message_id: '501' }],
    ['no unblock_at', { unblock_at: undefined }],
    ['a null unblock_at', { unblock_at: null }],
    ['an empty unblock_at', { unblock_at: '' }],
    ['an unreadable unblock_at', { unblock_at: 'soon' }],
    ['a non-ISO unblock_at', { unblock_at: '1' }],
    ['an impossible unblock_at', { unblock_at: '2026-13-45T99:00:00Z' }],
  ])('a staged answer with %s is an ambiguous write, not a success', async (_label, over) => {
    const body = { ...contract.chat_responses.staged.body, ...over };
    installFetch([{ test: '/api/agents/chat/10/', handler: () => jsonResponse(body) }]);
    const failure = { code: 'CONTRACT', ambiguousWrite: true };
    await expect(fetchChatSSEStream({ conversationId: 10, content: '在吗' })).rejects.toMatchObject(failure);
    await expect(postChatAsync({ conversationId: 10, content: '在吗' })).rejects.toMatchObject(failure);
  });

  it('a non-staged JSON 200 on the SSE route is still a protocol error', async () => {
    installFetch([{ test: /^\/api\/agents\/chat\/10\/$/, handler: () => jsonResponse({ status: 'ok' }) }]);
    await expect(fetchChatSSEStream({ conversationId: 10, content: 'x' })).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
    });
  });

  it('blocked_no_attachments surfaces as its machine code', async () => {
    installFetch([
      {
        test: /^\/api\/agents\/chat\/10\/$/,
        handler: () => jsonResponse({ code: 'blocked_no_attachments', error: '暂存期间只能发送文字' }, 400),
      },
    ]);
    await expect(fetchChatSSEStream({ conversationId: 10, content: 'x', pendingAttachments: [3] })).rejects.toMatchObject({
      code: 'blocked_no_attachments',
      status: 400,
    });
  });
});
