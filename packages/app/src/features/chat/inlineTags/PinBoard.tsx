import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, StickyNote, X } from 'lucide-react';
import type { ConversationPinView } from '../types';
import { useDeletePinMutation } from '../queries';
import { toAppApiError } from '../api';
import type { CommittingPin, DraftPin } from './pinColors';
import { ThemeSlotIcon } from '../../../themes/ThemeSlotIcon';
import { useThemePack } from '../../../themes/useThemePack';
import './inlineTags.css';

/**
 * Conversation sticky notes (#130 CP2, D-F + Plan 2026-11-14 + REQ 2026-12-13):
 * - Draft/committing user pins stay expanded by default so pending notes are unmistakable.
 * - Persisted `inline_state.pins` default to a folded state and expand on click.
 */

const TILTS = [-2.2, 1.6, -0.8, 2.4, -1.5, 0.9];

function hashTiltIndex(id: string): number {
  let acc = 0;
  for (let i = 0; i < id.length; i += 1) {
    acc = (acc * 31 + id.charCodeAt(i)) >>> 0;
  }
  return acc % TILTS.length;
}

export interface PinBoardProps {
  conversationId: number;
  pins: readonly ConversationPinView[];
  assistantName: string;
  draftPins?: readonly DraftPin[];
  committingPins?: readonly CommittingPin[];
  onEditDraftPin?: (draftId: string) => void;
  onRemoveDraftPin?: (draftId: string) => void;
}

export function PinBoard({
  conversationId,
  pins,
  assistantName,
  draftPins = [],
  committingPins = [],
  onEditDraftPin,
  onRemoveDraftPin,
}: PinBoardProps) {
  const activePack = useThemePack();
  const remove = useDeletePinMutation(conversationId);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>(() => new Set());

  // Reset expanded pins on conversation switch so persisted pins start folded.
  useEffect(() => {
    setExpandedIds(new Set());
  }, [conversationId]);

  const totalCount = draftPins.length + committingPins.length + pins.length;
  if (totalCount === 0) return null;
  const failedId = remove.isError && toAppApiError(remove.error).status !== 404 ? remove.variables : null;
  const foldStyle = activePack.decor?.foldedPinStyle ?? 'default';

  const togglePin = (pinId: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(pinId)) next.delete(pinId);
      else next.add(pinId);
      return next;
    });
  };

  return (
    <aside className="app-itag-pinboard" aria-label="会话便签">
      {draftPins.map((draft, i) => (
        <div
          key={`draft-${draft.id}`}
          className="app-itag-note app-itag-note--draft"
          data-itag="pin-draft"
          data-pin-color={draft.color}
          style={{
            ['--itag-note-tilt' as string]: `${TILTS[hashTiltIndex(draft.id)]}deg`,
            zIndex: totalCount - i,
          }}
        >
          <span className="app-itag-note-badge">待发送</span>
          <button
            type="button"
            className="app-itag-note-edit-btn"
            aria-label={`编辑待发便签：${draft.body}`}
            title="点击重新编辑便签"
            onClick={() => onEditDraftPin?.(draft.id)}
          >
            <p className="app-itag-note-body" title={draft.body}>
              {draft.body}
            </p>
          </button>
          <div className="app-itag-note-foot">
            <span>我 · 点击重编</span>
          </div>
          <button
            type="button"
            className="app-itag-note-close"
            aria-label={`移除待发便签：${draft.body}`}
            title="移除待发便签"
            onClick={() => onRemoveDraftPin?.(draft.id)}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      ))}

      {committingPins.map((pin, i) => (
        <div
          key={`committing-${pin.id}`}
          className="app-itag-note app-itag-note--committing"
          data-itag="pin-committing"
          data-pin-color={pin.color}
          aria-busy="true"
          style={{
            ['--itag-note-tilt' as string]: `${TILTS[hashTiltIndex(pin.id)]}deg`,
            zIndex: totalCount - draftPins.length - i,
          }}
        >
          <span className="app-itag-note-badge">发送中…</span>
          <p className="app-itag-note-body" title={pin.body}>
            {pin.body}
          </p>
          <div className="app-itag-note-foot">
            <span>我</span>
          </div>
        </div>
      ))}

      {pins.map((pin, i) => {
        const closing = remove.isPending && remove.variables === pin.id;
        const expanded = expandedIds.has(pin.id) || failedId === pin.id;
        const authorLabel = pin.author === 'human' ? '我' : assistantName;

        if (!expanded) {
          return (
            <div
              key={pin.id}
              className={`app-itag-note app-itag-note--folded app-itag-note--fold-${foldStyle}${closing ? ' app-itag-note--closing' : ''}`}
              data-itag="pin"
              data-pin-color={pin.color}
              data-pin-folded="true"
              style={{ zIndex: pins.length - i }}
            >
              <button
                type="button"
                className="app-itag-note-fold-trigger"
                aria-expanded={false}
                aria-label={`展开便签：${pin.content}`}
                title={`${authorLabel}：${pin.content}`}
                onClick={() => togglePin(pin.id)}
              >
                <span className="app-itag-note-fold-icon" aria-hidden="true">
                  <ThemeSlotIcon
                    slot="pinFolded"
                    size={13}
                    fallback={<StickyNote size={12} aria-hidden="true" />}
                  />
                </span>
                <span className="app-itag-note-fold-preview">{pin.content}</span>
                <ChevronDown size={12} className="app-itag-note-fold-chevron" aria-hidden="true" />
              </button>
            </div>
          );
        }

        return (
          <div
            key={pin.id}
            className={`app-itag-note app-itag-note--expanded${closing ? ' app-itag-note--closing' : ''}`}
            data-itag="pin"
            data-pin-color={pin.color}
            data-pin-folded="false"
            style={{
              ['--itag-note-tilt' as string]: `${TILTS[pin.id % TILTS.length]}deg`,
              zIndex: pins.length - i,
            }}
          >
            <p className="app-itag-note-body" title={pin.content}>
              {pin.content}
            </p>
            <div className="app-itag-note-foot">
              <span>{authorLabel}</span>
              <button
                type="button"
                className="app-itag-note-collapse"
                aria-expanded={true}
                aria-label={`收起便签：${pin.content}`}
                title="收起便签"
                onClick={() => togglePin(pin.id)}
              >
                <ChevronUp size={12} aria-hidden="true" />
              </button>
              {failedId === pin.id ? <span role="alert">取消失败，请重试</span> : null}
            </div>
            <button
              type="button"
              className="app-itag-note-close"
              aria-label={`取消便签：${pin.content}`}
              title="取消便签"
              disabled={closing}
              onClick={() => remove.mutate(pin.id)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </aside>
  );
}
