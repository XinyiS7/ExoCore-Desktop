import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Trash2, X } from 'lucide-react';
import { sessionReloadErrorMessage, theaterDocumentErrorMessage, toAppApiError } from './api';
import { useDialogA11y } from './dialogA11y';
import {
  useCancelSessionReloadMutation,
  useConversationQuery,
  useRequestSessionReloadMutation,
  useTheaterDocumentMutations,
  useTheaterDocumentsQuery,
  useUpdateConversationSettingsMutation,
} from './queries';
import { formatDateTime } from './time';
import { computePromptDiffLines } from '../../lib/lineDiff';
import { markSessionPromptRevisionSeen } from './sessionPromptSeen';
import type { ConversationSummary, SessionPromptRevisionView } from './types';
import { LoadingState } from '../../shared/AsyncState';
import { TagInput } from '../tags/TagInput';
import { specialTagConflict, tagErrorMessage } from '../tags/rules';

/**
 * #96 minimal edit entry for an existing conversation: tags + session prompt.
 * Opened from the shared row menu; reads the canonical detail row and replaces
 * both fields as a whole on save (PATCH is idempotent, so a failed save stays
 * open with the entered values).
 *
 * #128 adds the always-visible theater-document section: upload / delete are
 * their own requests (not part of 保存) and the list only ever shows the state
 * the server returned.
 */
export function ConversationSettingsDialog({
  conversationId,
  onClose,
}: {
  conversationId: number;
  onClose: () => void;
}) {
  const dialogRef = useDialogA11y(true, onClose);
  const detail = useConversationQuery(conversationId);

  return (
    <div className="app-overlay" role="presentation">
      <div
        className="app-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="conv-settings-title"
        ref={dialogRef}
      >
        <div className="app-dialog-head">
          <h2 id="conv-settings-title" className="app-h2">
            会话设定
          </h2>
          <button type="button" className="app-icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {detail.data ? (
          <ConversationSettingsForm conversation={detail.data} onClose={onClose} />
        ) : detail.isError ? (
          <div className="app-dialog-body">
            <div className="app-banner" role="alert">
              加载失败
              <button type="button" className="app-link-btn" onClick={() => void detail.refetch()}>
                重试
              </button>
            </div>
          </div>
        ) : (
          <div className="app-dialog-body">
            <LoadingState label="加载中…" />
          </div>
        )}
      </div>
    </div>
  );
}

function sameTagList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, idx) => v === b[idx]);
}

