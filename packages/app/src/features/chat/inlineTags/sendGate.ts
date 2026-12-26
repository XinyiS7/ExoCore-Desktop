import type { InlineStateView } from '../types';

/**
 * The one implementation of the send matrix (#176, contract v1 §7.1). Every
 * entry that sends or rewrites reads this result; none re-derives it.
 */

export type SendGatePhase =
  | 'unavailable'
  | 'running'
  | 'recovery_blocked'
  | 'flushing'
  | 'recovery_open'
  | 'blocked'
  | 'open';

export interface SendGate {
  phase: SendGatePhase;
  /** Ordinary sends (no `edit_message_id`). */
  send: 'none' | 'text' | 'all';
  /** Requests carrying `edit_message_id`: edit and regenerate. */
  rewrite: boolean;
}

/** `null` = the detail has not been read yet, or its latest read failed. */
export function resolveSendGate(state: InlineStateView | null): SendGate {
  if (state === null) return { phase: 'unavailable', send: 'none', rewrite: false };
  const blocked = state.block !== null;
  if (state.backendTurnRunning) return { phase: 'running', send: 'none', rewrite: false };
  if (state.runtimeRecoveryPending && blocked) {
    return { phase: 'recovery_blocked', send: 'none', rewrite: false };
  }
  if (!blocked && state.pendingQueueCount > 0) return { phase: 'flushing', send: 'none', rewrite: false };
  if (state.runtimeRecoveryPending) return { phase: 'recovery_open', send: 'all', rewrite: false };
  if (blocked) return { phase: 'blocked', send: 'text', rewrite: false };
  return { phase: 'open', send: 'all', rewrite: true };
}

/** The backend is about to change this state by itself; decides the polling pace only. */
export function isStateActive(state: InlineStateView): boolean {
  return state.backendTurnRunning || state.block !== null || state.pendingQueueCount > 0;
}
