import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, X } from 'lucide-react';
import { ConversationSettingsForm } from './ConversationSettingsDialog';
import { useDialogA11y } from './dialogA11y';
import {
  getSeenSessionPromptRevision,
  isSessionPromptRevisionUnread,
  markSessionPromptRevisionSeen,
} from './sessionPromptSeen';
import type { ConversationSummary } from './types';
import { ThemeSlotIcon } from '../../themes/ThemeSlotIcon';
import { useThemePack } from '../../themes/useThemePack';
import './sessionSettingTag.css';

const ROLL_CLOSE_MS = 220;

export interface SessionSettingTagProps {
  conversation: ConversationSummary;
  /** Optional manual override; when omitted, computed from session_prompt_revision vs local seen cursor. */
  hasUnreadUpdate?: boolean;
  /** Called when opening the sheet so external CLI/DB writes are fetched immediately. */
  onOpenRefetch?: () => void;
  /** True while conversation detail is currently refetching. */
  isRefetching?: boolean;
}

/**
 * Header-integrated Session Prompt trigger + archival sheet drawer.
 * Displays three states via an overlaid low-saturation ring:
 * - empty: bare icon
 * - active (has prompt / theater / pending reload): muted cool ring
 * - unread (unseen session_prompt_revision): muted red ring + unread marker
 */
export function SessionSettingTag({
  conversation,
  hasUnreadUpdate,
  onOpenRefetch,
  isRefetching = false,
}: SessionSettingTagProps) {
  const activePack = useThemePack();
  const sheetPresentation = activePack.decor?.sheetPresentation ?? 'top-drop';
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const [expanded, setExpanded] = useState(false);
  const [seenRevisionId, setSeenRevisionId] = useState<number | null>(() =>
    getSeenSessionPromptRevision(conversation.id),
  );
  const [highlightedRevisionId, setHighlightedRevisionId] = useState<number | null>(null);

  const closeTimerRef = useRef<number | null>(null);
  const openRafRef = useRef<number | null>(null);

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

  useEffect(() => {
    clearTimers();
    setPhase('closed');
    setExpanded(false);
    setHighlightedRevisionId(null);
    setSeenRevisionId(getSeenSessionPromptRevision(conversation.id));
  }, [conversation.id, clearTimers]);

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
    if (isOpen) closeSheet();
    else openSheet();
  };

  const hasPrompt = conversation.sessionPrompt.trim().length > 0;
  const isTheater = !conversation.isPrime && conversation.tags.includes('theater');
  const hasPendingReload = conversation.sessionReload?.status === 'pending';
  const active = hasPrompt || isTheater || hasPendingReload;
  const stampState: 'unread' | 'active' | 'empty' = showDot
    ? 'unread'
    : active
      ? 'active'
      : 'empty';

  const tooltip = isOpen
    ? '点击关闭会话设定'
    : showDot && revision
      ? `会话设定（${revision.modifiedBy} 有新修改）· 点击查看`
      : hasPendingReload
        ? '会话设定（含待生效重载）· 点击展开'
        : hasPrompt
          ? '会话设定（已配置）· 点击展开'
          : isTheater
            ? '会话设定（剧场模式）· 点击展开'
            : '会话设定 · 点击展开';

  return (
    <>
      <button
        type="button"
        className={`app-icon-btn app-header-prompt-btn${active ? ' app-header-prompt-btn--active' : ''}${showDot ? ' app-header-prompt-btn--unread' : ''}${isOpen ? ' app-header-prompt-btn--open' : ''}`}
        data-stamp-state={stampState}
        aria-label={showDot ? '打开会话设定（有新变更）' : '打开会话设定'}
        aria-expanded={isOpen}
        aria-controls={`session-settings-panel-${conversation.id}`}
        title={tooltip}
        onClick={handleToggle}
      >
        <ThemeSlotIcon
          slot="sessionPrompt"
          size={16}
          fallback={<FileText size={16} aria-hidden="true" />}
        />
        {stampState !== 'empty' ? (
          <span
            className={`app-header-prompt-stamp app-header-prompt-stamp--${stampState}`}
            data-testid={showDot ? 'session-tag-unread-dot' : undefined}
            aria-hidden="true"
          >
            <ThemeSlotIcon
              slot="sessionPromptStamp"
              size={28}
              fallback={
                <svg viewBox="0 0 28 28" width="28" height="28" fill="none">
                  <circle
                    cx="14"
                    cy="14"
                    r="11.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeDasharray="66 6"
                  />
                </svg>
              }
            />
          </span>
        ) : null}
      </button>

      {mounted
        ? createPortal(
            <>
              <div
                className={`app-session-roller-backdrop${expanded ? ' app-session-roller-backdrop--open' : ''}`}
                role="presentation"
                onClick={closeSheet}
              />
              <div
                className={`app-session-drawer-host${expanded ? ' app-session-drawer-host--open' : ''}`}
                data-sheet-presentation={sheetPresentation}
              >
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
                </section>
              </div>
            </>,
            document.body,
          )
        : null}
    </>
  );
}
