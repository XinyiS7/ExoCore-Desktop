/**
 * Stable query-key families and server-state orchestration (Plan §5.2).
 * No runtime lifecycle lives here — that is P1B territory.
 */
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  AppApiError,
  cancelSessionReload,
  createConversation,
  deleteConversationPin,
  deleteTheaterDocument,
  dismissFailedTimer,
  editAssistantMessage,
  fetchMessagePage,
  getConversation,
  getTheaterDocuments,
  listConversations,
  listProjects,
  listVisiblePresets,
  requestSessionReload,
  setPrimeConversation,
  toAppApiError,
  updateConversationSettings,
  uploadTheaterDocuments,
} from './api';
import { isStateActive } from './inlineTags/sendGate';
import { postChatStop } from './runtime/client';
import type {
  ConversationDetail,
  ConversationSettingsInput,
  CreateConversationResult,
  MessagePage,
  MessageView,
  TheaterDocumentsState,
} from './types';

export const queryKeys = {
  conversations: ['conversations'] as const,
  conversation: (id: number) => ['conversation', id] as const,
  messages: (conversationId: number) => ['messages', conversationId] as const,
  presets: ['presets'] as const,
  projects: ['projects'] as const,
  /** #128; PrimeConversationConfirmDialog invalidates the bare family when Prime moves. */
  theaterDocumentsAll: ['theater-documents'] as const,
  theaterDocuments: (conversationId: number) => ['theater-documents', conversationId] as const,
};

export const isG045AgentType = (agentType: string | null | undefined) => agentType === 'g045';

export const isValidConversationId = (value: string | undefined): value is string =>
  value !== undefined && /^[1-9]\d*$/.test(value);

// ── Pure message-page merge (offset invariant, Plan §5.3) ─────────────────

export interface MergedMessages {
  /** Oldest → newest, deduplicated by message id. */
  rows: MessageView[];
  /** Older pages still exist beyond the newest window. */
  hasOlder: boolean;
  totalCount: number;
  pageCount: number;
}

export function mergeMessagePages(pages: MessagePage[]): MergedMessages {
  const rows: MessageView[] = [];
  const seen = new Set<number>();
  // Pages arrive newest-window-first; each page is ascending. Reverse to
  // concatenate oldest → newest, deduplicating overlapping/refetched rows.
  for (let i = pages.length - 1; i >= 0; i -= 1) {
    for (const message of pages[i].messages) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      rows.push(message);
    }
  }
  const tail = pages[pages.length - 1];
  return {
    rows,
    hasOlder: tail?.hasMore ?? false,
    totalCount: tail?.totalCount ?? 0,
    pageCount: pages.length,
  };
}

// ── Hooks ─────────────────────────────────────────────────────────────────

export function useConversationsQuery() {
  return useQuery({
    queryKey: queryKeys.conversations,
    queryFn: listConversations,
  });
}

/** #176: detail re-read pace while the backend is changing the state, or a read failed. */
export const STAGING_REFRESH_MS = 2000;
/** #176: pace otherwise. Nothing announces a server-started turn, so the open page looks for it. */
export const IDLE_STATE_REFRESH_MS = 5000;

function liveRefetchInterval(data: ConversationDetail | undefined, error: unknown): number | false {
  if (error) return toAppApiError(error).status === 404 ? false : STAGING_REFRESH_MS;
  if (!data) return false;
  return isStateActive(data.inlineState) ? STAGING_REFRESH_MS : IDLE_STATE_REFRESH_MS;
}

/** `live`: the open conversation page keeps observing `inline_state` while visible. */
export function useConversationQuery(id: number, { live = false }: { live?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.conversation(id),
    queryFn: () => getConversation(id),
    enabled: isValidConversationId(String(id)),
    retry: false,
    // #122: returning from external CLI/terminal refreshes session_prompt,
    // revision metadata and pending reload state without global polling.
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (live ? liveRefetchInterval(query.state.data, query.state.error) : false),
  });
}

/**
 * Show the fields a mutation learned without a whole detail (#176). Not
 * `setQueryData`: that counts as a successful read and would clear a failed
 * one, reopening the send gate on the old state.
 */
export function patchConversationDetail(
  queryClient: QueryClient,
  conversationId: number,
  patch: (detail: ConversationDetail) => Partial<ConversationDetail>,
): void {
  const query = queryClient.getQueryCache().find<ConversationDetail>({ queryKey: queryKeys.conversation(conversationId) });
  const detail = query?.state.data;
  if (query && detail) query.setState({ data: { ...detail, ...patch(detail) } });
}