export function ConversationSettingsForm({
  conversation,
  onClose,
  promptRows = 4,
  highlightRevisionId = null,
  showReloadControls = false,
  onRevisionSeen,
}: {
  conversation: ConversationSummary;
  onClose: () => void;
  promptRows?: number;
  /** When matching the current revision id, highlights the revision bar as newly updated. */
  highlightRevisionId?: number | null;
  /** Shows the #122 session reload / cancel section inside the in-conversation popover. */
  showReloadControls?: boolean;
  onRevisionSeen?: (revisionId: number) => void;
}) {
  const [syncedPrompt, setSyncedPrompt] = useState(conversation.sessionPrompt);
  const [syncedTags, setSyncedTags] = useState<string[]>(conversation.tags);
  const [tags, setTags] = useState<string[]>(conversation.tags);
  const [sessionPrompt, setSessionPrompt] = useState(conversation.sessionPrompt);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const mutation = useUpdateConversationSettingsMutation(conversation.id);
  const pending = mutation.isPending;

  const isDirty = sessionPrompt !== syncedPrompt || !sameTagList(tags, syncedTags);
  const hasRemoteUpdate =
    conversation.sessionPrompt !== syncedPrompt || !sameTagList(conversation.tags, syncedTags);

  // Sync fresh server values into the form when the user has not edited locally,
  // while protecting dirty drafts from being silently overwritten by a refetch.
  useEffect(() => {
    if (!hasRemoteUpdate || isDirty) return;
    setSessionPrompt(conversation.sessionPrompt);
    setTags(conversation.tags);
    setSyncedPrompt(conversation.sessionPrompt);
    setSyncedTags(conversation.tags);
  }, [hasRemoteUpdate, isDirty, conversation.sessionPrompt, conversation.tags]);

  const applyLatestFromServer = () => {
    setSessionPrompt(conversation.sessionPrompt);
    setTags(conversation.tags);
    setSyncedPrompt(conversation.sessionPrompt);
    setSyncedTags(conversation.tags);
  };

  const revision = conversation.sessionPromptRevision ?? null;
  const isNewRevision = Boolean(revision && highlightRevisionId !== null && revision.id === highlightRevisionId);
  const diffLines = useMemo(
    () => (showDiff && revision ? computePromptDiffLines(revision.before, conversation.sessionPrompt) : []),
    [showDiff, revision, conversation.sessionPrompt],
  );

  const onSubmit = async () => {
    const conflict = specialTagConflict(tags);
    if (conflict) {
      setBannerError(conflict);
      return;
    }
    setBannerError(null);
    try {
      const updated = await mutation.mutateAsync({ tags: [...tags], sessionPrompt });
      if (updated.sessionPromptRevision) {
        markSessionPromptRevisionSeen(conversation.id, updated.sessionPromptRevision.id);
        onRevisionSeen?.(updated.sessionPromptRevision.id);
      }
      onClose();
    } catch (cause) {
      const error = toAppApiError(cause);
      setBannerError(tagErrorMessage(error.body) ?? (error.message || '保存失败，请稍后重试。'));
    }
  };

  return (
    <form
      className="app-dialog-body"
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit();
      }}
    >
      {bannerError ? (
        <div className="app-banner app-banner--error" role="alert">
          {bannerError}
        </div>
      ) : null}

      {hasRemoteUpdate && isDirty ? (
        <div className="app-session-conflict" role="status">
          <span>
            会话设定在外部有更新
            {revision ? `（${revision.modifiedBy}）` : ''}，已保留你的未保存草稿。
          </span>
          <button type="button" className="app-link-btn" onClick={applyLatestFromServer}>
            载入最新
          </button>
        </div>
      ) : null}

      <label className="app-field" htmlFor="conv-settings-prompt">
        <span className="app-field-label">会话设定</span>
        <textarea
          id="conv-settings-prompt"
          className="app-input app-session-prompt-input"
          rows={promptRows}
          placeholder="写下本场会话的临时规则、背景或氛围设定…"
          value={sessionPrompt}
          disabled={pending}
          onChange={(event) => setSessionPrompt(event.target.value)}
        />
      </label>

      <TagInput
        id="conv-settings-tags"
        label="Tag"
        value={tags}
        onChange={setTags}
        disabled={pending}
        layout="stacked"
        showStandardTags
      />

      <hr className="app-session-divider" />

      <div className="app-session-docs-section">
        <section className="app-session-std-docs" aria-labelledby="conv-std-docs-title">
          <span id="conv-std-docs-title" className="app-field-label">
            标准文档
          </span>
          <p className="app-muted">预留位 · 后续将在此展示挂载的 Evolution / ExoCore 等标准说明文档。</p>
        </section>

        <TheaterDocumentsSection conversationId={conversation.id} isPrime={conversation.isPrime} />

        {showReloadControls ? (
          <SessionReloadSection
            conversationId={conversation.id}
            sessionReload={conversation.sessionReload ?? null}
          />
        ) : null}
      </div>

      {revision ? (
        <>
          <hr className="app-session-divider" />
          <PromptRevisionSummary
            revision={revision}
            currentPrompt={conversation.sessionPrompt}
            isNew={isNewRevision}
            showDiff={showDiff}
            diffLines={diffLines}
            onToggleDiff={() => setShowDiff((prev) => !prev)}
          />
        </>
      ) : null}

      <div className="app-dialog-actions">
        <button type="button" className="app-btn app-btn-ghost" onClick={onClose}>
          取消
        </button>
        <button type="submit" className="app-btn app-btn--primary" disabled={pending}>
          {pending ? '保存中…' : '保存'}
        </button>
      </div>
    </form>
  );
}

