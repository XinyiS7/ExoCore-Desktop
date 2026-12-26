import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../queries';
import type { BackgroundStopNotice } from '../useBackgroundStop';
import { formatBlockRemaining } from './blockTime';
import type { SendGatePhase } from './sendGate';
import './inlineTags.css';

/** Time left of a block; `null` once it is over, after asking for the detail again. */
function useBlockRemaining(conversationId: number, unblockAt: string | null): string | null {
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const remaining = unblockAt === null ? null : formatBlockRemaining(unblockAt, now);

  useEffect(() => {
    if (unblockAt === null) return;
    if (remaining === null) {
      // The block is over: re-read the detail so the composer unlocks.
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) });
      return;
    }
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [unblockAt, remaining, now, queryClient, conversationId]);

  return remaining;
}

export interface SendGateLineProps {
  conversationId: number;
  phase: SendGatePhase;
  /** End of the current block; `null` without one. */
  unblockAt: string | null;
  /** The state was read but broke the contract, as opposed to not being readable. */
  stateMalformed: boolean;
  onRefresh: () => void;
  stopNotice: BackgroundStopNotice | null;
}

/** The one line above the composer that says why sending is closed or limited (#176). */
export function SendGateLine({ conversationId, phase, unblockAt, stateMalformed, onRefresh, stopNotice }: SendGateLineProps) {
  const remaining = useBlockRemaining(conversationId, unblockAt);
  const time = <span className="app-itag-block-time">{remaining}</span>;

  switch (phase) {
    case 'open':
      return null;
    case 'unavailable':
      return (
        <p className="app-itag-block" role="status">
          {stateMalformed ? '会话状态数据异常' : '会话状态读取失败'}，暂时不能发送，正在自动重试{' '}
          <button type="button" className="app-link-btn" onClick={onRefresh}>
            立即刷新
          </button>
        </p>
      );
    case 'running':
      return (
        <>
          <p className="app-itag-block" role="status">
            {stopNotice?.kind === 'waiting'
              ? '这一轮暂时无法中断，正在等待它结束'
              : '后台回复进行中，结束后可继续发送'}
          </p>
          {stopNotice?.kind === 'failed' ? (
            <p className="app-itag-block" role="alert">
              停止请求失败：{stopNotice.message}（可重试）
            </p>
          ) : null}
        </>
      );
    case 'recovery_blocked':
      return (
        <p className="app-itag-block" role="status">
          恢复待处理（禁言生效中）{remaining !== null ? <>· 剩余 {time} </> : null}· 暂时不能发送
        </p>
      );
    case 'flushing':
      return (
        <p className="app-itag-block" role="status">
          正在发出暂存的消息…
        </p>
      );
    case 'recovery_open':
      return (
        <p className="app-itag-block" role="status">
          上一轮回复结果未确认，发送下一条消息即可恢复
        </p>
      );
    case 'blocked':
      return remaining === null ? null : (
        <p className="app-itag-block" role="status">
          禁言中 · 剩余 {time} · 消息会先暂存，到时一起发出
        </p>
      );
  }
}
