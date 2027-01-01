import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { ModelCatalog } from 'exo-shared/models';
import { switchTargetModel } from '../features/chat/controls/target';
import { useConversationControls } from '../features/chat/controls/useConversationControls';
import { writeTarget } from '../features/chat/control/prefs';
import { TacticalHud } from '../features/chat/hud/TacticalHud';
import type { AgentPresetRow, ConversationSummary } from '../features/chat/types';
import { installFetch, jsonResponse, unmockFetch } from './helpers';

const AGY = 7;
const VERTEX = 11;
const DS = 2;
const DS_BACKUP = 9;

/** neon and carbon run on AGY; ds has two endpoints of its own and no AGY. */
function buildCatalog(dsDefaultEnabled = true): ModelCatalog {
  const endpoint = (id: number, provider: string, enabled = true) => ({
    id, name: `ep${id}`, provider, execution_type: 'direct_api', execution_adapter: 'internal_http',
    payload_format: 'chat', cache_transport: '', attachment_transports: [], configured: true, enabled,
  });
  return {
    models: [
      { name: 'neon', family: 'gemini', abilities: [], compatible_endpoint_ids: [VERTEX, AGY] },
      { name: 'carbon', family: 'gemini', abilities: [], compatible_endpoint_ids: [VERTEX, AGY] },
      { name: 'ds', family: 'deepseek', abilities: [], compatible_endpoint_ids: [DS_BACKUP, DS] },
    ],
    endpoints: [
      endpoint(AGY, 'antigravity'), endpoint(VERTEX, 'vertex'),
      endpoint(DS_BACKUP, 'deepseek'), endpoint(DS, 'deepseek', dsDefaultEnabled),
    ],
    roles: {
      main: [
        { model: 'neon', default_endpoint: VERTEX },
        { model: 'carbon', default_endpoint: VERTEX },
        { model: 'ds', default_endpoint: DS },
      ],
      support: Object.fromEntries(
        ['general_sub_agent', 'vision_helper', 'grounding', 'image_gen']
          .map((role) => [role, { model: 'ds', default_endpoint: DS }]),
      ),
    },
    providers: [],
  } as ModelCatalog;
}

const preset = {
  id: 3, name: 'Alessandro', default_model: 'neon', agent_type: 'g045', is_visible: true,
} as AgentPresetRow;
const conversation = (): ConversationSummary => ({
  id: 42, name: 'C', createdAt: '2026-09-01T00:00:00Z', thinkingLevel: 'auto', agentType: 'g045',
  agentPresetId: 3, projectId: null, projectName: null, lastMessageAt: null,
  memoryInjectionEnabled: null, isPrime: false, tags: [], sessionPrompt: '',
});

function wrapper({ children }: { children?: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function renderControls(catalog: ModelCatalog) {
  return renderHook(
    (props: { catalog: ModelCatalog; conversation: ConversationSummary }) =>
      useConversationControls({ conversationId: 42, preset, ...props }),
    { wrapper, initialProps: { catalog, conversation: conversation() } },
  );
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  unmockFetch();
  window.localStorage.clear();
});

describe('switchTargetModel (#192)', () => {
  it('keeps an endpoint that also serves the new model', () => {
    expect(switchTargetModel(buildCatalog(), { model: 'neon', endpoint: AGY }, 'carbon'))
      .toEqual({ model: 'carbon', endpoint: AGY });
  });

  it('falls to the new model foreground default otherwise', () => {
    expect(switchTargetModel(buildCatalog(), { model: 'neon', endpoint: AGY }, 'ds'))
      .toEqual({ model: 'ds', endpoint: DS });
  });

  it('leaves the endpoint empty when that default is unusable', () => {
    expect(switchTargetModel(buildCatalog(false), { model: 'neon', endpoint: AGY }, 'ds'))
      .toEqual({ model: 'ds', endpoint: null });
  });
});

describe('model-first selection (#192)', () => {
  it('keeps the chosen model through a refetch and a reload while its endpoint is empty', async () => {
    writeTarget(42, { model: 'neon', endpoint: AGY });
    const { result, rerender, unmount } = renderControls(buildCatalog(false));
    await waitFor(() => expect(result.current.target.endpoint).toBe(AGY));

    act(() => result.current.setModel('ds'));
    expect(result.current.target).toEqual({ model: 'ds', endpoint: null });
    expect(result.current.dispatchSettings).toBeNull();

    rerender({ catalog: buildCatalog(false), conversation: conversation() });
    expect(result.current.target).toEqual({ model: 'ds', endpoint: null });
    unmount();

    const reloaded = renderControls(buildCatalog(false));
    await waitFor(() => expect(reloaded.result.current.target.model).toBe('ds'));
    expect(reloaded.result.current.target.endpoint).toBeNull();

    // Once the default works again it is filled in.
    reloaded.rerender({ catalog: buildCatalog(), conversation: conversation() });
    expect(reloaded.result.current.target).toEqual({ model: 'ds', endpoint: DS });
  });

  it('HUD switches straight to the default and shows "-" for an empty endpoint', async () => {
    installFetch([{ test: '/api/core/model-catalog/', handler: () => jsonResponse(buildCatalog()) }]);
    const onTargetChange = vi.fn();
    const hud = (target: { model: string; endpoint: number | null }) => (
      <TacticalHud
        open onClose={vi.fn()} runtimeUncertain={false} target={target} onTargetChange={onTargetChange}
        transport="sse" thinkingLevel="auto" isG045
      />
    );
    const { rerender } = render(hud({ model: 'neon', endpoint: AGY }), { wrapper });
    fireEvent.change(await screen.findByLabelText('选择模型'), { target: { value: 'ds' } });
    expect(onTargetChange).toHaveBeenCalledWith({ model: 'ds', endpoint: DS });

    rerender(hud({ model: 'ds', endpoint: null }));
    const select = await screen.findByLabelText('选择端点') as HTMLSelectElement;
    expect(within(select).getByRole('option', { name: '-' })).toBeTruthy();
    expect(select.selectedOptions[0].textContent).toBe('-');
    fireEvent.change(select, { target: { value: String(DS_BACKUP) } });
    expect(onTargetChange).toHaveBeenLastCalledWith({ model: 'ds', endpoint: DS_BACKUP });
  });
});