export function useVisiblePresetsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.presets,
    queryFn: listVisiblePresets,
    enabled,
  });
}

export function useProjectsQuery() {
  return useQuery({
    queryKey: queryKeys.projects,
    queryFn: listProjects,
  });
}

export function useMessagePagesQuery(conversationId: number) {
  return useInfiniteQuery({
    ...messagePageQueryCore(conversationId),
    select: (data) => mergeMessagePages(data.pages),
    enabled: isValidConversationId(String(conversationId)),
  });
}

/**
 * Single source of truth for the infinite message-page query config.
 * Used both by the observer hook and by canonical rebuilds so the offset
 * paging contract can never drift between consumers (C1B-R1-03).
 */
export function messagePageQueryCore(conversationId: number) {
  return {
    queryKey: queryKeys.messages(conversationId),
    queryFn: ({ pageParam }: { pageParam: number }) => fetchMessagePage(conversationId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (lastPage: MessagePage) =>
      lastPage.hasMore ? lastPage.offset + lastPage.messages.length : undefined,
    retry: false,
  };
}

/**
 * Canonical newest-window rebuild (C1B intervention §7, R4).
 *
 * Reconciliation is FOUR separated ordered effects — never one combined helper:
 * 1. fetch canonical newest window (NETWORK ONLY — no Query/marker/UI mutation);
 * 2. apply the fresh window (the single append/destructive Query owner);
 * 3. conditionally clear the exact runtime marker (storage algebra);
 * 4. identity-checked route UI unlock.
 *
 * `fetchFreshWindow` never touches the cache, so a fetch failure leaves the last
 * displayed Query state untouched. `applyFreshWindow` is the only owner that
 * mutates the message-query family: destructive resets the WHOLE family first so
 * truncated descendants can never reappear from stale newest-relative offset
 * pages; both cases then seed the fresh canonical newest window at offset 0 and
 * let older pages reload from canonical offsets on demand.
 */
export async function fetchFreshWindow(conversationId: number): Promise<MessagePage> {
  return fetchMessagePage(conversationId, 0);
}

export function applyFreshWindow(
  queryClient: ReturnType<typeof useQueryClient>,
  conversationId: number,
  page: MessagePage,
  destructive: boolean,
): void {
  if (destructive) {
    queryClient.removeQueries({ queryKey: queryKeys.messages(conversationId) });
  }
  queryClient.setQueryData(queryKeys.messages(conversationId), {
    pages: [page],
    pageParams: [0],
  });
  // #130 CP2: any canonical reconciliation (turn settle or out-of-band
  // arrival) may have pinned / unpinned; sticky notes live on the detail read.
  void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) });
}

/**
 * Call it when asking for a window that brings the timeline in line on its own
 * (#176). The returned check says whether that window may still be applied: the
 * history was not written, extended or invalidated since, by anyone, and is not
 * being read right now. The Query's own counters are the revision.
 */
export function trackHistory(
  queryClient: ReturnType<typeof useQueryClient>,
  conversationId: number,
): () => boolean {
  const find = () => queryClient.getQueryCache().find({ queryKey: queryKeys.messages(conversationId) });
  const query = find();
  const asked = query?.state;
  return () => {
    const now = query?.state;
    return (
      asked !== undefined &&
      now !== undefined &&
      find() === query &&
      now.fetchStatus === 'idle' &&
      now.dataUpdateCount === asked.dataUpdateCount &&
      now.isInvalidated === asked.isInvalidated
    );
  };
}

/** Resolve a persisted canonical row by exact id + required role (§5.1/§5.5). */
export function findPersistedMessage(
  rows: ReadonlyArray<{ id: number; role: string }> | undefined,
  targetId: number,
  role: 'user' | 'assistant',
): { id: number; role: string } | null {
  if (!rows) return null;
  for (const row of rows) {
    if (row.id === targetId) {
      return row.role === role ? row : null;
    }
  }
  return null;
}

/** Sticky-note × (#130 CP2): the board re-reads detail whether it worked or was already gone. */
export function useDeletePinMutation(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pinId: number) => deleteConversationPin(conversationId, pinId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) }),
  });
}

/** Failed timer × (#176): the row goes once the backend has answered, and no older read brings it back. */
export function useDismissFailedTimerMutation(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (timerId: number) => dismissFailedTimer(conversationId, timerId),
    onSuccess: async (_answer, timerId) => {
      const queryKey = queryKeys.conversation(conversationId);
      await queryClient.cancelQueries({ queryKey });
      patchConversationDetail(queryClient, conversationId, ({ inlineState }) => ({
        inlineState: {
          ...inlineState,
          failedTimers: inlineState.failedTimers.filter((timer) => timer.id !== timerId),
        },
      }));
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function useUpdateConversationSettingsMutation(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ConversationSettingsInput) => updateConversationSettings(conversationId, input),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.conversation(conversationId), updated);
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.conversations }),
        queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) }),
        // Tags decide `injected` (#128): refetch so the status line follows the save.
        queryClient.invalidateQueries({ queryKey: queryKeys.theaterDocuments(conversationId) }),
      ]);
    },
  });
}

