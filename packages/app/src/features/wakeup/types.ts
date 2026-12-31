/**
 * Wakeup Types and DTOs (Plan §2.2 / §3.1).
 */

export type CadenceMode = 'normal' | 'quiet' | 'deep_quiet';
export type WakeupEventStatus = 'pending' | 'running' | 'succeeded' | 'failed';
export type WakeupNoteStatus = 'pending' | 'written' | 'missing' | 'failed';
export type WakeupLaunchSource = 'auto' | 'agent' | 'notification' | 'user';
export type WakeupTaskStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'retryable_failed'
  | 'dead'
  | 'cancelled';
export type FinalizationReason = 'explicit' | 'max_segments';

export interface WakeupNextAuto {
  taskId: number;
  targetUtc: string;
  effectiveUtc: string;
  effectiveLocal: string;
  message: string;
  resumeCheck: boolean;
  status: WakeupTaskStatus;
}

export interface WakeupPendingNote {
  id: number;
  message: string;
  createdAt: string;
  createdLocal: string;
}

export interface ExplicitWakeup {
  taskId: number;
  targetUtc: string;
  effectiveUtc: string;
  effectiveLocal: string;
  message: string;
  resumeCheck: boolean;
  status: WakeupTaskStatus;
}

export interface WakeupQueueSummary {
  presetId: number;
  autoEnabled: boolean;
  cadenceMode: CadenceMode;
  pausedUntilUtc: string | null;
  pausedUntilLocal: string | null;
  nextAuto: WakeupNextAuto | null;
  pendingNotes: WakeupPendingNote[];
  explicitWakeups: ExplicitWakeup[];
  unshownExplicitCount: number;
}

export interface WakeupEventListItem {
  sessionUuid: string;
  presetId: number;
  presetName: string;
  launchSource: WakeupLaunchSource;
  domain: string;
  status: WakeupEventStatus;
  content: string;
  noteStatus: WakeupNoteStatus;
  startedAt: string | null;
  completedAt: string | null;
}

export interface WakeupEventsResponse {
  events: WakeupEventListItem[];
  totalCount: number;
  hasMore: boolean;
}

export interface WakeupEventDetail extends WakeupEventListItem {
  seedMessage: string;
  toolHistory: unknown[];
  errorSummary: string;
  finalizationReason: FinalizationReason | null;
  attemptNumber: number;
  wakeUpTaskId: number | null;
  sourceConversationId: number | null;
  acknowledgedAt: string | null;
}
