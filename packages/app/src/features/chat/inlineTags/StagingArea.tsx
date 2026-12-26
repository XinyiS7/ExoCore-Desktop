import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../queries';
import { formatBlockRemaining } from './blockTime';
import type { ConversationBlockView } from '../types';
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
