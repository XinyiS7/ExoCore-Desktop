import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { MessageView } from '../types';
import { headExcerpt, matchExcerpt, type MatchExcerpt } from './excerpt';
import { withoutStagedMarkers } from '../inlineTags/staged';
import { hasVisibleContent, isHiddenTimelineRow } from '../timelineVisibility';
import {
  clearFlashState,
  createFlashHandle,
  findMessageElement,
  scrollAndFlashMessage,
  type FlashHandle,
} from '../messageFocus';

export interface MinimapEntry {
  id: number;
  head: string;
  hit: MatchExcerpt | null;
}

/**
 * State for the user-message minimap (#72 U5): front-end search over the
 * already-loaded user rows, the row currently in view, and jump-to-message.
 */
export function useMessageMinimap(
  messages: MessageView[],
  scrollRef: RefObject<HTMLDivElement | null>,
  open: boolean,
) {
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<number | null>(null);
  const flashHandle = useRef<FlashHandle>(createFlashHandle());

  const userRows = useMemo(
    // Only user rows the timeline actually draws with visible text (#130 CP1-F04).
    () => messages.filter((m) => m.role === 'user' && hasVisibleContent(m) && !isHiddenTimelineRow(m)),
    [messages],
  );

  const entries = useMemo<MinimapEntry[]>(() => {
    const trimmed = query.trim();
    return userRows.flatMap((m) => {
      const text = withoutStagedMarkers(m.content);
      const hit = trimmed ? matchExcerpt(text, trimmed) : null;
      return hit || !trimmed ? [{ id: m.id, head: headExcerpt(text), hit }] : [];
    });
  }, [userRows, query]);

  // Track the user row nearest the top third of the viewport while open.
  useEffect(() => {
    const container = scrollRef.current;
    if (!open || !container) return;
    const update = () => {
      const probe = container.getBoundingClientRect().top + container.clientHeight / 3;
      let current: number | null = null;
      for (const row of userRows) {
        const el = findMessageElement(container, row.id);
        if (el && el.getBoundingClientRect().top <= probe) current = row.id;
      }
      setActiveId(current ?? userRows[0]?.id ?? null);
    };
    update();
    container.addEventListener('scroll', update, { passive: true });
    return () => container.removeEventListener('scroll', update);
  }, [open, scrollRef, userRows]);

  useEffect(() => () => clearFlashState(flashHandle.current), []);

  const jumpTo = useCallback(
    (id: number) => {
      if (!scrollAndFlashMessage(scrollRef.current, id, flashHandle.current)) return;
      setActiveId(id);
    },
    [scrollRef],
  );

  return { query, setQuery, entries, loadedCount: userRows.length, activeId, jumpTo };
}
