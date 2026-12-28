import { afterEach, describe, expect, it } from 'vitest';
import {
  getConversation,
  listConversations,
  normalizeDeliveryState,
  normalizeInlineState,
  updateConversationSettings,
} from '../features/chat/api';
import { isStateActive, resolveSendGate, type SendGate } from '../features/chat/inlineTags/sendGate';
import type { InlineStateView } from '../features/chat/types';
import contract from './fixtures/inline_tags_contract_v1.json';
import { inlineState } from './inlineStateFixture';
import { installFetch, jsonResponse, unmockFetch } from './helpers';

afterEach(() => unmockFetch());

const contractFailure = expect.objectContaining({ code: 'CONTRACT' });

function without(key: string): Record<string, unknown> {
  const state = inlineState();
  delete state[key];
  return state;
}

describe('inline_state v1 normalization', () => {
  it('reads the contract example field by field', () => {
    expect(Object.keys(contract.inline_state).sort()).toEqual(Object.keys(inlineState()).sort());
    expect(normalizeInlineState(contract.inline_state)).toEqual({
      block: { unblockAt: '2026-12-25T19:00:00+00:00' },
      pendingQueueCount: 2,
      backendTurnRunning: false,
      runtimeRecoveryPending: false,
      pins: [{ id: 1, content: '带伞', author: 'human', color: 'lavender', createdAt: '2026-12-25T18:55:00+00:00' }],
      timers: [{ id: 2, title: '看火', fireAt: '2026-12-25T19:05:00+00:00', createdAt: '2026-12-25T18:55:00+00:00' }],
      failedTimers: [
        {
          id: 3,
          title: '复查日志',
          fireAt: '2026-12-25T18:58:00+00:00',
          failedAt: '2026-12-25T18:58:01+00:00',
          failureCode: 'model_unavailable',
        },
      ],
    });
  });

  it.each(Object.keys(inlineState()))('a detail state without %s is a contract error', (key) => {
    expect(() => normalizeInlineState(without(key))).toThrow(contractFailure);
  });

  it.each([
    ['not an object', null],
    ['absent', undefined],
    ['block without a time', inlineState({ block: {} })],
    ['block with an unreadable time', inlineState({ block: { unblock_at: 'soon' } })],
    ['negative count', inlineState({ pending_queue_count: -1 })],
    ['fractional count', inlineState({ pending_queue_count: 1.5 })],
    ['string count', inlineState({ pending_queue_count: '0' })],
    ['non-boolean running', inlineState({ backend_turn_running: 0 })],
    ['non-boolean recovery', inlineState({ runtime_recovery_pending: 'false' })],
    ['running and recovery together', inlineState({ backend_turn_running: true, runtime_recovery_pending: true })],
    ['one failed timer without failure_code', inlineState({
      failed_timers: [
        contract.inline_state.failed_timers[0],
        { ...contract.inline_state.failed_timers[0], id: 4, failure_code: undefined },
      ],
    })],
    ['empty failure_code', inlineState({
      failed_timers: [{ ...contract.inline_state.failed_timers[0], failure_code: '' }],
    })],
  ])('%s is a contract error', (_label, raw) => {
    expect(() => normalizeInlineState(raw)).toThrow(contractFailure);
  });

  it('drops only the malformed row of the display-only lists', () => {
    const state = normalizeInlineState(inlineState({
      pins: [contract.inline_state.pins[0], { id: 'x' }],
      timers: [{ id: 9 }, contract.inline_state.timers[0]],
    }));
    expect(state.pins.map((pin) => pin.id)).toEqual([1]);
    expect(state.timers.map((timer) => timer.id)).toEqual([2]);
  });
});

