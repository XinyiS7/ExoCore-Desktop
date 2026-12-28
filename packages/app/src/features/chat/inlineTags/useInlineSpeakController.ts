import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { retryInlineSpeak, type InlineSpeakRetryOutcome } from '../api';
import { invalidateMessagePages, patchMessageAcrossPages } from '../queries';
import type { MessageView } from '../types';
import { speakFailureMessage, withSpeakAttempt, type SpeakUiState } from './speakContract';

const RETRYING_REFRESH_MS = 2000;
/**
 * How long this page waits for a backend `retrying` before it offers to ask
 * again. A limit of the UI only; the backend decides by its own clock whether
 * asking again takes over.
 */
export const SPEAK_RETRY_STALE_UI_MS = 65_000;

const READ_FAILED = '语音状态同步失败，正在重试';

type TransientError = NonNullable<SpeakUiState['transientError']>;
type TransientErrors = Readonly<Record<string, TransientError>>;

const NO_KEYS: ReadonlySet<string> = new Set();
const NO_ERRORS: TransientErrors = {};

const speakKey = (conversationId: number, messageId: number, tagIndex: number) =>
  `${conversationId}:${messageId}:${tagIndex}`;

/** Both return the same object when nothing goes, so React skips the render. */
function keepKeys(keys: ReadonlySet<string>, keep: (key: string) => boolean): ReadonlySet<string> {
  const kept = [...keys].filter(keep);
  return kept.length === keys.size ? keys : new Set(kept);
}

function keepErrors(
  errors: TransientErrors,
  keep: (key: string, error: TransientError) => boolean,
): TransientErrors {
  const all = Object.entries(errors);
  const kept = all.filter(([key, error]) => keep(key, error));
  return kept.length === all.length ? errors : Object.fromEntries(kept);
}

/** The hint an answer leaves on the card; `null` when the message itself now tells. */
function transientErrorOf(outcome: InlineSpeakRetryOutcome): TransientError | null {
  switch (outcome.kind) {
    case 'rendered':
    case 'failed':
      return null;
    case 'failed_unpersisted':
      return { message: speakFailureMessage(outcome.code), code: outcome.code };
    default:
      return { message: outcome.message, code: null };
  }
}

export interface InlineSpeakControllerOptions {
  conversationId: number;
  /** Loaded history; `undefined` while there is none to judge. */
  rows: readonly MessageView[] | undefined;
  /** The history is being read, or belongs to a turn sent from here: polling waits. */
  isFetchingMessages: boolean;
  refetchCurrentPages: () => Promise<{ isError: boolean }>;
}

/**
 * Asks for a `<speak>` voice again and follows one the backend is making (#176).
 *
 * The message Query stays the only truth about a speak. Kept here is what it
 * cannot know: the request in flight, the hint its answer left, and how long a
 * `retrying` has been watched. Nothing here ever sends a retry by itself.
 */
