import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { applyFreshWindow, fetchFreshWindow, STAGING_REFRESH_MS } from './queries';
import type { InlineStateView, MessageView } from './types';

export interface TimelineSyncOptions {
  conversationId: number;
  /** `null` while the state is unavailable: nothing is judged from an old state, debts stay. */
  inlineState: InlineStateView | null;
  rows: readonly MessageView[] | undefined;
  localPending: boolean;
  isOperationPending: () => boolean;
  atBottom: boolean;
}

/**
 * Brings the timeline in line with what the backend did on its own (#176):
 * released queues and finished background turns. It compares facts — queued
 * rows shown vs. `pendingQueueCount`, and a running turn that ended — so a
 * missed poll or a failed read is made up later. Retries by itself only.
 */
export function useTimelineSync({
  conversationId,
  inlineState,
  rows,
  localPending,
  isOperationPending,
  atBottom,
}: TimelineSyncOptions): { syncFailed: boolean } {
  const queryClient = useQueryClient();
  /** Conversation whose latest attempt failed. */
  const [failedFor, setFailedFor] = useState<number | null>(null);
  /** Bumped to look at the facts again: an attempt settled, or its pause is over. */
  const [round, setRound] = useState(0);
  const lastRunning = useRef<boolean | null>(null);
  const runEndOwed = useRef(false);
  const lastAttemptAt = useRef(0);
  const attempt = useRef<symbol | null>(null);

  const guard = useRef({ isOperationPending, atBottom });
  guard.current = { isOperationPending, atBottom };

  useEffect(() => {
    lastRunning.current = null;
    runEndOwed.current = false;
    lastAttemptAt.current = 0;
    attempt.current = null;
    setFailedFor(null);
    return () => {
      attempt.current = null;
    };
  }, [conversationId]);

  useEffect(() => {
    // A local operation reconciles its own turn; its running state is not background news.
    if (inlineState === null || localPending) return;
    if (lastRunning.current === true && !inlineState.backendTurnRunning) runEndOwed.current = true;
    lastRunning.current = inlineState.backendTurnRunning;

    if (rows === undefined) return;
    const queuedShown = rows.filter((row) => row.deliveryState === 'queued').length;
    if (!runEndOwed.current && queuedShown === inlineState.pendingQueueCount) {
      setFailedFor(null);
      return;
    }
    if (!atBottom || attempt.current !== null) return;

    const pause = lastAttemptAt.current + STAGING_REFRESH_MS - Date.now();
    if (pause > 0) {
      const timer = window.setTimeout(() => setRound((n) => n + 1), pause);
      return () => window.clearTimeout(timer);
    }

    const token = Symbol('timeline-sync');
    const paysRunEnd = runEndOwed.current;
    attempt.current = token;
    lastAttemptAt.current = Date.now();
    runEndOwed.current = false;
    const settle = (applied: boolean) => {
      attempt.current = null;
      if (!applied && paysRunEnd) runEndOwed.current = true;
      setRound((n) => n + 1);
    };
    fetchFreshWindow(conversationId).then(
      (page) => {
        if (attempt.current !== token) return;
        setFailedFor(null);
        // Applying now would double the live overlay or move a reader away.
        const usable = !guard.current.isOperationPending() && guard.current.atBottom;
        if (usable) applyFreshWindow(queryClient, conversationId, page, false);
        settle(usable);
      },
      () => {
        if (attempt.current !== token) return;
        setFailedFor(conversationId);
        settle(false);
      },
    );
  }, [conversationId, inlineState, rows, localPending, atBottom, round, queryClient]);

  return { syncFailed: failedFor === conversationId };
}
