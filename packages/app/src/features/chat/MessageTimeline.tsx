import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Edit2, GitBranch, RotateCw } from 'lucide-react';
import type { AssistantRunTraceProjection, MessageRole, MessageView } from './types';
import type { OptimisticUserRow, RuntimeAssistantRow } from './runtime/types';
import { MessageContent, type MessageContentProps } from './MessageContent';
import { SpoilerUnlockContext } from './inlineTags/spoilerUnlock';
import { TimerTimelineContext, findLaterTimerResolution } from './inlineTags/timerContext';
import { hasVisibleBody } from './inlineTags/placeholders';
import { splitStagedSections, withoutStagedMarkers, type StagedSection } from './inlineTags/staged';
import { hasVisibleContent, inlineTagRole, isHiddenTimelineRow, messageArtifacts } from './timelineVisibility';
import { AssistantMessageEditor } from './AssistantMessageEditor';
import { formatTimeOfDay } from './time';
import { MessageAttachments } from './attachments/MessageAttachments';
import { MessagePresentations } from './presentations/MessagePresentations';
import { AssistantRunTrace } from './trace/AssistantRunTrace';
import { MessageVoiceControl } from './tts/MessageVoiceControl';
import { VoiceToolErrors } from './voice/VoiceToolErrors';
import { CollectMessageModal } from '../collection/CollectMessageModal';
import { MessageCollectMenu } from './MessageCollectMenu';
import { hasCollectMenuItems, type CollectChoice } from './collectMenuItems';
import { MessageAvatar } from './MessageAvatar';
import { useUserAvatar } from '../../shared/userAvatar';
import { useAgentAvatar } from '../../shared/agentAvatar';
import { useThemePack } from '../../themes/useThemePack';

function runtimeTraceProjection(row: RuntimeAssistantRow): AssistantRunTraceProjection | null {
  if (!row.assistantTrace) return null;
  return {
    version: 1,
    availability: 'available',
    items: row.assistantTrace.items.map((item) =>
      item.kind === 'tool' && item.lifecycle === 'started' && !row.isStreaming
        ? { ...item, lifecycle: 'incomplete' }
        : item,
    ),
  };
}

const ROLE_LABELS: Record<MessageRole, string> = {
  user: '你',
  assistant: 'Taxon',
  system: 'System',
  developer: 'Developer',
};

/**
 * A+ closure: canonical handover proof over the exact `clientTurnId`
 * correlation. Only a drawn `role === 'user'` row carrying the same non-null
 * UUID as this optimistic row counts; content, timestamps, attachments,
 * `indexInSession` and row position are banned as identity evidence. Pure
 * projection — the runtime lifecycle still owns the final cleanup.
 */
function hasExactCanonicalUser(
  messages: MessageView[],
  optimisticUser: OptimisticUserRow | null | undefined,
): boolean {
  if (!optimisticUser) return false;
  return messages.some(
    (message) =>
      message.role === 'user' &&
      typeof message.clientTurnId === 'string' &&
      message.clientTurnId === optimisticUser.clientTurnId,
  );
}

/**
 * Caption of each bubble of a held-back send (#176). Embedded markers speak for
 * the whole message: beside one, a bubble without a marker stays uncaptioned.
 */
function bubbleCaptions(message: MessageView, bubbles: readonly StagedSection[]): (string | null)[] {
  if (bubbles.some(({ at }) => at !== null)) return bubbles.map(({ at }) => (at !== null ? `暂存于 ${at}` : null));
  const caption = deliveryCaption(message);
  return bubbles.map(() => caption);
}

function deliveryCaption(message: MessageView): string | null {
  if (message.deliveryState === 'queued') return '等待发送';
  if (message.deliveryState === 'admitted') return `暂存于 ${formatTimeOfDay(message.createdAt)}`;
  return null;
}

