import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { X } from 'lucide-react';
import { ConversationSettingsForm } from './ConversationSettingsDialog';
import { useDialogA11y } from './dialogA11y';
import {
  getSeenSessionPromptRevision,
  isSessionPromptRevisionUnread,
  markSessionPromptRevisionSeen,
} from './sessionPromptSeen';
import type { ConversationSummary } from './types';
import './sessionSettingTag.css';

const ROLL_CLOSE_MS = 240;
const DRAG_TRIGGER_PX = 24;

export interface SessionSettingTagProps {
  conversation: ConversationSummary;
  /** Optional manual override; when omitted, computed from session_prompt_revision vs local seen cursor. */
  hasUnreadUpdate?: boolean;
  /** Called when opening the popover so external CLI/DB writes are fetched immediately. */
  onOpenRefetch?: () => void;
  /** True while conversation detail is currently refetching. */
  isRefetching?: boolean;
}

/**
 * Scroll-roller bookmark tag hanging below the conversation top bar (#122).
 * Pulls down (via click or downward drag) to unroll the Session Settings sheet,
 * and rolls back up into the top bar edge when closed or pushed upward.
 */
export function SessionSettingTag({
  conversation,
  hasUnreadUpdate,
  onOpenRefetch,
  isRefetching = false,
}: SessionSettingTagProps) {
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const [expanded, setExpanded] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [seenRevisionId, setSeenRevisionId] = useState<number | null>(() =>
    getSeenSessionPromptRevision(conversation.id),
  );
  const [highlightedRevisionId, setHighlightedRevisionId] = useState<number | null>(null);

  const closeTimerRef = useRef<number | null>(null);
  const openRafRef = useRef<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    triggered: boolean;
    moved: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (openRafRef.current !== null) {
      window.cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const revision = conversation.sessionPromptRevision ?? null;
  const computedUnread = isSessionPromptRevisionUnread(revision, seenRevisionId);
  const isOpen = phase === 'open';
  const mounted = phase !== 'closed';
  const showDot = hasUnreadUpdate ?? (!isOpen && computedUnread);

  const openSheet = useCallback(() => {
    clearTimers();
    if (revision && computedUnread) {
      setHighlightedRevisionId(revision.id);
    } else {
      setHighlightedRevisionId(null);
    }
    setPhase('open');
    setExpanded(false);
    openRafRef.current = window.requestAnimationFrame(() => {
      openRafRef.current = null;
      setExpanded(true);
    });
    onOpenRefetch?.();
  }, [clearTimers, revision, computedUnread, onOpenRefetch]);

  const closeSheet = useCallback(() => {
    if (phase === 'closed') return;
    clearTimers();
    setExpanded(false);
    setPhase('closing');
    setHighlightedRevisionId(null);
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setPhase('closed');
      return;
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setPhase('closed');
    }, ROLL_CLOSE_MS);
  }, [phase, clearTimers]);

  const panelRef = useDialogA11y(isOpen, closeSheet);

  // Route switch closes immediately and reloads the seen baseline for the new conversation.
  useEffect(() => {
    clearTimers();
    setPhase('closed');
    setExpanded(false);
    setDragOffset(0);
    setHighlightedRevisionId(null);
    setSeenRevisionId(getSeenSessionPromptRevision(conversation.id));
  }, [conversation.id, clearTimers]);

  // While the sheet is open, any visible revision (including one arriving from
  // the open-time refetch) is recorded as seen so rolling up clears the indicator light.
  useEffect(() => {
    if (!isOpen || !revision) return;
    if (isSessionPromptRevisionUnread(revision, seenRevisionId)) {
      setHighlightedRevisionId(revision.id);
    }
    if (seenRevisionId === null || revision.id > seenRevisionId) {
      markSessionPromptRevisionSeen(conversation.id, revision.id);
      setSeenRevisionId(revision.id);
    }
  }, [isOpen, conversation.id, revision, seenRevisionId]);

  const handleToggle = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (isOpen) closeSheet();
    else openSheet();
  };

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      triggered: false,
      moved: false,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events in tests may not support pointer capture.
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || drag.triggered) return;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dy) > 4) drag.moved = true;

    if (!isOpen) {
      const clamped = Math.max(0, Math.min(26, dy * 0.65));
      setDragOffset(clamped);
      if (dy >= DRAG_TRIGGER_PX) {
        drag.triggered = true;
        suppressNextClickRef.current = true;
        setDragOffset(0);
        openSheet();
      }
    } else {
      const clamped = Math.min(0, Math.max(-16, dy * 0.5));
      setDragOffset(clamped);
      if (dy <= -DRAG_TRIGGER_PX) {
        drag.triggered = true;
        suppressNextClickRef.current = true;
        setDragOffset(0);
        closeSheet();
      }
    }
  };

  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved && !drag.triggered) {
      // A noticeable drag that didn't cross the threshold shouldn't accidentally click-toggle.
      suppressNextClickRef.current = Math.abs(event.clientY - drag.startY) > 10;
    }
    dragRef.current = null;
    setDragOffset(0);
  };

  const hasPrompt = conversation.sessionPrompt.trim().length > 0;
  const isTheater = !conversation.isPrime && conversation.tags.includes('theater');
  const hasPendingReload = conversation.sessionReload?.status === 'pending';
  const active = hasPrompt || isTheater || hasPendingReload;

  const tooltip = isOpen
    ? '点击或上推收起会话设定'
    : showDot && revision
      ? `会话设定（${revision.modifiedBy} 有新修改）· 下拉或点击查看`
      : hasPendingReload
        ? '会话设定（含待生效重载）· 下拉或点击展开'
        : hasPrompt
          ? '会话设定（已配置）· 下拉或点击展开'
          : isTheater
            ? '会话设定（剧场模式）· 下拉或点击展开'
            : '会话设定 · 下拉或点击展开';

  return (
    <>
      {mounted ? (
        <div
          className={`app-session-roller-backdrop${expanded ? ' app-session-roller-backdrop--open' : ''}`}
          role="presentation"
          onClick={closeSheet}
        />
      ) : null}

      <div className="app-session-roller">
        {mounted ? (
          <div
            className={`app-session-roller-wrap${expanded ? ' app-session-roller-wrap--open' : ''}`}
          >
            <div className="app-session-roller-inner">
              <section
                id={`session-settings-panel-${conversation.id}`}
                ref={panelRef}
                className="app-session-sheet"
                role="dialog"
                aria-modal="true"
                aria-labelledby="session-settings-sheet-title"
              >
                <div className="app-dialog-head app-session-sheet-head">
                  <div className="app-session-sheet-title-row">
                    <h2 id="session-settings-sheet-title" className="app-h2">
                      会话设定
                    </h2>
                    {isRefetching ? <span className="app-session-syncing">同步中…</span> : null}
                  </div>
                  <button
                    type="button"
                    className="app-icon-btn"
                    aria-label="关闭会话设定"
                    onClick={closeSheet}
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                </div>
                <div className="app-session-sheet-scroll">
                  <ConversationSettingsForm
                    key={conversation.id}
                    conversation={conversation}
                    onClose={closeSheet}
                    promptRows={6}
                    highlightRevisionId={highlightedRevisionId}
                    showReloadControls
                    onRevisionSeen={(revId) =>
                      setSeenRevisionId((prev) => Math.max(prev ?? 0, revId))
                    }
                  />
                </div>
                <div className="app-session-roller-rod" aria-hidden="true" />
              </section>
            </div>
          </div>
        ) : null}

        <button
          type="button"
          className={`app-session-tag${active ? ' app-session-tag--active' : ''}${isOpen ? ' app-session-tag--open' : ''}`}
          style={
            dragOffset !== 0
              ? { ['--session-tag-drag' as string]: `${dragOffset}px` }
              : undefined
          }
          aria-label={showDot ? '打开会话设定（有新变更）' : '打开会话设定'}
          aria-expanded={isOpen}
          aria-controls={`session-settings-panel-${conversation.id}`}
          title={tooltip}
          onClick={handleToggle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        >
          <span className="app-session-tag-cord" aria-hidden="true" />
          <span className="app-session-tag-plate" aria-hidden="true">
            <span
              className={`app-session-tag-hole${showDot ? ' app-session-tag-hole--lit' : ''}`}
              data-testid={showDot ? 'session-tag-unread-dot' : undefined}
            />
            <span className="app-session-tag-glyph">设</span>
          </span>
        </button>
      </div>
    </>
  );
}
