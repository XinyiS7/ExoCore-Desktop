import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelCatalog } from 'exo-shared/models';
import { AppearanceProvider } from '../app/AppearanceProvider';
import { ConversationPage } from '../features/chat/ConversationPage';
import { getConversation, normalizePersistedTelemetry } from '../features/chat/api';
import { buildHeaderTelemetry, resolveHeaderLastTurn } from '../features/chat/headerTelemetry';
import { normalizeRuntimeTelemetry } from '../features/chat/runtime/events';
import type { RuntimeTelemetry } from '../features/chat/runtime/types';
import { ensureTestLocalStorage, installFetch, jsonResponse, unmockFetch } from './helpers';
import { inlineState } from './inlineStateFixture';

const catalog: ModelCatalog = {
  models: [
    {
      name: 'gemini-4-argon',
      family: 'gemini',
      abilities: ['thinking'],
      compatible_endpoint_ids: [1],
    },
  ],
  endpoints: [
    {
      id: 1,
      name: 'vertex-primary',
      provider: 'vertex',
      execution_type: 'direct_api',
      execution_adapter: 'http',
      payload_format: 'gemini',
      cache_transport: 'cached_content',
      attachment_transports: [],
      configured: true,
      enabled: true,
    },
  ],
  roles: {
    main: [{ model: 'gemini-4-argon', default_endpoint: 1 }],
    support: {
      general_sub_agent: { model: 'gemini-4-argon', default_endpoint: 1 },
      vision_helper: { model: 'gemini-4-argon', default_endpoint: 1 },
      grounding: { model: 'gemini-4-argon', default_endpoint: 1 },
      image_gen: { model: 'gemini-4-argon', default_endpoint: 1 },
    },
  },
  providers: [{ id: 'vertex', display_name: 'Vertex', execution_type: 'direct_api' }],
};

function makeConversationRow(
  id: number,
  lastTurnTelemetry: unknown = null,
) {
  return {
    id,
    name: `Conv #${id}`,
    created_at: '2026-12-13T10:00:00+00:00',
    frozen_project_ids: [],
    project: 0,
    project_name: null,
    agent_type: 'g045',
    agent_preset_id: 1,
    last_message_at: '2026-12-13T21:00:00+00:00',
    thinking_level: 'auto',
    memory_injection_enabled: false,
    is_prime: id === 95,
    inline_state: inlineState(),
    tags: [],
    session_prompt: '',
    session_prompt_revision: null,
    session_reload: null,
    last_turn_telemetry: lastTurnTelemetry,
  };
}