export interface MessageTimelineProps {
  messages: MessageView[];
  /**
   * Conversation identity for row-level actions that need it (P2T voice).
   * Optional so existing direct-render tests keep working unchanged (D12).
   */
  conversationId?: number;
  hasOlder: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  optimisticUser?: OptimisticUserRow | null;
  runtimeAssistant?: RuntimeAssistantRow | null;
  isRunActive?: boolean;
  /** Edit and regenerate of user rows are closed (#176); branch and body edits only follow the run. */
  rewriteLocked?: boolean;
  onEditMessage?: (id: number, content: string, isLatestUser: boolean) => void;
  onRegenerateMessage?: (id: number, isLatestUser: boolean) => void;
  onBranchMessage?: (id: number, snippet: string) => void;
  /** Saves an edited assistant body in place; no truncate, no regenerate (#107). */
  onSaveAssistantMessage?: (id: number, content: string) => Promise<unknown>;
  /** #176: this page's own state of a `<speak>`, and asking for its voice again. */
  getSpeakUiState?: MessageContentProps['getSpeakUiState'];
  onRetrySpeak?: MessageContentProps['onRetrySpeak'];
  /** Replaces the built-in modal for 收藏正文 only; attachments / artifacts always use it (#74). */
  onCollectMessage?: (message: MessageView) => void;
  assistantName?: string;
  /** Preset whose avatar heads assistant rows; null for preset-less chats. */
  assistantPresetId?: number | null;
}

