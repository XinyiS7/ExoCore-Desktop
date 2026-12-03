import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isValidPresetId } from '../agents/queries';
import {
  fetchArchivedRegisters,
  fetchMaintenanceEventDetail,
  fetchMaintenanceEvents,
  isValidMaintenanceRunId,
  restoreArchivedRegister,
  toMaintenanceApiError,
} from './api';
import type {
  ArchivedRegistersResponse,
  MaintenanceEventDetail,
  MaintenanceEventsResponse,
} from './types';

export const maintenanceQueryKeys = {
  all: (presetId: number) => ['agent-maintenance', presetId] as const,
  eventsRoot: (presetId: number) => ['agent-maintenance', presetId, 'events'] as const,
  events: (presetId: number, limit: number, offset: number) =>
    ['agent-maintenance', presetId, 'events', limit, offset] as const,
  eventDetailRoot: (presetId: number) => ['agent-maintenance', presetId, 'event'] as const,
  eventDetail: (presetId: number, runId: string | null) =>
    ['agent-maintenance', presetId, 'event', runId] as const,
  archivedRegisters: (presetId: number) =>
    ['agent-maintenance', presetId, 'archived-registers'] as const,
};

export function useMaintenanceEventsQuery(
  presetId: number,
  limit = 20,
  offset = 0,
  enabled = true,
) {
  const valid = isValidPresetId(String(presetId));
  return useQuery<MaintenanceEventsResponse>({
    queryKey: maintenanceQueryKeys.events(presetId, limit, offset),
    queryFn: () => fetchMaintenanceEvents(presetId, { limit, offset }),
    enabled: enabled && valid,
    placeholderData: keepPreviousData,
  });
}

export function useMaintenanceEventDetailQuery(
  presetId: number,
  runId: string | null,
  enabled = true,
) {
  const valid = isValidPresetId(String(presetId));
  const validRun = isValidMaintenanceRunId(runId);
  return useQuery<MaintenanceEventDetail>({
    queryKey: maintenanceQueryKeys.eventDetail(presetId, runId),
    queryFn: () => fetchMaintenanceEventDetail(runId!),
    enabled: enabled && valid && validRun,
  });
}

export function useArchivedRegistersQuery(presetId: number, enabled = true) {
  const valid = isValidPresetId(String(presetId));
  return useQuery<ArchivedRegistersResponse>({
    queryKey: maintenanceQueryKeys.archivedRegisters(presetId),
    queryFn: () => fetchArchivedRegisters(presetId),
    enabled: enabled && valid,
  });
}

/**
 * Restores an archived Register back to active long lifespan.
 * Invalidates archived registers + maintenance event list/detail queries on success,
 * and re-syncs archived list on 404/409 (already restored or missing).
 */
export function useRestoreArchivedRegisterMutation(presetId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (registerId: number) => restoreArchivedRegister(registerId),
    onSuccess: () => {
      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: maintenanceQueryKeys.archivedRegisters(presetId),
        }),
        queryClient.invalidateQueries({
          queryKey: maintenanceQueryKeys.eventsRoot(presetId),
        }),
        queryClient.invalidateQueries({
          queryKey: maintenanceQueryKeys.eventDetailRoot(presetId),
        }),
      ]);
    },
    onError: (cause) => {
      const err = toMaintenanceApiError(cause);
      if (
        err.status === 404 ||
        err.status === 409 ||
        err.code === 'register_not_found' ||
        err.code === 'not_archived'
      ) {
        void queryClient.invalidateQueries({
          queryKey: maintenanceQueryKeys.archivedRegisters(presetId),
        });
      }
    },
  });
}
