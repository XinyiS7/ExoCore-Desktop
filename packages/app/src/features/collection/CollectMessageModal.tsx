import { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, Info, X } from 'lucide-react';
import { useDialogA11y } from '../chat/dialogA11y';
import type { MessageView } from '../chat/types';
import { collectMessage, collectSource } from './api';
import { DESCRIPTION_LIMIT } from './presentation';
import type { CollectMessageResult, CollectOutcome, CollectSource } from './types';

export interface CollectMessageModalProps {
  isOpen: boolean;
  targetMessage: MessageView | null;
  /** Set to collect one attachment / artifact of the message instead of its text (#74). */
  source?: { key: string; label: string; source: CollectSource };
  onClose: () => void;
  onSuccess?: (result: CollectMessageResult) => void;
}

/**
 * Modal dialog for collecting a message's canonical content into Library / Collection.
 *
 * Rules (Issue #32 Step 1B):
 * - Sends canonical MessageView.content verbatim, NEVER trimmed or rewritten.
 * - Optional title, description (omitted when empty to preserve assistant_artifact prefill,
 *   capped at DESCRIPTION_LIMIT), and collection_context (收藏理由).
 * - Duplicate submission is prevented while the request is in flight.
 * - Success feedback differentiates created vs already_collected.
 * - Does not promise reading collect counts or comments; no filled-state.
 * - With `source` (#74) the same flow collects that attachment / artifact.
 */
export function CollectMessageModal({
  isOpen,
  targetMessage,
  source,
  onClose,
  onSuccess,
}: CollectMessageModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CollectOutcome | null>(null);

  const submittingRef = useRef(false);
  const dialogRef = useDialogA11y(isOpen && Boolean(targetMessage), onClose, {
    closeDisabledWhileLocked: true,
    locked: submitting,
  });

  // Reset only when a different message is targeted; the parent may pass a
  // fresh object for the same message on every render.
  const targetId = targetMessage?.id;
  const sourceKey = source?.key;
  useEffect(() => {
    if (isOpen && targetId !== undefined) {
      setTitle('');
      setDescription('');
      setNote('');
      setError(null);
      setOutcome(null);
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [isOpen, targetId, sourceKey]);

  if (!isOpen || !targetMessage) {
    return null;
  }

  const descriptionLength = description.trim().length;
  const descriptionTooLong = descriptionLength > DESCRIPTION_LIMIT;
  const isAssistantArtifact = source?.source.type === 'assistant_artifact';
  const inputsDisabled = submitting || outcome !== null;

  const handleSubmit = async () => {
    if (submittingRef.current || submitting || outcome !== null || descriptionTooLong) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);

    try {
      const result = source
        ? await collectSource({
            source: source.source,
            title,
            description,
            context: note,
          })
        : await collectMessage({
            messageId: targetMessage.id,
            content: targetMessage.content,
            title,
            description,
            context: note,
          });
      setOutcome(result.collectOutcome);
      onSuccess?.(result);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '收藏失败');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="app-overlay" role="presentation">
      <div
        ref={dialogRef}
        className="app-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="collect-modal-title"
      >
        <div className="app-dialog-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Bookmark size={18} aria-hidden="true" />
            <h2 id="collect-modal-title" className="app-h2">
              {source ? '收藏附件' : '收藏消息正文'}
            </h2>
          </div>
          <button
            type="button"
            className="app-msg-action-btn"
            onClick={onClose}
            disabled={submitting}
            aria-label="关闭"
            title="关闭"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="app-dialog-body">
          {source ? (
            <div className="app-field">
              <span className="app-field-label">附件</span>
              <p style={{ margin: '4px 0', fontSize: '13px', wordBreak: 'break-word' }}>{source.label}</p>
            </div>
          ) : (
            <div className="app-field">
              <span className="app-field-label">消息原文引述</span>
              <blockquote
                className="app-blockquote"
                style={{
                  margin: '4px 0',
                  fontSize: '13px',
                  maxHeight: '88px',
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {targetMessage.content}
              </blockquote>
            </div>
          )}

          <div className="app-field">
            <label htmlFor="collect-title-input" className="app-field-label">
              标题（可选）
            </label>
            <input
              id="collect-title-input"
              type="text"
              className="app-input"
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="给这件藏品起个标题（可选）…"
              disabled={inputsDisabled}
            />
          </div>

          <div className="app-field">
            <label htmlFor="collect-description-input" className="app-field-label">
              描述（可选）
            </label>
            <textarea
              id="collect-description-input"
              className="app-input"
              rows={3}
              value={description}
              aria-describedby="collect-description-count"
              aria-invalid={descriptionTooLong}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                isAssistantArtifact
                  ? '客观描述这件藏品（留空则保留自动提取的描述）…'
                  : '客观描述这件藏品的内容（可选）…'
              }
              disabled={inputsDisabled}
            />
            <span
              id="collect-description-count"
              className={`app-field-count${descriptionTooLong ? ' is-over' : ''}`}
            >
              {descriptionLength} / {DESCRIPTION_LIMIT}
              {descriptionTooLong ? '，超出上限' : ''}
            </span>
          </div>

          <div className="app-field">
            <label htmlFor="collect-note-input" className="app-field-label">
              收藏理由（可选）
            </label>
            <textarea
              id="collect-note-input"
              className="app-input"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="记下为什么想收藏它（可选）…"
              disabled={inputsDisabled}
            />
          </div>

          {error ? (
            <div className="app-banner app-banner--error" role="alert" style={{ marginTop: '4px', marginBottom: 0 }}>
              <span>{error}</span>
            </div>
          ) : null}

          {outcome === 'created' ? (
            <div className="app-banner" role="status" style={{ marginTop: '4px', marginBottom: 0 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Check size={16} aria-hidden="true" />
                已加入收藏
              </span>
            </div>
          ) : outcome === 'already_collected' ? (
            <div className="app-banner" role="status" style={{ marginTop: '4px', marginBottom: 0 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Info size={16} aria-hidden="true" />
                {source ? '该附件已在收藏中，已记录再次收藏' : '该消息已在收藏中，已记录再次收藏'}
              </span>
            </div>
          ) : null}
        </div>

        <div className="app-dialog-actions">
          {outcome === null ? (
            <>
              <button
                type="button"
                className="app-btn app-btn-ghost"
                onClick={onClose}
                disabled={submitting}
              >
                取消
              </button>
              <button
                type="button"
                className="app-btn app-btn-primary"
                onClick={() => void handleSubmit()}
                disabled={submitting || descriptionTooLong}
              >
                {submitting ? '收藏中…' : '确认收藏'}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="app-btn app-btn-primary"
              onClick={onClose}
            >
              完成
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