function MessageRowItem({
  message,
  conversationId,
  isLatestUser,
  isRunActive,
  rewriteLocked,
  onEditMessage,
  onRegenerateMessage,
  onBranchMessage,
  onSaveAssistantMessage,
  getSpeakUiState,
  onRetrySpeak,
  onCollect,
  assistantName,
  avatarUrl,
}: {
  message: MessageView;
  conversationId?: number;
  isLatestUser: boolean;
  isRunActive?: boolean;
  rewriteLocked?: boolean;
  onEditMessage?: (id: number, content: string, isLatestUser: boolean) => void;
  onRegenerateMessage?: (id: number, isLatestUser: boolean) => void;
  onBranchMessage?: (id: number, snippet: string) => void;
  onSaveAssistantMessage?: (id: number, content: string) => Promise<unknown>;
  getSpeakUiState?: MessageContentProps['getSpeakUiState'];
  onRetrySpeak?: MessageContentProps['onRetrySpeak'];
  onCollect?: (message: MessageView, choice: CollectChoice) => void;
  assistantName?: string;
  /** Set for user / assistant rows; other roles keep a text label. */
  avatarUrl?: string;
}) {
  const isAssistant = message.role === 'assistant';
  const isUser = message.role === 'user';
  const roleLabel = isAssistant
    ? (assistantName || ROLE_LABELS.assistant)
    : (ROLE_LABELS[message.role] ?? message.role);
  const voice = message.voice;
  const {
    attachments,
    attachmentsMeta,
    hasAttachments,
    voiceToolErrors,
    hasVoiceToolErrors,
    presentations,
    hasPresentations,
    inlineVoices,
  } = useMemo(() => messageArtifacts(message), [message]);
  const hasReasoning = Boolean(message.reasoningContent);
  // Body as shown after inline-tag projection (a pure <pin> shows nothing, #130 D-F).
  const hasContentText = hasVisibleContent(message);
  const hasUserCards = isUser && presentations.some((item) => item.card !== null);
  // One bubble per staged send (#130); every other message is a single bubble.
  const bubbles = useMemo<StagedSection[]>(() => {
    const sections = isUser ? splitStagedSections(message.content ?? '') : null;
    const shown = sections?.filter((section) => hasVisibleBody(section.content, 'user')) ?? [];
    return shown.length > 0 ? shown : [{ at: null, content: message.content }];
  }, [isUser, message.content]);
  const captions = bubbleCaptions(message, bubbles);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const copyTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  const handleCopyContent = async () => {
    if (!message.content) return;
    try {
      await navigator.clipboard.writeText(isUser ? withoutStagedMarkers(message.content) : message.content);
      setCopied(true);
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Graceful fallback
    }
  };

  const activePack = useThemePack();
  const userCornerTL = isUser ? activePack.assets?.userBubbleTopCorner : undefined;
  const userCornerBR = isUser ? activePack.assets?.userBubbleBottomCorner : undefined;

  return (
    <article
      className={`app-msg app-msg--${message.role}${message.deliveryState === 'queued' ? ' app-msg--queued' : ''}`}
      data-role={message.role}
      data-message-id={message.id}
    >
      <header className="app-msg-head">
        {avatarUrl !== undefined ? (
          <MessageAvatar src={avatarUrl} name={roleLabel} />
        ) : (
          <span className="app-msg-role">{roleLabel}</span>
        )}
        <span className="app-msg-time">{formatTimeOfDay(message.createdAt)}</span>
        {isAssistant && (message.platform || message.modelVersion) ? (
          <span className="app-msg-model">
            {[message.platform, message.modelVersion].filter(Boolean).join(' · ')}
          </span>
        ) : null}
      </header>

      {bubbles.map((bubble, index) => {
        // Attachments and cards belong to the message, so they close its last bubble.
        const isLast = index === bubbles.length - 1;
        const caption = captions[index];
        return (
          <Fragment key={index}>
            {caption !== null ? <p className="app-msg-staged-meta">{caption}</p> : null}
            <div
              className={
                hasUserCards
                  ? `app-msg-body app-msg-body--with-cards${hasContentText ? '' : ' app-msg-body--cards-only'}`
                  : 'app-msg-body'
              }
            >
              {userCornerTL ? (
                <img src={userCornerTL} alt="" aria-hidden="true" className="app-msg-corner app-msg-corner--tl" />
              ) : null}
              {userCornerBR ? (
                <img src={userCornerBR} alt="" aria-hidden="true" className="app-msg-corner app-msg-corner--br" />
              ) : null}
              {isAssistant && (message.assistantRunTrace || hasReasoning) ? (
                <AssistantRunTrace
                  reasoning={message.reasoningContent}
                  projection={message.assistantRunTrace}
                  legacyToolDetailsUnavailable={
                    message.assistantRunTrace?.availability === 'legacy_unavailable' ||
                    (!message.assistantRunTrace && hasReasoning)
                  }
                />
              ) : null}
              {editing && onSaveAssistantMessage ? (
                <AssistantMessageEditor
                  initialContent={message.content}
                  saveDisabled={isRunActive}
                  assistantName={assistantName}
                  onSave={(content) => onSaveAssistantMessage(message.id, content)}
                  onClose={() => setEditing(false)}
                />
              ) : hasContentText ? (
                <MessageContent
                  content={bubble.content}
                  conversationId={isAssistant ? conversationId : undefined}
                  messageId={isAssistant ? message.id : undefined}
                  inlineTags={inlineTagRole(message.role)}
                  inlineRolls={message.inlineRolls}
                  inlineVoices={inlineVoices}
                  inlineSpeaks={message.inlineSpeaks}
                  getSpeakUiState={getSpeakUiState}
                  onRetrySpeak={onRetrySpeak}
                  assistantName={assistantName}
                />
              ) : hasAttachments || hasVoiceToolErrors || hasPresentations || message.content?.trim() ? null : (
                <span className="app-muted">（空消息）</span>
              )}
              {isLast && hasAttachments ? (
                <MessageAttachments
                  attachments={attachments}
                  meta={attachmentsMeta}
                  conversationId={conversationId}
                />
              ) : null}
              {isLast && hasPresentations ? (
                <MessagePresentations
                  presentations={presentations}
                  role={isUser ? 'user' : 'assistant'}
                  conversationId={conversationId}
                />
              ) : null}
              {isLast && hasVoiceToolErrors ? <VoiceToolErrors errors={voiceToolErrors} /> : null}
            </div>
          </Fragment>
        );
      })}

      {/* Unified action bar below the message (#72 U3). Edit / regenerate /
          branch stay run-locked (§7.1, §7.4, §7.5); the P2T voice control
          deliberately is not (D7). */}
      {(isUser || isAssistant) && !editing ? (
        <div className="app-msg-actions">
          {hasContentText ? (
            <button
              type="button"
              className="app-msg-action-btn"
              onClick={handleCopyContent}
              title={copied ? '已复制消息内容' : '复制消息内容'}
              aria-label={copied ? '已复制消息内容' : '复制消息内容'}
            >
              {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
              {copied ? '已复制' : '复制'}
            </button>
          ) : null}
          {conversationId !== undefined &&
          isAssistant &&
          voice !== null &&
          voice !== undefined &&
          voice.available ? (
            <MessageVoiceControl
              conversationId={conversationId}
              messageId={message.id}
              voice={voice}
            />
          ) : null}
          {isAssistant && onBranchMessage && (
            <button
              type="button"
              className="app-msg-action-btn"
              disabled={isRunActive}
              onClick={() => onBranchMessage(message.id, message.content)}
              title="从该回答派生新会话"
              aria-label="从该回答派生新会话"
            >
              <GitBranch size={12} aria-hidden="true" />
              分支
            </button>
          )}
          {hasCollectMenuItems(message) ? (
            <MessageCollectMenu message={message} onCollect={(choice) => onCollect?.(message, choice)} />
          ) : null}
          {isAssistant && hasContentText && onSaveAssistantMessage && (
            <button
              type="button"
              className="app-msg-action-btn"
              disabled={isRunActive}
              onClick={() => setEditing(true)}
              title={assistantName?.trim() ? `编辑此条 ${assistantName.trim()} 消息` : '编辑此条回复'}
              aria-label={assistantName?.trim() ? `编辑此条 ${assistantName.trim()} 消息` : '编辑此条回复'}
            >
              <Edit2 size={12} aria-hidden="true" />
              编辑
            </button>
          )}
          {isUser && onEditMessage && (
            <button
              type="button"
              className="app-msg-action-btn"
              disabled={isRunActive || rewriteLocked}
              onClick={() => onEditMessage(message.id, message.content, isLatestUser)}
              title="编辑此条消息"
              aria-label="编辑此条消息"
            >
              <Edit2 size={12} aria-hidden="true" />
              编辑
            </button>
          )}
          {isUser && onRegenerateMessage && (
            <button
              type="button"
              className="app-msg-action-btn"
              disabled={isRunActive || rewriteLocked}
              onClick={() => onRegenerateMessage(message.id, isLatestUser)}
              title="重新生成回答"
              aria-label="重新生成回答"
            >
              <RotateCw size={12} aria-hidden="true" />
              重生成
            </button>
          )}
        </div>
      ) : null}
    </article>
  );
}

/** Pure message list with optimistic / runtime overlay rendering */
export function MessageTimeline({
  messages,
  conversationId,
  hasOlder,
  loadingMore,
  onLoadMore,
  optimisticUser,
  runtimeAssistant,
  isRunActive,
  rewriteLocked,
  onEditMessage,
  onRegenerateMessage,
  onBranchMessage,
  onSaveAssistantMessage,
  getSpeakUiState,
  onRetrySpeak,
  onCollectMessage,
  assistantName,
  assistantPresetId,
}: MessageTimelineProps) {
  const [collectTarget, setCollectTarget] = useState<{ message: MessageView; choice: CollectChoice } | null>(null);
  const userAvatarUrl = useUserAvatar();
  const agentAvatarUrl = useAgentAvatar(assistantPresetId ?? null, assistantName);
  const avatarFor = (role: MessageRole) =>
    role === 'user' ? userAvatarUrl : role === 'assistant' ? agentAvatarUrl : undefined;

  const handleCollect = (target: MessageView, choice: CollectChoice) => {
    if (choice.type === 'body' && onCollectMessage) {
      onCollectMessage(target);
    } else {
      setCollectTarget({ message: target, choice });
    }
  };

  // Find latest persisted user turn ID to identify historical vs latest turns (§7.4)
  let latestUserMessageId = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      latestUserMessageId = messages[i].id;
      break;
    }
  }

  const realtimeTrace = runtimeAssistant ? runtimeTraceProjection(runtimeAssistant) : null;
  const runtimeVoiceErrors = runtimeAssistant?.voiceToolErrors ?? [];

  // #130: rows are hidden per `isHiddenTimelineRow` (timer triggers, pure
  // pins); a spoiler `pwd` unlocks once any LATER user message contains it,
  // case-insensitively.
  const unlockFor = (index: number) => (pwd: string) => {
    const needle = pwd.toLowerCase();
    return (
      needle !== '' &&
      messages.slice(index + 1).some((m) => m.role === 'user' && m.content.toLowerCase().includes(needle))
    );
  };

  // A+ closure: once the canonical row carrying this attempt's exact
  // correlation is drawn, the optimistic copy is suppressed (canonical rows
  // keep rendering as before; the runtime overlay/lifecycle is untouched).
  const shownOptimisticUser =
    optimisticUser && !hasExactCanonicalUser(messages, optimisticUser)
      ? optimisticUser
      : null;

  return (
    <div className="app-timeline">
      {hasOlder ? (
        <div className="app-timeline-more">
          <button
            type="button"
            className="app-btn app-btn-ghost"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore ? '加载中…' : '加载更早消息'}
          </button>
        </div>
      ) : null}

      {/* Persisted canonical messages */}
      {messages.map((message, index) =>
        isHiddenTimelineRow(message) ? null : (
          <SpoilerUnlockContext.Provider key={message.id} value={unlockFor(index)}>
            <TimerTimelineContext.Provider
              value={{
                createdAt: message.createdAt,
                resolveLaterOutcome: (title) => findLaterTimerResolution(messages.slice(index + 1), title),
              }}
            >
              <MessageRowItem
                message={message}
                conversationId={conversationId}
                isLatestUser={message.id === latestUserMessageId}
                isRunActive={isRunActive}
                rewriteLocked={rewriteLocked}
                onEditMessage={onEditMessage}
                onRegenerateMessage={onRegenerateMessage}
                onBranchMessage={onBranchMessage}
                onSaveAssistantMessage={onSaveAssistantMessage}
                getSpeakUiState={getSpeakUiState}
                onRetrySpeak={onRetrySpeak}
                onCollect={handleCollect}
                assistantName={assistantName}
                avatarUrl={avatarFor(message.role)}
              />
            </TimerTimelineContext.Provider>
          </SpoilerUnlockContext.Provider>
        ),
      )}

      {/* Optimistic User Message Overlay (§6.4) */}
      {shownOptimisticUser ? (
        <article
          key={shownOptimisticUser.clientKey}
          className="app-msg app-msg--user app-msg--optimistic"
          data-role="user"
        >
          <header className="app-msg-head">
            <MessageAvatar src={userAvatarUrl} name={ROLE_LABELS.user} />
            <span className="app-msg-time">{formatTimeOfDay(shownOptimisticUser.createdAt)}</span>
            <span className="app-muted" style={{ fontSize: '10.5px' }}>
              （发送中…）
            </span>
          </header>
          <div className="app-msg-body">
            {hasVisibleBody(shownOptimisticUser.content, 'user') ? (
              <MessageContent content={shownOptimisticUser.content} inlineTags="user" />
            ) : null}
            {shownOptimisticUser.pendingAttachmentIds.length > 0 ? (
              <span className="app-deferred-chip">
                待发送附件 {shownOptimisticUser.pendingAttachmentIds.length} 个
              </span>
            ) : null}
          </div>
        </article>
      ) : null}

      {/* Runtime Assistant Message Overlay (§6.4) */}
      {runtimeAssistant ? (
        <article
          key={runtimeAssistant.clientKey}
          className="app-msg app-msg--assistant app-msg--streaming"
          data-role="assistant"
        >
          <header className="app-msg-head">
            <MessageAvatar src={agentAvatarUrl} name={assistantName || ROLE_LABELS.assistant} />
            {runtimeAssistant.isStreaming ? (
              <span className="app-muted" style={{ fontSize: '10.5px' }}>
                {runtimeAssistant.statusText || '生成中…'}
              </span>
            ) : null}
          </header>
          <div className="app-msg-body">
            <AssistantRunTrace
              reasoning={runtimeAssistant.thinking}
              projection={realtimeTrace}
              telemetry={runtimeAssistant.telemetry}
              streaming={runtimeAssistant.isStreaming}
            />
            {hasVisibleBody(runtimeAssistant.content, 'assistant', runtimeAssistant.isStreaming) ? (
              <MessageContent
                content={runtimeAssistant.content}
                localFilePending
                inlineTags="assistant"
                streaming={runtimeAssistant.isStreaming}
                voicePending={runtimeAssistant.terminalKind !== 'error'}
                assistantName={assistantName}
              />
            ) : runtimeAssistant.thinking ||
              (realtimeTrace?.availability === 'available' && realtimeTrace.items.length) ||
              runtimeVoiceErrors.length > 0 ? null : (
              <span className="app-spinner-inline" aria-label="等待回答" />
            )}
            {runtimeVoiceErrors.length > 0 ? <VoiceToolErrors errors={runtimeVoiceErrors} /> : null}
            {runtimeAssistant.error ? (
              <div className="app-runtime-error-box" role="alert">
                <span className="app-error-hint">{runtimeAssistant.error.message}</span>
              </div>
            ) : null}
          </div>
        </article>
      ) : null}

      {collectTarget ? (
        <CollectMessageModal
          isOpen={Boolean(collectTarget)}
          targetMessage={collectTarget.message}
          source={collectTarget.choice.type === 'source' ? collectTarget.choice : undefined}
          onClose={() => setCollectTarget(null)}
        />
      ) : null}
    </div>
  );
}
