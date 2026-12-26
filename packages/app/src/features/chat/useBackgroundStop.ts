import { useEffect } from 'react';
import { toAppApiError } from './api';
import type { SendGatePhase } from './inlineTags/sendGate';
import { useStopBackendTurnMutation } from './queries';

export type BackgroundStopNotice = { kind: 'waiting' } | { kind: 'failed'; message: string };

export interface BackgroundStop {
  pending: boolean;
  stop: () => void;
  /** What the last STOP came to, while the turn it was meant for still runs. */
  notice: BackgroundStopNotice | null;
}

/**
 * STOP for a turn this page did not start (#176). A request is over once it is
 * answered; whether the turn ended is told by the detail alone. Never repeats
 * a STOP by itself.
 */
export function useBackgroundStop(
  conversationId: number,
  phase: SendGatePhase,
  /** `dataUpdatedAt` of the conversation detail. */
  stateReadAt: number,
): BackgroundStop {
  const { mutate, reset, isIdle, isPending, variables, data, error } = useStopBackendTurnMutation();

  // The turn ended. An unreadable state says nothing about it and keeps the answer.
  const turnOver = phase !== 'running' && phase !== 'unavailable';
  useEffect(() => {
    if (turnOver && !isIdle && !isPending) reset();
  }, [turnOver, isIdle, isPending, reset]);

  const own = variables === conversationId;
  let notice: BackgroundStopNotice | null = null;
  if (own && error) notice = { kind: 'failed', message: toAppApiError(error).message };
  // 404: only a state read after the answer tells "cannot be stopped" from "had just ended".
  else if (own && data?.status === 'not_found' && data.stateReadAt !== stateReadAt) notice = { kind: 'waiting' };

  return { pending: own && isPending, stop: () => mutate(conversationId), notice };
}