export function useInlineSpeakController({
  conversationId,
  rows,
  isFetchingMessages,
  refetchCurrentPages,
}: InlineSpeakControllerOptions) {
  const queryClient = useQueryClient();
  /** Readable before the next render: two clicks in one tick send one request. */
  const pendingRef = useRef(new Set<string>());
  const [pendingKeys, setPendingKeys] = useState(NO_KEYS);
  const [errors, setErrors] = useState(NO_ERRORS);
  const [staleKeys, setStaleKeys] = useState(NO_KEYS);
  /** When a backend `retrying` was first seen here. */
  const retryingSince = useRef(new Map<string, number>());

  /** Every speak shown → its state, told apart by failure code as well. */
  const speaks = useMemo(
    () =>
      rows &&
      new Map(
        rows.flatMap((row) =>
          (row.inlineSpeaks ?? []).map((attempt) => [
            speakKey(conversationId, row.id, attempt.tagIndex),
            attempt.errorCode ?? attempt.status,
          ]),
        ),
      ),
    [conversationId, rows],
  );
  const speaksBefore = useRef(speaks);

  useEffect(() => {
    retryingSince.current.clear();
    setErrors(NO_ERRORS);
    setStaleKeys(NO_KEYS);
  }, [conversationId]);

  // Follow the history: start and end the wait of each `retrying`, and drop a
  // hint once the speak it was about has moved on or is gone.
  useEffect(() => {
    if (!speaks) return;
    const before = speaksBefore.current;
    speaksBefore.current = speaks;
    const isRetrying = (key: string) => speaks.get(key) === 'retrying';
    const since = retryingSince.current;
    for (const key of [...since.keys()]) if (!isRetrying(key)) since.delete(key);
    for (const key of speaks.keys()) {
      if (isRetrying(key) && !since.has(key) && !pendingRef.current.has(key)) since.set(key, Date.now());
    }
    setStaleKeys((keys) => keepKeys(keys, isRetrying));
    setErrors((all) =>
      keepErrors(all, (key) => speaks.has(key) && (isRetrying(key) || speaks.get(key) === before?.get(key))),
    );
  }, [speaks, pendingKeys]);

  const watched = [...(speaks ?? [])]
    .filter(([key, state]) => state === 'retrying' && !pendingKeys.has(key) && !staleKeys.has(key))
    .map(([key]) => key)
    .join(' ');

  const latest = useRef({ watched, isFetchingMessages, refetchCurrentPages });
  latest.current = { watched, isFetchingMessages, refetchCurrentPages };

  useEffect(() => {
    if (watched === '') return;
    const keys = watched.split(' ');
    const endOf = (key: string) => (retryingSince.current.get(key) ?? Date.now()) + SPEAK_RETRY_STALE_UI_MS;
    let nextReadAt = Date.now() + RETRYING_REFRESH_MS;
    let timer: number | undefined;

    const read = async () => {
      if (latest.current.isFetchingMessages) return;
      const { isError } = await latest.current.refetchCurrentPages();
      const now = latest.current.watched.split(' ');
      setErrors((all) => {
        const others = keepErrors(all, (_key, error) => error.message !== READ_FAILED);
        if (!isError) return others;
        const failed = keys.filter((key) => now.includes(key));
        return { ...others, ...Object.fromEntries(failed.map((key) => [key, { message: READ_FAILED, code: null }])) };
      });
    };

    const beat = (readNow: boolean) => {
      window.clearTimeout(timer);
      // Hidden: neither read nor give up; `visibilitychange` picks both up again.
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      const over = keys.filter((key) => endOf(key) <= now);
      if (over.length > 0) {
        setStaleKeys((all) => new Set([...all, ...over]));
        setErrors((all) => keepErrors(all, (key, error) => !over.includes(key) || error.message !== READ_FAILED));
      }
      const waiting = keys.filter((key) => !over.includes(key));
      if (readNow || (waiting.length > 0 && now >= nextReadAt)) {
        nextReadAt = now + RETRYING_REFRESH_MS;
        void read();
      }
      if (waiting.length === 0) return;
      timer = window.setTimeout(() => beat(false), Math.min(nextReadAt, ...waiting.map(endOf)) - now);
    };

    const handleVisibility = () => beat(true);
    document.addEventListener('visibilitychange', handleVisibility);
    beat(false);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [watched]);

  const retrySpeak = useCallback(
    async (messageId: number, tagIndex: number) => {
      const key = speakKey(conversationId, messageId, tagIndex);
      if (pendingRef.current.has(key)) return;
      pendingRef.current.add(key);
      setPendingKeys(new Set(pendingRef.current));
      setErrors((all) => keepErrors(all, (other) => other !== key));
      try {
        const outcome = await retryInlineSpeak(conversationId, messageId, tagIndex);
        if (outcome.kind === 'rendered' || outcome.kind === 'failed') {
          const presentation = outcome.kind === 'rendered' ? outcome.presentation : null;
          patchMessageAcrossPages(queryClient, conversationId, messageId, (row) =>
            withSpeakAttempt(row, outcome.attempt, presentation),
          );
          return;
        }
        const error = transientErrorOf(outcome);
        if (error) setErrors((all) => ({ ...all, [key]: error }));
        // Not awaited: the button must not wait for a read that may fail as well.
        if (outcome.kind !== 'rejected') void invalidateMessagePages(queryClient, conversationId);
      } finally {
        pendingRef.current.delete(key);
        setPendingKeys(new Set(pendingRef.current));
      }
    },
    [conversationId, queryClient],
  );

  const getSpeakUiState = useCallback(
    (messageId: number, tagIndex: number): SpeakUiState => {
      const key = speakKey(conversationId, messageId, tagIndex);
      return {
        pending: pendingKeys.has(key),
        staleRetrying: staleKeys.has(key),
        transientError: errors[key] ?? null,
      };
    },
    [conversationId, pendingKeys, staleKeys, errors],
  );

  return { getSpeakUiState, retrySpeak };
}
