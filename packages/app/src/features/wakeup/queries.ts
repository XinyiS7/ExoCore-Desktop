import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isValidPresetId } from '../agents/queries';
import {
  cancelWakeup,
  createWakeupNote,
  fetchWakeupEventDetail,
  fetchWakeupEvents,
  fetchWakeupQueue,
  scheduleWakeup,
  toWakeupApiError,
  withdrawWakeupNote,
} from './api';
import type {
  WakeupEventDetail,
  WakeupEventsResponse,
  WakeupQueueSummary,
} from './types';

/**
 * Stable query keys for Wakeup features (Plan §3.2).
 */
export const wakeupQueryKeys = {
  queue: (presetId: number) => ['agent-wakeup', presetId, 'queue'] as const,
  events: (presetId: number, limit: number, offset: number) =>
    ['agent-wakeup', presetId, 'events', limit, offset] as const,
  eventDetail: (presetId: number, sessionUuid: string | null) =>
    ['agent-wakeup', presetId, 'event', sessionUuid] as const,
};

/**
 * Reads queue summary for the given preset (next_auto, pending_notes, explicit_wakeups).
 * Guarded: only launches when presetId is valid and enabled is true.
 */
export function useWakeupQueueQuery(presetId: number, enabled = true) {
  const valid = isValidPresetId(String(presetId));
  return useQuery<WakeupQueueSummary>({
    queryKey: wakeupQueryKeys.queue(presetId),
    queryFn: () => fetchWakeupQueue(presetId),
    enabled: enabled && valid,
  });
}

/**
 * Reads paginated WakeupEvent ledger list.
 * Guarded: only launches when presetId is valid and enabled is true.
 */
export function useWakeupEventsQuery(
  presetId: number,
  limit = 20,
  offset = 0,
  enabled = true,
) {
  const valid = isValidPresetId(String(presetId));
  return useQuery<WakeupEventsResponse>({
    queryKey: wakeupQueryKeys.events(presetId, limit, offset),
    queryFn: () => fetchWakeupEvents(presetId, { limit, offset }),
    enabled: enabled && valid,
    placeholderData: keepPreviousData,
  });
}

/**
 * Canonical dashed UUID shape accepted by the wakeup detail route
 * (`GET /api/wakeup/events/<session_uuid>/`). The API only emits this form,
 * so the Ledger refuses any other value as malformed instead of issuing an
 * ambiguous lookup or silently defaulting to another event (CP4 deep link).
 */
const WAKEUP_SESSION_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidWakeupSessionUuid(
  value: string | null | undefined,
): value is string {
  return typeof value === 'string' && WAKEUP_SESSION_UUID_PATTERN.test(value);
}

/**
 * Reads single WakeupEvent detail by sessionUuid.
 * Guarded: only launches when presetId is valid, sessionUuid is non-empty, and enabled is true.
 */
export function useWakeupEventDetailQuery(
  presetId: number,
  sessionUuid: string | null,
  enabled = true,
) {
  const valid = isValidPresetId(String(presetId));
  const hasUuid = Boolean(sessionUuid && sessionUuid.trim() !== '');
  return useQuery<WakeupEventDetail>({
    queryKey: wakeupQueryKeys.eventDetail(presetId, sessionUuid),
    queryFn: () => fetchWakeupEventDetail(sessionUuid!),
    enabled: enabled && valid && hasUuid,
  });
}

/**
 * Mutation to leave a pending note for next wakeup (CP-B).
 * Invalidates current preset queue query on success, or upon ambiguous write.
 */
export function useCreateWakeupNoteMutation(presetId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (message: string) => createWakeupNote(presetId, message),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: wakeupQueryKeys.queue(presetId) });
    },
  });
}

/**
 * Mutation to withdraw a pending note before consumption (CP-B).
 * Invalidates current preset queue query on success or already-consumed/not-found.
 */
export function useWithdrawWakeupNoteMutation(presetId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (noteId: number) => withdrawWakeupNote(noteId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: wakeupQueryKeys.queue(presetId) });
    },
    onError: (cause) => {
      const err = toWakeupApiError(cause);
      if (
        err.status === 404 ||
        err.status === 409 ||
        err.code === 'note_not_found' ||
        err.code === 'already_consumed'
      ) {
        void queryClient.invalidateQueries({ queryKey: wakeupQueryKeys.queue(presetId) });
      }
    },
  });
}

/**
 * Mutation to schedule a user-designated wakeup (CP-B).
 * Invalidates current preset queue query on success.
 */
export function useScheduleWakeupMutation(presetId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ wakeUpAt, message }: { wakeUpAt: string; message: string }) =>
      scheduleWakeup(presetId, wakeUpAt, message),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: wakeupQueryKeys.queue(presetId) });
    },
  });
}

/**
 * Mutation to cancel a user-designated wakeup (CP-B).
 * Invalidates current preset queue query on success or 404/409.
 */
export function useCancelWakeupMutation(presetId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskId: number) => cancelWakeup(taskId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: wakeupQueryKeys.queue(presetId) });
    },
    onError: (cause) => {
      const err = toWakeupApiError(cause);
      if (
        err.status === 404 ||
        err.status === 409 ||
        err.code === 'cannot_cancel' ||
        err.code === 'task_not_found'
      ) {
        void queryClient.invalidateQueries({ queryKey: wakeupQueryKeys.queue(presetId) });
      }
    },
  });
}
