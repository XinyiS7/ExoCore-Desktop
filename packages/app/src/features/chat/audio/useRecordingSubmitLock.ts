import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface RecordingSubmitLock {
  /** For rendering. */
  pending: boolean;
  /** Same-tick read. */
  isPending: () => boolean;
  /** `null` when a submission already holds it. */
  acquire: () => number | null;
  /** No-op unless `token` is the current holder. */
  release: (token: number) => void;
}

/**
 * Held by one recording submission from before its upload until the send is
 * handed to the runtime (#176). Only `ChatComposer` takes and releases it.
 * Leaving the conversation drops the holder, so an old submission that ends
 * later cannot release a newer one.
 */
export function useRecordingSubmitLock(conversationId: number): RecordingSubmitLock {
  const [pending, setPending] = useState(false);
  const holder = useRef<number | null>(null);
  const lastToken = useRef(0);

  useEffect(
    () => () => {
      holder.current = null;
      setPending(false);
    },
    [conversationId],
  );

  const isPending = useCallback(() => holder.current !== null, []);
  const acquire = useCallback(() => {
    if (holder.current !== null) return null;
    lastToken.current += 1;
    holder.current = lastToken.current;
    setPending(true);
    return holder.current;
  }, []);
  const release = useCallback((token: number) => {
    if (holder.current !== token) return;
    holder.current = null;
    setPending(false);
  }, []);

  return useMemo(() => ({ pending, isPending, acquire, release }), [pending, isPending, acquire, release]);
}