function PromptRevisionSummary({
  revision,
  currentPrompt,
  isNew,
  showDiff,
  diffLines,
  onToggleDiff,
}: {
  revision: SessionPromptRevisionView;
  currentPrompt: string;
  isNew: boolean;
  showDiff: boolean;
  diffLines: readonly { kind: 'same' | 'added' | 'removed'; text: string }[];
  onToggleDiff: () => void;
}) {
  const beforeLen = revision.before.length;
  const afterLen = currentPrompt.length;
  const delta = afterLen - beforeLen;
  const deltaLabel = delta > 0 ? `+${delta}` : `${delta}`;
  const timeText = formatDateTime(revision.modifiedAt);

  return (
    <div className={`app-session-rev${isNew ? ' app-session-rev--new' : ''}`}>
      <div className="app-session-rev-row">
        <div className="app-session-rev-meta">
          {isNew ? <span className="app-session-rev-badge">新变更</span> : null}
          <span className="app-session-rev-actor">{revision.modifiedBy}</span>
          <span>修改</span>
          {timeText ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{timeText}</span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>
            {beforeLen} → {afterLen} 字（{deltaLabel}）
          </span>
        </div>
        <button type="button" className="app-link-btn app-session-rev-toggle" onClick={onToggleDiff}>
          {showDiff ? '收起对比' : '查看变更'}
        </button>
      </div>
      {showDiff ? (
        <div className="app-session-diff" aria-label="会话设定变更对比">
          {diffLines.length === 0 ? (
            <p className="app-muted">内容为空。</p>
          ) : (
            diffLines.map((line, idx) => (
              <div key={idx} className={`app-session-diff-line app-session-diff-line--${line.kind}`}>
                <span className="app-session-diff-mark" aria-hidden="true">
                  {line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}
                </span>
                <span className="app-session-diff-text">{line.text || ' '}</span>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

function SessionReloadSection({
  conversationId,
  sessionReload,
}: {
  conversationId: number;
  sessionReload: ConversationSummary['sessionReload'];
}) {
  const requestMutation = useRequestSessionReloadMutation(conversationId);
  const cancelMutation = useCancelSessionReloadMutation(conversationId);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const busy = requestMutation.isPending || cancelMutation.isPending;

  const handleBook = async () => {
    setError(null);
    try {
      await requestMutation.mutateAsync(reason.trim() || null);
      setReason('');
    } catch (cause) {
      const err = toAppApiError(cause);
      setError(sessionReloadErrorMessage(err.body) ?? (err.message || '预约重载失败，请稍后重试。'));
    }
  };

  const handleCancel = async () => {
    setError(null);
    try {
      await cancelMutation.mutateAsync();
    } catch (cause) {
      const err = toAppApiError(cause);
      setError(sessionReloadErrorMessage(err.body) ?? (err.message || '撤回重载失败，请稍后重试。'));
    }
  };

  const hasPending = Boolean(sessionReload && sessionReload.status === 'pending');

  return (
    <section className="app-field app-session-reload" aria-labelledby="conv-session-reload-title">
      <span id="conv-session-reload-title" className="app-field-label">
        会话重载
      </span>
      {error ? (
        <div className="app-banner app-banner--error" role="alert">
          {error}
        </div>
      ) : null}
      {hasPending && sessionReload ? (
        <div className="app-session-reload-card" role="status">
          <div className="app-session-reload-info">
            <div className="app-session-reload-head">
              <span className="app-session-reload-pill">待下轮生效</span>
              <span>
                #{sessionReload.id} · v{sessionReload.version}
              </span>
              <span aria-hidden="true">·</span>
              <span>{sessionReload.requestedBy}</span>
              {formatDateTime(sessionReload.requestedAt) ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatDateTime(sessionReload.requestedAt)}</span>
                </>
              ) : null}
            </div>
            {sessionReload.reason ? (
              <p className="app-session-reload-reason">原因：{sessionReload.reason}</p>
            ) : null}
            {sessionReload.lastFailureCode ? (
              <p className="app-session-reload-warn">
                上次尝试失败（{sessionReload.lastFailureCode}），将在下轮重试。
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="app-btn app-btn-ghost app-btn-sm"
            disabled={busy}
            onClick={() => void handleCancel()}
          >
            {cancelMutation.isPending ? '撤回中…' : '撤回预约'}
          </button>
        </div>
      ) : (
        <div className="app-session-reload-book">
          <input
            type="text"
            className="app-input app-session-reload-input"
            placeholder="可选：重载原因（下轮对话重建会话上下文）"
            value={reason}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
            aria-label="会话重载原因"
          />
          <button
            type="button"
            className="app-btn app-btn-ghost app-btn-sm"
            disabled={busy}
            onClick={() => void handleBook()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            {requestMutation.isPending ? '预约中…' : '预约重载'}
          </button>
        </div>
      )}
    </section>
  );
}

const THEATER_ACCEPT = '.md,.txt,text/markdown,text/plain';
/** Fixed grouping so counts read like the backend's `15,000` in any locale. */
const formatCount = (value: number) => value.toLocaleString('en-US');

function TheaterDocumentsSection({
  conversationId,
  isPrime,
}: {
  conversationId: number;
  isPrime: boolean;
}) {
  const query = useTheaterDocumentsQuery(conversationId);
  const { upload, remove } = useTheaterDocumentMutations(conversationId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = upload.isPending || remove.isPending;

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      const err = toAppApiError(cause);
      setError(theaterDocumentErrorMessage(err.body) ?? (err.message || '操作失败，请稍后重试。'));
    }
  };

  const onPick = (list: FileList | null) => {
    const files = list ? Array.from(list) : [];
    if (inputRef.current) inputRef.current.value = '';
    if (files.length) void run(() => upload.mutateAsync(files));
  };

  const state = query.data;
  return (
    <section className="app-field" aria-labelledby="conv-theater-docs-title">
      <span id="conv-theater-docs-title" className="app-field-label">
        剧本文档
        {isPrime ? <span className="app-session-theater-note">（主会话不会读取）</span> : null}
      </span>
      {state ? (
        <>
          <p className="app-muted">
            {state.injected ? '剧场生效中' : '不被读取（仅非主会话且带 #theater 时注入）'}
            {` · 正文 ${formatCount(state.totalChars)} / ${formatCount(state.limit)} 字符`}
          </p>
          {error ? (
            <div className="app-banner app-banner--error" role="alert">
              {error}
            </div>
          ) : null}
          {state.documents.length ? (
            <ul className="app-theater-docs" aria-label="剧本文档列表">
              {state.documents.map((doc) => (
                <li key={doc.id} className="app-theater-doc">
                  <span className="app-theater-doc-name">{doc.filename}</span>
                  <span className="app-muted">{formatCount(doc.charCount)} 字符</span>
                  <button
                    type="button"
                    className="app-icon-btn"
                    aria-label={`删除 ${doc.filename}`}
                    disabled={busy}
                    onClick={() => void run(() => remove.mutateAsync(doc.id))}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="app-muted">尚未上传剧本文档。</p>
          )}
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={THEATER_ACCEPT}
            hidden
            aria-label="选择剧本文档"
            onChange={(event) => onPick(event.target.files)}
          />
          <div>
            <button
              type="button"
              className="app-btn app-btn-ghost"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {upload.isPending ? '上传中…' : '上传 .md / .txt'}
            </button>
          </div>
        </>
      ) : query.isError ? (
        <div className="app-banner" role="alert">
          剧本文档加载失败
          <button type="button" className="app-link-btn" onClick={() => void query.refetch()}>
            重试
          </button>
        </div>
      ) : (
        <LoadingState label="加载中…" />
      )}
    </section>
  );
}
