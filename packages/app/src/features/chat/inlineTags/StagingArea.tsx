import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../queries';
import { formatTimeOfDay } from '../time';
import { formatBlockRemaining } from './blockTime';
import type { ConversationBlockView, StagedMessageView } from '../types';
import './inlineTags.css';

/** The one line above the composer while a block holds (`inline_state.block`). */
export function BlockCountdown({ conversationId, unblockAt }: {
  conversationId: number;
  unblockAt: ConversationBlockView['unblockAt'];
}) {
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const remaining = formatBlockRemaining(unblockAt, now);

  useEffect(() => {
    if (remaining === null) {
      // The block is over: re-read the detail so the composer unlocks.
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) });
      return;
    }
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining, now, queryClient, conversationId]);

  if (remaining === null) return null;
  return (
    <p className="app-itag-block" role="status">
      禁言中 · 剩余 <span className="app-itag-block-time">{remaining}</span> · 消息会先暂存，到时一起发出
    </p>
  );
}

/**
 * Sends held back by a block or a backend turn (`inline_state.staged`), drawn at
 * the end of the message stream like the user messages they become: the model
 * has not seen them yet, and once the backend writes them into the history the
 * canonical rows replace these bubbles.
 */
export function StagedMessages({ staged }: { staged: readonly StagedMessageView[] }) {
  if (staged.length === 0) return null;
  return (
    <section className="app-timeline" aria-label="暂存消息">
      {staged.map((row) => (
        <article key={row.id} className="app-msg app-msg--user" data-itag="staged">
          <p className="app-msg-staged-meta">暂存 · {formatTimeOfDay(row.clickedAt)}</p>
          <div className="app-msg-body app-itag-staged-body">{row.content}</div>
        </article>
      ))}
    </section>
  );
}