describe('list and detail endpoints', () => {
  const row = { id: 9, name: 'c', project: 0, is_prime: false };

  it('a list row needs no inline_state; a detail row does', async () => {
    installFetch([
      { test: '/api/agents/conversations/', handler: () => jsonResponse([row]) },
      { test: '/api/agents/conversations/9/', handler: () => jsonResponse(row) },
    ]);
    const [summary] = await listConversations();
    expect(summary.id).toBe(9);
    expect(summary).not.toHaveProperty('inlineState');
    await expect(getConversation(9)).rejects.toMatchObject({ code: 'CONTRACT' });
    await expect(updateConversationSettings(9, { tags: [], sessionPrompt: '' })).rejects.toMatchObject({
      code: 'CONTRACT',
    });
  });

  it('a complete detail row carries the state', async () => {
    installFetch([
      {
        test: '/api/agents/conversations/9/',
        handler: () => jsonResponse({ ...row, inline_state: inlineState({ pending_queue_count: 1 }) }),
      },
    ]);
    expect((await getConversation(9)).inlineState.pendingQueueCount).toBe(1);
  });
});

describe('delivery_state', () => {
  it('knows three values and an absent field', () => {
    expect(normalizeDeliveryState(undefined)).toBe('');
    expect(normalizeDeliveryState('')).toBe('');
    expect(normalizeDeliveryState('queued')).toBe('queued');
    expect(normalizeDeliveryState('admitted')).toBe('admitted');
  });

  it.each(['sent', null, 1])('%s is a contract error', (value) => {
    expect(() => normalizeDeliveryState(value)).toThrow(contractFailure);
  });
});

const state = (
  backendTurnRunning: boolean,
  runtimeRecoveryPending: boolean,
  blocked: boolean,
  pendingQueueCount: number,
): InlineStateView => ({
  backendTurnRunning,
  runtimeRecoveryPending,
  block: blocked ? { unblockAt: '2026-12-25T19:00:00Z' } : null,
  pendingQueueCount,
  pins: [],
  timers: [],
  failedTimers: [],
});

const RUNNING: SendGate = { phase: 'running', send: 'none', rewrite: false };
const RECOVERY_BLOCKED: SendGate = { phase: 'recovery_blocked', send: 'none', rewrite: false };
const FLUSHING: SendGate = { phase: 'flushing', send: 'none', rewrite: false };
const RECOVERY_OPEN: SendGate = { phase: 'recovery_open', send: 'all', rewrite: false };
const BLOCKED: SendGate = { phase: 'blocked', send: 'text', rewrite: false };
const OPEN: SendGate = { phase: 'open', send: 'all', rewrite: true };

describe('send gate', () => {
  it.each([
    // running, recovery, blocked, count
    [true, false, false, 0, RUNNING],
    [true, false, false, 2, RUNNING],
    [true, false, true, 0, RUNNING],
    [true, false, true, 2, RUNNING],
    [false, true, true, 0, RECOVERY_BLOCKED],
    [false, true, true, 2, RECOVERY_BLOCKED],
    [false, true, false, 2, FLUSHING],
    [false, false, false, 2, FLUSHING],
    [false, true, false, 0, RECOVERY_OPEN],
    [false, false, true, 0, BLOCKED],
    [false, false, true, 2, BLOCKED],
    [false, false, false, 0, OPEN],
  ] as const)('running=%s recovery=%s blocked=%s count=%s', (running, recovery, blocked, count, expected) => {
    expect(resolveSendGate(state(running, recovery, blocked, count))).toEqual(expected);
  });

  it('nothing goes out while the state is unknown', () => {
    expect(resolveSendGate(null)).toEqual({ phase: 'unavailable', send: 'none', rewrite: false });
  });

  it('a pending recovery alone is not activity: only a user send changes it', () => {
    expect(isStateActive(state(false, true, false, 0))).toBe(false);
    expect(isStateActive(state(false, false, false, 0))).toBe(false);
    expect(isStateActive(state(true, false, false, 0))).toBe(true);
    expect(isStateActive(state(false, false, true, 0))).toBe(true);
    expect(isStateActive(state(false, false, false, 1))).toBe(true);
  });
});