/** #122: book a next-turn session reload reservation and refresh conversation detail. */
export function useRequestSessionReloadMutation(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reason?: string | null) => requestSessionReload(conversationId, reason),
    onSuccess: ({ reload }) => {
      patchConversationDetail(queryClient, conversationId, () => ({ sessionReload: reload }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) }),
  });
}

/** #122: cancel the pending session reload reservation and refresh conversation detail. */
export function useCancelSessionReloadMutation(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => cancelSessionReload(conversationId),
    onSuccess: () => {
      patchConversationDetail(queryClient, conversationId, () => ({ sessionReload: null }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) }),
  });
}

/**
 * #176: STOP for a turn this page did not start, so there is no token to name.
 * Covers the POST only: 200 and 404 both end it, then the detail is read again
 * on its own. A failure of that read is not a failed STOP.
 */
export function useStopBackendTurnMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (conversationId: number) => {
      const { status } = await postChatStop(conversationId);
      // Which read of the state the answer came after.
      const stateReadAt = queryClient.getQueryState(queryKeys.conversation(conversationId))?.dataUpdatedAt ?? 0;
      return { status, stateReadAt };
    },
    onSuccess: (_answer, conversationId) => {
      // Not awaited: it would keep the request pending.
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) });
    },
  });
}

export function useTheaterDocumentsQuery(conversationId: number) {
  return useQuery({
    queryKey: queryKeys.theaterDocuments(conversationId),
    queryFn: () => getTheaterDocuments(conversationId),
    retry: false,
  });
}

/** Upload / delete: the returned whole state replaces the cache (no optimistic rows). */
export function useTheaterDocumentMutations(conversationId: number) {
  const queryClient = useQueryClient();
  const store = (state: TheaterDocumentsState) =>
    queryClient.setQueryData(queryKeys.theaterDocuments(conversationId), state);
  return {
    upload: useMutation({
      mutationFn: (files: File[]) => uploadTheaterDocuments(conversationId, files),
      onSuccess: store,
    }),
    remove: useMutation({
      mutationFn: (docId: number) => deleteTheaterDocument(conversationId, docId),
      onSuccess: store,
    }),
  };
}

/** Replace one row in whichever loaded page holds it; other pages keep their identity. */
export function patchMessageAcrossPages(
  queryClient: QueryClient,
  conversationId: number,
  messageId: number,
  update: (row: MessageView) => MessageView,
): void {
  queryClient.setQueryData<InfiniteData<MessagePage, number>>(
    queryKeys.messages(conversationId),
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) =>
          page.messages.some((row) => row.id === messageId)
            ? { ...page, messages: page.messages.map((row) => (row.id === messageId ? update(row) : row)) }
            : page,
        ),
      },
  );
}

/** Loaded history of exactly this conversation: re-read now if it is shown, else when it is next opened. */
export function invalidateMessagePages(queryClient: QueryClient, conversationId: number): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.messages(conversationId), exact: true });
}

export function useEditAssistantMessageMutation(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, content }: { messageId: number; content: string }) =>
      editAssistantMessage(conversationId, messageId, content),
    onSuccess: (edited) => patchMessageAcrossPages(queryClient, conversationId, edited.id, () => edited),
  });
}

export function useCreateConversationMutation(
  onCreated: (result: CreateConversationResult) => void,
  onAmbiguousWrite?: () => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createConversation,
    onSuccess: async (result) => {
      // Recent must reflect the new conversation before navigating.
      await queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
      onCreated(result);
    },
    onError: async (cause) => {
      // Terminal ambiguous write: the POST was accepted (2xx) but the envelope
      // was malformed. Refresh Recent so the user can open the row manually;
      // the callback owner locks resubmission for this dialog instance.
      if (cause instanceof AppApiError && cause.ambiguousWrite) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
        onAmbiguousWrite?.();
      }
    },
  });
}

/**
 * Gate 0 / CP-C mutation: atomically transfer Prime to target conversation.
 * Invalidates the canonical conversations query upon settlement.
 */
export function useSetPrimeConversationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: number) => setPrimeConversation(conversationId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
    },
  });
}