describe('Issue #164 — persisted last_turn_telemetry normalization & arbitration', () => {
  afterEach(() => {
    unmockFetch();
    ensureTestLocalStorage();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('normalizes recorded_at to recordedAt and safely degrades null/malformed persisted telemetry', async () => {
    const valid = normalizeRuntimeTelemetry({
      platform: 'vertex',
      model_name: 'gemini-4-argon',
      input_chars: 25045,
      output_chars: 264,
      cached_input_chars: 10394,
      tool_calls: 0,
      input_tokens: 25045,
      cache_read_tokens: 10394,
      output_tokens: 264,
      thinking_tokens: 0,
      total_tokens: 25309,
      context_count: 7,
      recorded_at: '2026-12-13T21:01:49+00:00',
    });
    expect(valid).toMatchObject({
      inputTokens: 25045,
      cacheReadTokens: 10394,
      outputTokens: 264,
      contextCount: 7,
      recordedAt: '2026-12-13T21:01:49+00:00',
    });

    // Unparseable recorded_at string drops recordedAt while preserving valid numeric fields
    const badDate = normalizeRuntimeTelemetry({
      input_tokens: 1000,
      output_tokens: 50,
      recorded_at: 'not-a-timestamp',
    });
    expect(badDate).toEqual({ inputTokens: 1000, outputTokens: 50 });

    // Non-string recorded_at is rejected as malformed
    expect(
      normalizeRuntimeTelemetry({ input_tokens: 1000, recorded_at: 12345 as unknown as string }),
    ).toBeNull();

    // Null / empty / arbitrary / invalid persisted payloads degrade cleanly to null
    expect(normalizePersistedTelemetry(null)).toBeNull();
    expect(normalizePersistedTelemetry(undefined)).toBeNull();
    expect(normalizePersistedTelemetry({})).toBeNull();
    expect(normalizePersistedTelemetry([])).toBeNull();
    expect(normalizePersistedTelemetry('broken')).toBeNull();
    expect(normalizePersistedTelemetry({ unknown: 1 })).toBeNull();
    expect(normalizePersistedTelemetry({ input_tokens: -5 })).toBeNull();

    installFetch([
      {
        test: '/api/agents/conversations/95/',
        handler: () => jsonResponse(makeConversationRow(95, { input_tokens: -10 })),
      },
    ]);
    const conv = await getConversation(95);
    expect(conv.lastTurnTelemetry).toBeNull();
  });

  it('arbitrates live vs persisted telemetry via Date.parse(recordedAt) with live winning ties', () => {
    const olderPersisted: RuntimeTelemetry = {
      inputTokens: 25000,
      cacheReadTokens: 10000,
      outputTokens: 200,
      contextCount: 7,
      recordedAt: '2026-12-13T21:00:00+00:00',
    };
    const newerLive: RuntimeTelemetry = {
      inputTokens: 40000,
      cacheReadTokens: 30000,
      outputTokens: 500,
      contextCount: 9,
      recordedAt: '2026-12-13T21:05:00+00:00',
    };
    const sameInstantPersisted: RuntimeTelemetry = {
      inputTokens: 99999,
      cacheReadTokens: 0,
      outputTokens: 1,
      contextCount: 99,
      // Same instant as newerLive (21:05 UTC == 22:05 +01:00)
      recordedAt: '2026-12-13T22:05:00+01:00',
    };
    const newerPersisted: RuntimeTelemetry = {
      inputTokens: 80000,
      cacheReadTokens: 64000,
      outputTokens: 900,
      contextCount: 11,
      recordedAt: '2026-12-13T21:10:00+00:00',
    };
    const noTimestampLive: RuntimeTelemetry = {
      inputTokens: 12000,
      outputTokens: 100,
      contextCount: 4,
    };

    // Initial persisted fallback when live is absent
    expect(resolveHeaderLastTurn(null, olderPersisted)).toBe(olderPersisted);
    expect(resolveHeaderLastTurn(null, null)).toBeNull();

    // Newer live wins over older persisted
    expect(resolveHeaderLastTurn(newerLive, olderPersisted)).toBe(newerLive);

    // Equal timestamps: live wins
    expect(resolveHeaderLastTurn(newerLive, sameInstantPersisted)).toBe(newerLive);

    // Newer persisted (e.g. background turn refetched) overtakes stale live
    expect(resolveHeaderLastTurn(newerLive, newerPersisted)).toBe(newerPersisted);

    // Missing/invalid timestamp falls back safely to live when present
    expect(resolveHeaderLastTurn(noTimestampLive, newerPersisted)).toBe(noTimestampLive);
    expect(
      resolveHeaderLastTurn(newerLive, { ...newerPersisted, recordedAt: 'bad-date' }),
    ).toBe(newerLive);

    const header = buildHeaderTelemetry({
      endpoint: catalog.endpoints[0],
      lastTurn: resolveHeaderLastTurn(newerLive, newerPersisted),
      sessionType: 'lite',
    });
    expect(header.leftText).toBe('msg: 11');
    expect(header.rightText).toBe('in:80k/hit:64k(0.80)/out:900');
  });

  it('hydrates header from persisted snapshot without affecting totals, lets live win, lets newer detail refetch overtake stale live, and clears on route switch', async () => {
    ensureTestLocalStorage();
    window.localStorage.clear();
    const encoder = new TextEncoder();

    const persistedV1 = {
      platform: 'vertex',
      model_name: 'gemini-4-argon',
      input_chars: 25045,
      output_chars: 264,
      cached_input_chars: 10394,
      tool_calls: 0,
      input_tokens: 25045,
      cache_read_tokens: 10394,
      output_tokens: 264,
      thinking_tokens: 0,
      total_tokens: 25309,
      context_count: 7,
      recorded_at: '2026-12-13T21:01:49+00:00',
    };
    const liveV2 = {
      platform: 'vertex',
      model_name: 'gemini-4-argon',
      input_chars: 42000,
      output_chars: 400,
      cached_input_chars: 30000,
      tool_calls: 1,
      input_tokens: 42000,
      cache_read_tokens: 30000,
      output_tokens: 400,
      thinking_tokens: 50,
      total_tokens: 42450,
      context_count: 9,
      recorded_at: '2026-12-13T21:05:00+00:00',
    };
    const persistedV3 = {
      platform: 'vertex',
      model_name: 'gemini-4-argon',
      input_chars: 90000,
      output_chars: 1200,
      cached_input_chars: 72000,
      tool_calls: 3,
      input_tokens: 90000,
      cache_read_tokens: 72000,
      output_tokens: 1200,
      thinking_tokens: 100,
      total_tokens: 91300,
      context_count: 13,
      recorded_at: '2026-12-13T21:12:00+00:00',
    };

    let currentConv95Telemetry: unknown = persistedV1;
    const conv96Telemetry: unknown = null;

    installFetch([
      { test: '/api/core/model-catalog/', handler: () => jsonResponse(catalog) },
      { test: '/api/core/ui-prefs/', handler: () => jsonResponse({ composer_placeholder: '' }) },
      {
        test: '/api/agents/presets/',
        handler: () => jsonResponse([{ id: 1, name: 'Alessandro', description: null, agent_type: 'g045', default_model: 'gemini-4-argon', system_prompt: null, is_visible: true }]),
      },
      { test: '/api/agents/projects/', handler: () => jsonResponse([]) },
      { test: '/api/agents/conversations/95/cache/', handler: () => jsonResponse({ status: 'none' }) },
      { test: '/api/agents/conversations/96/cache/', handler: () => jsonResponse({ status: 'none' }) },
      {
        test: '/api/agents/conversations/95/',
        handler: () => jsonResponse(makeConversationRow(95, currentConv95Telemetry)),
      },
      {
        test: '/api/agents/conversations/96/',
        handler: () => jsonResponse(makeConversationRow(96, conv96Telemetry)),
      },
      {
        test: '/api/agents/chat/95/',
        method: 'GET',
        handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }),
      },
      {
        test: '/api/agents/chat/96/',
        method: 'GET',
        handler: () => jsonResponse({ messages: [], total_count: 0, has_more: false }),
      },
      {
        test: '/api/agents/chat/95/',
        method: 'POST',
        handler: () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'event: content\ndata: "live reply"\n\n' +
                      `event: telemetry\ndata: ${JSON.stringify(liveV2)}\n\n` +
                      'event: done\ndata: "[DONE]"\n\n',
                  ),
                );
                controller.close();
              },
            }),
            { headers: { 'Content-Type': 'text/event-stream' } },
          ),
      },
      { test: /\/api\/agents\//, handler: () => jsonResponse([]) },
      { test: /\/api\/collection\//, handler: () => jsonResponse({ items: [], results: [] }) },
    ]);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AppearanceProvider>
          <MemoryRouter initialEntries={['/chat/95']}>
            <Routes>
              <Route
                path="/chat/:conversationId"
                element={
                  <>
                    <Link to="/chat/96">switch-to-96</Link>
                    <ConversationPage />
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </AppearanceProvider>
      </QueryClientProvider>,
    );

    // 1) Initial load hydrates from persisted snapshot
    await waitFor(() => {
      expect(screen.getByText('msg: 7')).toBeInTheDocument();
      expect(screen.getByText('in:25k/hit:10k(0.42)/out:264')).toBeInTheDocument();
    });

    // Persisted hydration MUST NOT count into TacticalHud page-visit totals
    fireEvent.click(screen.getByRole('button', { name: '打开战术面板' }));
    expect(screen.queryByLabelText('本页用量观测')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /关闭/ }));

    // 2) Live turn with newer recorded_at overtakes persisted V1 and increments totals once
    const composer = screen.getByRole('textbox', { name: '消息输入框' });
    fireEvent.change(composer, { target: { value: 'hello live' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => {
      expect(screen.getByText('msg: 9')).toBeInTheDocument();
      expect(screen.getByText('in:42k/hit:30k(0.71)/out:400')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '打开战术面板' }));
    await waitFor(() => {
      expect(screen.getByLabelText('本页用量观测')).toHaveTextContent('已收到 1 次运行用量上报');
    });
    fireEvent.click(screen.getByRole('button', { name: /关闭/ }));

    // 3) Background turn updates DB snapshot -> detail refetch with newer recorded_at overtakes stale live V2
    currentConv95Telemetry = persistedV3;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['conversation', 95] });
    });

    await waitFor(() => {
      expect(screen.getByText('msg: 13')).toBeInTheDocument();
      expect(screen.getByText('in:90k/hit:72k(0.80)/out:1.2k')).toBeInTheDocument();
    });

    // Totals still reflect ONLY the 1 live visit run, untouched by persisted hydration
    fireEvent.click(screen.getByRole('button', { name: '打开战术面板' }));
    expect(screen.getByLabelText('本页用量观测')).toHaveTextContent('已收到 1 次运行用量上报');
    expect(screen.getByLabelText('本页用量观测')).toHaveTextContent('输入 42000');
    fireEvent.click(screen.getByRole('button', { name: /关闭/ }));

    // 4) Switching conversationId clears live telemetryProjection (route-scoped); conv 96 has null persisted
    fireEvent.click(screen.getByText('switch-to-96'));
    await waitFor(() => {
      expect(screen.getByText('Conv #96')).toBeInTheDocument();
    });
    expect(screen.getByText('msg')).toBeInTheDocument();
    expect(screen.queryByText('msg: 9')).toBeNull();
    expect(screen.queryByText('msg: 13')).toBeNull();
    expect(screen.queryByText('in:42k/hit:30k(0.71)/out:400')).toBeNull();
    expect(screen.queryByText('in:90k/hit:72k(0.80)/out:1.2k')).toBeNull();
  });
});
