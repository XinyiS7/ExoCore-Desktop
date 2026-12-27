import { X } from 'lucide-react';
import type { FailedTimerView } from '../types';
import { useDismissFailedTimerMutation } from '../queries';
import { formatDateTime } from '../time';
import './inlineTags.css';

export interface FailedTimerNoticesProps {
  conversationId: number;
  /** `inline_state.failed_timers`, in server order. */
  timers: readonly FailedTimerView[];
}

/** Timers that failed (#176): each stays until it is dismissed, whatever the send gate says. */
export function FailedTimerNotices({ conversationId, timers }: FailedTimerNoticesProps) {
  if (timers.length === 0) return null;
  return (
    <ul className="app-itag-failed-timers" aria-label="失败的定时">
      {timers.map((timer) => (
        <FailedTimerRow key={timer.id} conversationId={conversationId} timer={timer} />
      ))}
    </ul>
  );
}

/** One request per row, so rows neither lock each other nor share an error. */
function FailedTimerRow({ conversationId, timer }: { conversationId: number; timer: FailedTimerView }) {
  const dismiss = useDismissFailedTimerMutation(conversationId);
  return (
    <li className="app-itag-block app-itag-failed-timer" data-itag="failed-timer">
      <span className="app-itag-failed-timer-text">
        定时「{timer.title}」执行失败 · {formatDateTime(timer.failedAt)} · <code>{timer.failureCode}</code>
        {dismiss.isError ? <span role="alert"> · 关闭失败，请重试</span> : null}
      </span>
      <button
        type="button"
        className="app-itag-failed-timer-close"
        aria-label={`关闭失败定时：${timer.title}`}
        title="关闭"
        disabled={dismiss.isPending}
        onClick={() => dismiss.mutate(timer.id)}
      >
        <X size={12} aria-hidden="true" />
      </button>
    </li>
  );
}
