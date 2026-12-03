import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { fetchMessagePage } from './api';
import { queryKeys, type MergedMessages } from './queries';
import type { MessagePage } from './types';
import { isHiddenTimelineRow } from './timelineVisibility';
import {
  clearFlashTimer,
  createFlashHandle,
  parseTargetMessageId,
  readTargetMessageIndex,
  scrollAndFlashMessage,
  stripMessageParam,
  stripTargetMessageIndexState,
  type FlashHandle,
} from './messageFocus';

export const MISSING_SOURCE_MESSAGE_NOTICE = '来源消息已删除，已停留在会话顶部';
export const LOCATE_ERROR_NOTICE = '定位来源消息失败，请稍后重试';

const JUMP_MIN_BATCH = 50;
const JUMP_CONTEXT_BUFFER = 25;
export const JUMP_FALLBACK_BATCH = 250;
export const JUMP_MAX_BATCH = 500;

/**
 * Estimate how many older messages to request in one batch to reach `targetIndex`
 * with a small context cushion above it. Falls back to a large batch when no
 * usable index hint is available (e.g. direct URL paste or compacted indexes).
 */
export function estimateJumpBatchLimit(
  oldestLoadedIndex: number | null,
  targetIndex: number | null,
): number {
  if (
    oldestLoadedIndex !== null &&
    targetIndex !== null &&
    targetIndex < oldestLoadedIndex
  ) {
    const gap = oldestLoadedIndex - targetIndex + JUMP_CONTEXT_BUFFER;
    return Math.min(JUMP_MAX_BATCH, Math.max(JUMP_MIN_BATCH, gap));
  }
  return JUMP_FALLBACK_BATCH;
}

export interface UseMessageJumpOptions {
  conversationId: number;
  conversationReady: boolean;
  merged: MergedMessages | undefined;
  queryClient: QueryClient;
  isFetchingNextPage: boolean;
  isError: boolean;
  isFetchNextPageError: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  isNearBottomRef: MutableRefObject<boolean>;
  setIsAwayFromBottom: (away: boolean) => void;
  onNotice: (message: string) => void;
}

/**
 * Locates a target `?message=<id>` in the conversation timeline (#90):
 * - If already loaded and visible, snaps to it (`behavior: 'auto'`) and flashes it.
 * - If older pages exist, estimates the span from `index_in_session` (when
 *   available via router state) and fetches large batches in memory, then
 *   commits them atomically to React Query's infinite cache so the timeline
 *   re-renders once instead of scrolling screen by screen.
 * - If exhausted (or row is hidden), parks at the top of the conversation and
 *   surfaces a dismissible notice.
 * - Cancels immediately if the user manually interacts with the scroll container,
 *   the conversation switches, or a fetch fails.
 */
