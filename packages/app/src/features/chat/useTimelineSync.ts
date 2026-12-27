import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { applyFreshWindow, fetchFreshWindow, STAGING_REFRESH_MS, trackHistory } from './queries';
import type { InlineStateView, MessageView } from './types';

export interface TimelineSyncOptions {
  conversationId: number;
  /** `null` while the state is unavailable: nothing is judged from an old state, debts stay. */
  inlineState: InlineStateView | null;
  rows: readonly MessageView[] | undefined;
  /** A turn sent from here owns the timeline: it draws over the history and reconciles itself. */
  turnActive: boolean;
  /** The same as `turnActive`, readable before the next render. */
  isTurnActive: () => boolean;
  /** The shown history is being read or extended by its own Query. */
  historyBusy: boolean;
  atBottom: boolean;
}

/**
 * Brings the timeline in line with what the backend did on its own (#176):
 * released queues and finished background turns. It compares queued rows shown
 * with `pendingQueueCount`, and keeps one debt for what that comparison cannot
 * show: a running turn that ended, a send queued out of the reader's sight,
 * or an arrival not shown yet (`oweSync`). A read that brought nothing leaves
 * that debt too, whatever started it. Only an applied window pays it. Retries by
 * itself only.
 *
 * What it reads is only a candidate. It replaces the shown window if the history
 * is still the one it was asked for (`trackHistory`, whoever changed it), no turn
 * sent from here owns the timeline, and the reader is at the bottom.
 */
export function useTimelineSync({
  conversationId,
  inlineState,
  rows,
  turnActive,
  isTurnActive,
  historyBusy,
  atBottom,
}: TimelineSyncOptions): { syncFailed: boolean; oweSync: () => void } {
  const queryClient = useQueryClient();
  /** Conversation whose latest attempt failed. */
  const [failedFor, setFailedFor] = useState<number | null>(null);
  /** Bumped to look at the facts again: an attempt settled, or its pause is over. */
  const [round, setRound] = useState(0);
  const lastRunning = useRef<boolean | null>(null);
  const owed = useRef(false);
  const lastAttemptAt = useRef(0);
  const attempt = useRef<symbol | null>(null);

  const guard = useRef({ isTurnActive, atBottom });
  guard.current = { isTurnActive, atBottom };

  useEffect(() => {
    lastRunning.current = null;
    owed.current = false;
    lastAttemptAt.current = 0;
    attempt.current = null;
    setFailedFor(null);
    return () => {
      attempt.current = null;
    };
  }, [conversationId]);

  useEffect(() => {
    // The running state of a turn sent from here is not background news.
    if (inlineState === null || turnActive) return;
    if (lastRunning.current === true && !inlineState.backendTurnRunning) owed.current = true;
    lastRunning.current = inlineState.backendTurnRunning;

    // A read under way holds the debt; what is still owed shows once it settles.
    if (rows === undefined || attempt.current !== null) return;
    const queuedShown = rows.filter((row) => row.deliveryState === 'queued').length;
    if (!owed.current && queuedShown === inlineState.pendingQueueCount) {
      setFailedFor(null);
      return;
    }
    if (!atBottom || historyBusy) return;

    const pause = lastAttemptAt.current + STAGING_REFRESH_MS - Date.now();
    if (pause > 0) {
      const timer = window.setTimeout(() => setRound((n) => n + 1), pause);
      return () => window.clearTimeout(timer);
    }

    const token = Symbol('timeline-sync');
    attempt.current = token;
    lastAttemptAt.current = Date.now();
    // Taken now, so a debt made while this read is under way is not paid by it.
    owed.current = false;
    const settle = (applied: boolean) => {
      attempt.current = null;
      // Also for a count mismatch: the counts may agree again before the retry.
      if (!applied) owed.current = true;
      setRound((n) => n + 1);
    };
    const isHistoryUnchanged = trackHistory(queryClient, conversationId);
    fetchFreshWindow(conversationId).then(
      (page) => {
        if (attempt.current !== token) return;
        const usable =
          isHistoryUnchanged() && !guard.current.isTurnActive() && guard.current.atBottom;
        if (usable) {
          applyFreshWindow(queryClient, conversationId, page, false);
          setFailedFor(null);
        }
        settle(usable);
      },
      () => {
        if (attempt.current !== token) return;
        setFailedFor(conversationId);
        settle(false);
      },
    );
  }, [conversationId, inlineState, rows, turnActive, historyBusy, atBottom, round, queryClient]);

  const oweSync = useCallback(() => {
    owed.current = true;
    setRound((n) => n + 1);
  }, []);

  return { syncFailed: failedFor === conversationId, oweSync };
}
