import { useEffect, useRef } from 'react';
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
 * a STOP by itself. Leaving the conversation lets go of the request: it still
 * finishes and refreshes its own detail, but shows nowhere.
 */
export function useBackgroundStop(
  conversationId: number,
  phase: SendGatePhase,
  /** `dataUpdatedAt` of the conversation detail. */
  stateReadAt: number,
): BackgroundStop {
  const { mutate, reset, isIdle, isPending, variables, data, error } = useStopBackendTurnMutation();

  /** Same-tick guard; `isPending` only shows with the next render. */
  const underWay = useRef(false);
  useEffect(
    () => () => {
      underWay.current = false;
      reset();
    },
    [conversationId, reset],
  );

  const stop = () => {
    if (underWay.current) return;
    underWay.current = true;
    mutate(conversationId, {
      // Not called for a request that was let go.
      onSettled: () => {
        underWay.current = false;
      },
    });
  };

  // The turn ended. An unreadable state says nothing about it and keeps the answer.
  const turnOver = phase !== 'running' && phase !== 'unavailable';
  useEffect(() => {
    if (turnOver && !isIdle && !isPending) reset();
  }, [turnOver, isIdle, isPending, reset]);

  // On a route change the first render still sees the request of the old conversation.
  const own = variables === conversationId;
  let notice: BackgroundStopNotice | null = null;
  if (own && error) notice = { kind: 'failed', message: toAppApiError(error).message };
  // 404: only a state read after the answer tells "cannot be stopped" from "had just ended".
  else if (own && data?.status === 'not_found' && data.stateReadAt !== stateReadAt) notice = { kind: 'waiting' };

  return { pending: own && isPending, stop, notice };
}