export function useMessageJump({
  conversationId,
  conversationReady,
  merged,
  queryClient,
  isFetchingNextPage,
  isError,
  isFetchNextPageError,
  scrollRef,
  isNearBottomRef,
  setIsAwayFromBottom,
  onNotice,
}: UseMessageJumpOptions): { hasActiveJump: boolean; isLocating: boolean } {
  const location = useLocation();
  const navigate = useNavigate();

  const targetMessageId = parseTargetMessageId(location.search);
  const targetMessageIndex = readTargetMessageIndex(location.state);
  const jumpKey =
    conversationId > 0 && targetMessageId !== null
      ? `${conversationId}:${targetMessageId}:${location.key}`
      : null;

  const flashHandleRef = useRef<FlashHandle>(createFlashHandle());
  const settledKeyRef = useRef<string | null>(null);
  const abortedKeyRef = useRef<string | null>(null);
  const activeRunRef = useRef<{ key: string; cancelled: boolean } | null>(null);
  const [isLocating, setIsLocating] = useState(false);

  const hasActiveJump =
    jumpKey !== null &&
    settledKeyRef.current !== jumpKey &&
    abortedKeyRef.current !== jumpKey;

  // Clear pending flash timeout on conversation switch or unmount; keep it
  // running when `?message=` is stripped inside the same conversation.
  useEffect(
    () => () => {
      clearFlashTimer(flashHandleRef.current);
    },
    [conversationId],
  );

  // Cancel any in-flight batch fetch when the jump key changes or on unmount.
  useEffect(
    () => () => {
      if (activeRunRef.current) {
        activeRunRef.current.cancelled = true;
        activeRunRef.current = null;
      }
      setIsLocating(false);
    },
    [jumpKey],
  );

  const clearMessageParam = useCallback(() => {
    const nextSearch = stripMessageParam(location.search);
    const nextState = stripTargetMessageIndexState(location.state);
    if (nextSearch === location.search && nextState === location.state) return;
    navigate(
      { pathname: location.pathname, search: nextSearch },
      { replace: true, state: nextState },
    );
  }, [location.pathname, location.search, location.state, navigate]);

  const parkAtTopAndNotify = useCallback(
    (container: HTMLDivElement | null, key: string) => {
      if (container) {
        container.scrollTop = 0;
        const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
        const nearBottom = distanceToBottom < 80;
        isNearBottomRef.current = nearBottom;
        setIsAwayFromBottom(!nearBottom);
      } else {
        isNearBottomRef.current = false;
      }
      settledKeyRef.current = key;
      onNotice(MISSING_SOURCE_MESSAGE_NOTICE);
      clearMessageParam();
    },
    [clearMessageParam, isNearBottomRef, onNotice, setIsAwayFromBottom],
  );

  // Abort automatic paging/scrolling if the user actively scrolls or grabs the
  // timeline while a jump is in flight.
  useEffect(() => {
    if (!hasActiveJump || !jumpKey || !conversationReady) return;
    const container = scrollRef.current;
    if (!container) return;

    const abort = () => {
      abortedKeyRef.current = jumpKey;
      if (activeRunRef.current && activeRunRef.current.key === jumpKey) {
        activeRunRef.current.cancelled = true;
        activeRunRef.current = null;
      }
      setIsLocating(false);
      clearMessageParam();
    };
    container.addEventListener('wheel', abort, { passive: true, once: true });
    container.addEventListener('touchstart', abort, { passive: true, once: true });
    container.addEventListener('pointerdown', abort, { passive: true, once: true });
    return () => {
      container.removeEventListener('wheel', abort);
      container.removeEventListener('touchstart', abort);
      container.removeEventListener('pointerdown', abort);
    };
  }, [hasActiveJump, jumpKey, conversationReady, scrollRef, clearMessageParam]);

  useEffect(() => {
    if (!jumpKey || targetMessageId === null) return;
    if (settledKeyRef.current === jumpKey || abortedKeyRef.current === jumpKey) return;
    if (!conversationReady || merged === undefined) return;

    if (isError || isFetchNextPageError) {
      abortedKeyRef.current = jumpKey;
      clearMessageParam();
      return;
    }

    // Keep auto-bottom-scroll and arrival fresh-window rebuilds off while
    // locating a historical message.
    isNearBottomRef.current = false;

    const container = scrollRef.current;
    const targetRow = merged.rows.find((row) => row.id === targetMessageId);

    if (targetRow) {
      if (isHiddenTimelineRow(targetRow)) {
        parkAtTopAndNotify(container, jumpKey);
        return;
      }
      if (!container) return;
      if (scrollAndFlashMessage(container, targetMessageId, flashHandleRef.current, 'auto')) {
        settledKeyRef.current = jumpKey;
        clearMessageParam();
      }
      return;
    }

    if (!merged.hasOlder) {
      parkAtTopAndNotify(container, jumpKey);
      return;
    }

    if (isFetchingNextPage) return;
    if (activeRunRef.current?.key === jumpKey && !activeRunRef.current.cancelled) return;

    const cached = queryClient.getQueryData<InfiniteData<MessagePage, number>>(
      queryKeys.messages(conversationId),
    );
    if (!cached || cached.pages.length === 0) return;
    const tail = cached.pages[cached.pages.length - 1];
    if (!tail.hasMore) return;

    const run = { key: jumpKey, cancelled: false };
    activeRunRef.current = run;
    setIsLocating(true);

    const startOffset = tail.offset + tail.messages.length;
    const initialOldestIndex = merged.rows[0]?.indexInSession ?? null;

    void (async () => {
      const fetchedPages: MessagePage[] = [];
      const fetchedParams: number[] = [];
      let cursorOffset = startOffset;
      let oldestLoadedIndex = initialOldestIndex;
      let hasMore = tail.hasMore;
      let found = false;

      try {
        while (hasMore && !found) {
          if (run.cancelled || abortedKeyRef.current === jumpKey) return;
          const limit = estimateJumpBatchLimit(oldestLoadedIndex, targetMessageIndex);
          const page = await fetchMessagePage(conversationId, cursorOffset, limit);
          if (run.cancelled || abortedKeyRef.current === jumpKey) return;

          fetchedPages.push(page);
          fetchedParams.push(cursorOffset);

          if (page.messages.some((m) => m.id === targetMessageId)) {
            found = true;
          }
          if (page.messages.length === 0) {
            hasMore = false;
            break;
          }
          oldestLoadedIndex = page.messages[0].indexInSession;
          cursorOffset = page.offset + page.messages.length;
          hasMore = page.hasMore;
        }

        if (run.cancelled || abortedKeyRef.current === jumpKey) return;
        if (fetchedPages.length > 0) {
          queryClient.setQueryData<InfiniteData<MessagePage, number>>(
            queryKeys.messages(conversationId),
            (prev) => {
              if (!prev || prev.pages.length === 0) return prev;
              const prevTail = prev.pages[prev.pages.length - 1];
              if (prevTail.offset + prevTail.messages.length !== startOffset) return prev;
              return {
                pages: [...prev.pages, ...fetchedPages],
                pageParams: [...prev.pageParams, ...fetchedParams],
              };
            },
          );
        }
      } catch {
        if (run.cancelled || abortedKeyRef.current === jumpKey) return;
        abortedKeyRef.current = jumpKey;
        onNotice(LOCATE_ERROR_NOTICE);
        clearMessageParam();
      } finally {
        if (activeRunRef.current === run) {
          activeRunRef.current = null;
          setIsLocating(false);
        }
      }
    })();
  }, [
    conversationId,
    jumpKey,
    targetMessageId,
    targetMessageIndex,
    conversationReady,
    merged,
    queryClient,
    isError,
    isFetchNextPageError,
    isFetchingNextPage,
    scrollRef,
    isNearBottomRef,
    clearMessageParam,
    onNotice,
    parkAtTopAndNotify,
  ]);

  return { hasActiveJump, isLocating };
}
