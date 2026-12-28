import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowLeft, FolderOpen, Map as MapIcon, RefreshCw, Settings } from 'lucide-react';
import { toAppApiError } from './api';
import {
  findPersistedMessage,
  isValidConversationId,
  useConversationQuery,
  useEditAssistantMessageMutation,
  useMessagePagesQuery,
  useVisiblePresetsQuery,
  isG045AgentType,
  queryKeys,
} from './queries';
import { MessageTimeline } from './MessageTimeline';
import { PinBoard } from './inlineTags/PinBoard';
import { FloatingTimerBoard } from './inlineTags/FloatingTimerBoard';
import { FailedTimerNotices } from './inlineTags/FailedTimerNotices';
import { SendGateLine } from './inlineTags/SendGateLine';
import { resolveSendGate } from './inlineTags/sendGate';
import { DiceRollOverlay } from './inlineTags/DiceRollOverlay';
import { RollReplayContext } from './inlineTags/rollReplay';
import { useComposerToys } from './inlineTags/useComposerToys';
import { useInlineSpeakController } from './inlineTags/useInlineSpeakController';
import type { ReconcileOutcome } from './runtime/types';
import { readBackTarget } from './backTarget';
import { MessageMinimap } from './minimap/MessageMinimap';
import { useMessageJump } from './useMessageJump';
import { useBackgroundStop } from './useBackgroundStop';
import { useTimelineSync } from './useTimelineSync';
import type { MessageView } from './types';
import { useQueryClient } from '@tanstack/react-query';
import { useDocumentTitle } from '../../shared/useDocumentTitle';
import { EmptyState, ErrorState, LoadingState } from '../../shared/AsyncState';
import { useNotifications } from '../notifications/notificationContext';
import { useChatRuntime } from './runtime/useChatRuntime';
import { ChatComposer } from './ChatComposer';
import { RuntimeStatusBanner } from './RuntimeStatusBanner';
import { TruncateConfirmModal } from './TruncateConfirmModal';
import { BranchConfirmModal } from './BranchConfirmModal';
import { useComposeAttachments } from './attachments/useComposeAttachments';
import { useComposeCollectionCards } from './attachments/useComposeCollectionCards';
import { collectionItemRejectionOf } from './attachments/collectionRejection';
import { useUserAttachmentManager } from './attachments/useUserAttachmentManager';
import { useAudioRecorder } from './audio/useAudioRecorder';
import { useAudioTargetGate, useModelCatalogQuery } from './audio/audioTarget';
import { useRecordingSubmitLock } from './audio/useRecordingSubmitLock';
import { useConversationControls } from './controls/useConversationControls';
import { ProjectFilesDrawer } from './project/ProjectFilesDrawer';
import { TacticalHud } from './hud/TacticalHud';
import { useCacheControl } from './control/useCacheControl';
import { useAura } from './aura/useAura';
import { AuraStage } from './aura/AuraStage';
import { SessionSettingTag } from './SessionSettingTag';
import { buildHeaderTelemetry, resolveHeaderLastTurn } from './headerTelemetry';
import { ThemeSlotIcon } from '../../themes/ThemeSlotIcon';
import { useEffectiveTheme, useThemePack } from '../../themes/useThemePack';

/** Distinct invalid-URL state — no request is issued for bad route params. */
function InvalidConversationState() {
  return (
    <div className="app-page app-page--center">
      <div className="app-error-page" role="alert">
        <p className="app-error-title">无效的会话地址</p>
        <p className="app-error-hint">会话编号必须是正整数。</p>
        <Link className="app-btn" to="/chat">
          Chat Home
        </Link>
      </div>
    </div>
  );
}

function ErrorDetail({ error }: { error: unknown }) {
  const appError = toAppApiError(error);
  if (appError.status === 404) {
    return (
      <div className="app-error-page" role="alert">
        <p className="app-error-title">会话不存在或已被删除</p>
        <p className="app-error-hint">返回 Chat Home 查看其他会话。</p>
        <Link className="app-btn" to="/chat">
          Chat Home
        </Link>
      </div>
    );
  }
  return null;
}

export function ConversationPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTarget = readBackTarget(location.state);
  const queryClient = useQueryClient();
  const { pendingArrivalsByConversation, consumeExactArrivals } = useNotifications();

  const invalid = !isValidConversationId(conversationId);
  const id = invalid ? 0 : Number(conversationId);

  const pendingArrivals = useMemo(
    () => pendingArrivalsByConversation[id] ?? [],
    [pendingArrivalsByConversation, id],
  );
  const hasPendingArrivals = pendingArrivals.length > 0;

  const conversationQuery = useConversationQuery(id, { live: true });
  const conv = conversationQuery.data;

  const detailError = conversationQuery.isError ? toAppApiError(conversationQuery.error) : null;
  const deleted = detailError?.status === 404;
  // A page already showing the conversation stays put; `SendGateLine` tells of the failed read.
  const loadFailed = detailError !== null && !deleted && conv === undefined;

  const title = invalid || deleted
    ? '会话不存在'
    : loadFailed
      ? '会话加载失败'
      : conv && conv.id === id
        ? conv.name?.trim() || `会话 #${id}`
        : '会话';
  useDocumentTitle(title);

  const presetsQuery = useVisiblePresetsQuery();
  const pagesQuery = useMessagePagesQuery(id);
  const merged = pagesQuery.data;
  const historyBusy = pagesQuery.fetchStatus !== 'idle';
  // A failed re-read keeps what is shown: replacing the timeline would cut off a
  // playing voice and hide the speak card that is waiting for that read (#176).
  const historyOutdated = pagesQuery.isRefetchError;
  const historyFailed = pagesQuery.isError && !historyOutdated;
  const editAssistantMessage = useEditAssistantMessageMutation(id);

  // P1D: one live catalog and one Conversation-local control owner. The
  // ref-backed lock closes same-tick HUD changes at runtime/audio boundaries.
  const catalogQuery = useModelCatalogQuery();
  const activePreset =
    conversationQuery.data?.agentPresetId != null && presetsQuery.data
      ? (presetsQuery.data.find((p) => p.id === conversationQuery.data?.agentPresetId) ?? null)
      : null;
  const controlLockRef = useRef(false);
  const cacheOperationPendingRef = useRef(false);
  const thinkingOperationPendingRef = useRef(false);
  const controls = useConversationControls({
    conversationId: id,
    conversation: conversationQuery.data,
    preset: activePreset,
    presetReady:
      conversationQuery.data?.agentPresetId == null || presetsQuery.data !== undefined,
    catalog: catalogQuery.data,
    lockedRef: controlLockRef,
    externalOperationPendingRef: cacheOperationPendingRef,
    thinkingOperationPendingRef,
  });
  const audioGate = useAudioTargetGate(catalogQuery.data, controls.target);
  const composeUploadTarget =
    controls.target?.model &&
    Number.isInteger(controls.target.endpoint) &&
    (controls.target.endpoint as number) > 0
      ? { model: controls.target.model, endpoint: controls.target.endpoint as number }
      : null;
  // P1C: ordinary file selection/drop shares the selected Conversation target
  // with the recorder, while backend preflight remains the capability owner.
  const compose = useComposeAttachments(id, composeUploadTarget);
  // #61: Library "带回聊天" hands item ids over in router state; they join the
  // pending cards once (never the draft) and the state is consumed.
  const collection = useComposeCollectionCards(id);
  const conversationReady = conversationQuery.data?.id === id;
  const collectionCapable = conversationReady && isG045AgentType(conversationQuery.data?.agentType);
  const broughtItemIds = (location.state as { collectionCards?: unknown } | null)?.collectionCards;
  const addCollectionCards = collection.addCards;
  useEffect(() => {
    if (broughtItemIds === undefined || !conversationReady) return;
    if (collectionCapable && Array.isArray(broughtItemIds)) {
      addCollectionCards(broughtItemIds.filter((v): v is number => typeof v === 'number'));
    }
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
  }, [
    broughtItemIds,
    conversationReady,
    collectionCapable,
    addCollectionCards,
    navigate,
    location.pathname,
    location.search,
  ]);
  // #176: held while a recording is uploaded and its dispatch confirmed.
  const recordingLock = useRecordingSubmitLock(id);
  // P1C: the manager's 204 callback synchronously purges the sendable entry
  // before history/list refresh.
  const attachmentManager = useUserAttachmentManager(id, {
    onDeleted: compose.purgeAttachmentId,
    isDeleteBlocked: recordingLock.isPending,
  });
  // P1C: recorder lifecycle (AUD-F, Task 3).
  const recorder = useAudioRecorder();

  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingAnchor = useRef<{ top: number; height: number } | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const scrollRouteRef = useRef<{
    conversationId: number;
    initialized: boolean;
    userScrolled: boolean;
    canonicalRevision: number | null;
  }>({ conversationId: id, initialized: false, userScrolled: false, canonicalRevision: null });
  if (scrollRouteRef.current.conversationId !== id) {
    scrollRouteRef.current = {
      conversationId: id,
      initialized: false,
      userScrolled: false,
      canonicalRevision: null,
    };
    isNearBottomRef.current = true;
  }
  const [isAwayFromBottom, setIsAwayFromBottom] = useState(false);
  const persistedRowsRef = useRef<ReadonlyArray<MessageView>>([]);
  /** Caller-side route identity for branch navigation guards (§6.3). */
  const pageEpochRef = useRef(0);
  const pageConversationIdRef = useRef(id);
  pageConversationIdRef.current = id;
  const projectInsertKeyRef = useRef(0);
  const [projectDrawerOpen, setProjectDrawerOpen] = useState(false);
  const [hudOpen, setHudOpen] = useState(false);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const minimapToggleRef = useRef<HTMLButtonElement>(null);
  const closeMinimap = useCallback(() => setMinimapOpen(false), []);
  const handleCloseHud = useCallback(() => setHudOpen(false), []);
  const [controlNotice, setControlNotice] = useState<string | null>(null);
  const [pendingProjectInsert, setPendingProjectInsert] = useState<{
    key: number;
    path: string;
    conversationId: number;
    projectId: number;
  } | null>(null);
  const activePack = useThemePack();
  const effectiveTheme = useEffectiveTheme();
  const aura = useAura(id, {
    theme: effectiveTheme,
    onStorageWarning: setControlNotice,
  });
  /**
   * R5-A2: per-invocation branch caller token. Modal close, replacement or
   * route switch REVOKES it — a revoked caller must never navigate, even if
   * a later clear-retry succeeds. Created fresh on every confirm.
   */
  const branchCallerTokenRef = useRef<{ revoked: boolean } | null>(null);

  // Canonical persisted rows only — runtime overlays never qualify as targets.
  persistedRowsRef.current = merged?.rows ?? [];

  // Route switch: invalidate the page-level caller identity and reset branch /
  // truncation modal targets so an old target cannot appear in another
  // Conversation (§6.3).
  useEffect(() => {
    pageEpochRef.current += 1;
    // R5-A2: route switch revokes the pending branch invocation.
    if (branchCallerTokenRef.current) branchCallerTokenRef.current.revoked = true;
    branchCallerTokenRef.current = null;
    setTruncateModal((prev) => ({ ...prev, isOpen: false }));
    setBranchModal({ isOpen: false, targetMessage: null });
    setProjectDrawerOpen(false);
    setHudOpen(false);
    setMinimapOpen(false);
    setControlNotice(null);
    setPendingProjectInsert(null);
    setIsAwayFromBottom(false);
  }, [id]);

  // #90: deep-link `?message=<id>` locator (runs after the `[id]` reset effect
  // so missing-message notices survive cached same-tick mounts).
  const { hasActiveJump: hasActiveMessageJump, isLocating: isLocatingMessage } = useMessageJump({
    conversationId: id,
    conversationReady,
    merged,
    queryClient,
    isFetchingNextPage: pagesQuery.isFetchingNextPage,
    isError: pagesQuery.isError,
    isFetchNextPageError: pagesQuery.isFetchNextPageError,
    scrollRef,
    isNearBottomRef,
    setIsAwayFromBottom,
    onNotice: setControlNotice,
  });

  const onTurnReconciledBridgeRef = useRef<
    | ((
        messages: readonly MessageView[],
        info: {
          conversationId: number;
          clientTurnId: string | null;
          outcome: ReconcileOutcome;
          shouldRestoreFailedTurn: boolean;
        },
      ) => void)
    | null
  >(null);
  const onTurnStagedBridgeRef = useRef<((info: { windowOwed: boolean }) => void) | null>(null);

  // Runtime lifecycle hook (single authoritative owner for send/edit/regenerate/
  // branch + transport + reconciliation; C1B intervention §3).
  const {
    transport,
    setTransport,
    status,
    busy,
    optimisticUser,
    runtimeAssistant,
    activeTurnCorrelation,
    telemetryProjection,
    runtimeNotice,
    runtimeError,
    protocolWarning,
    hasPendingReconcile,
    restoredTurn,
    sendMessage,
    stopGeneration,
    editingTarget,
    startEdit,
    cancelEdit,
    confirmEdit,
    regenerate,
    resumePolling,
    retrySync,
    applyPendingReconcile,
    acknowledgeUncertain,
    dismissTransient,
    dismissRuntimeNotice,
    branchFrom,
    isOperationPending,
  } = useChatRuntime({
    conversationId: id,
    isNearBottomRef,
    dispatchSettings: controls.dispatchSettings,
    persistedRowsRef,
    onTurnReconciled: (messages, info) => onTurnReconciledBridgeRef.current?.(messages, info),
    onTurnStaged: (info) => onTurnStagedBridgeRef.current?.(info),
    isExternalOperationPending: () =>
      cacheOperationPendingRef.current ||
      thinkingOperationPendingRef.current ||
      recordingLock.isPending(),
  });

  const latestPersistedAssistantId = useMemo(() => {
    const rows = merged?.rows;
    if (!rows) return null;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].role === 'assistant') return rows[i].id;
    }
    return null;
  }, [merged?.rows]);

  const toys = useComposerToys({
    conversationId: id,
    activeTurnCorrelation,
    persistedPins: conv?.inlineState.pins ?? [],
    runtimeAssistant,
    latestPersistedAssistantId,
  });
  onTurnReconciledBridgeRef.current = toys.handleTurnReconciled;

  // #61: a per-item rejection (422 before acceptance, or an SSE error of an
  // accepted turn) marks exactly the card it names; whole-request errors none.
  const rejectCollectionCard = collection.rejectCard;
  useEffect(() => {
    const rejection = collectionItemRejectionOf(runtimeError);
    if (rejection) rejectCollectionCard(rejection.itemId, rejection.label);
  }, [runtimeError, rejectCollectionCard]);

  // #77: ToolCollection results are anchored as manageable attachments when
  // the turn ends, after the send-time refresh, so re-list on busy → idle.
  const refreshAttachments = attachmentManager.refresh;
  const wasBusyRef = useRef(busy);
  useEffect(() => {
    const wasBusy = wasBusyRef.current;
    wasBusyRef.current = busy;
    if (wasBusy && !busy) void refreshAttachments();
  }, [busy, refreshAttachments]);
  const thinkingPending = thinkingOperationPendingRef.current;
  const cacheControl = useCacheControl(id, {
    runtimeUncertain: busy || recordingLock.pending || thinkingPending,
    isRuntimeUncertain: () =>
      isOperationPending() || recordingLock.isPending() || thinkingOperationPendingRef.current,
    operationPendingRef: cacheOperationPendingRef,
  });
  const controlsPending = thinkingPending || cacheControl.isOperationPending();
  const localPending = busy || controlsPending;
  // An operation of this page outranks what the server reports.
  const localOwned = localPending || recordingLock.pending;
  const isSiblingPending = () =>
    isOperationPending() || cacheOperationPendingRef.current || thinkingOperationPendingRef.current;
  // An errored read keeps its old `data`; the old state must not decide anything.
  const inlineState = conversationQuery.isError ? null : (conv?.inlineState ?? null);
  const { syncFailed, oweSync } = useTimelineSync({
    conversationId: id,
    inlineState,
    rows: merged?.rows,
    turnActive: busy,
    isTurnActive: isOperationPending,
    historyBusy,
    atBottom: !isAwayFromBottom && !hasActiveMessageJump,
  });
  const speak = useInlineSpeakController({
    conversationId: id,
    rows: merged?.rows,
    // A turn sent from here reconciles the history itself when it ends.
    isFetchingMessages: historyBusy || busy,
    refetchCurrentPages: pagesQuery.refetch,
  });
  const gate = resolveSendGate(inlineState);
  const backgroundStop = useBackgroundStop(id, gate.phase, conversationQuery.dataUpdatedAt);
  const runLocked = localOwned || gate.phase === 'running';
  /** Every entry that would carry `edit_message_id`. */
  const rewriteLocked = runLocked || !gate.rewrite;
  onTurnStagedBridgeRef.current = ({ windowOwed }) => {
    toys.noteStagedTurn();
    if (windowOwed) oweSync();
  };
  controlLockRef.current = busy || recordingLock.pending;

  /**
   * #176: the upload of a recording takes time, so the state is read again
   * right before the send. The detail Query stays the only observer: replacing
   * its read also discards a poll that started earlier.
   */
  const confirmRecordingDispatch = async (): Promise<'open' | 'closed' | 'stale'> => {
    const callerEpoch = pageEpochRef.current;
    const readsSoFar = () => queryClient.getQueryState(queryKeys.conversation(id))?.dataUpdateCount;
    const readsBefore = readsSoFar();
    const read = await conversationQuery.refetch({ cancelRefetch: true });
    if (
      callerEpoch !== pageEpochRef.current ||
      pageConversationIdRef.current !== id ||
      !recordingLock.isPending() || // dropped on unmount as well
      (read.data !== undefined && read.data.id !== id)
    ) {
      return 'stale';
    }
    // Before `data`: a failed read still carries the previous one.
    if (read.isError || read.data === undefined) return 'closed';
    // A cancelled read (a failed timer dismissed meanwhile) also answers with the previous one.
    if (readsSoFar() === readsBefore) return 'closed';
    return !isSiblingPending() && resolveSendGate(read.data.inlineState).send === 'all' ? 'open' : 'closed';
  };

  // Modal states
  const [truncateModal, setTruncateModal] = useState<{
    isOpen: boolean;
    targetId: number;
    targetContent: string;
    actionType: 'edit' | 'regenerate';
  }>({
    isOpen: false,
    targetId: 0,
    targetContent: '',
    actionType: 'edit',
  });

  const [branchModal, setBranchModal] = useState<{
    isOpen: boolean;
    targetMessage: { id: number; snippet: string } | null;
  }>({
    isOpen: false,
    targetMessage: null,
  });

  const presetById = useMemo(() => {
    const map = new Map<number, string>();
    for (const preset of presetsQuery.data ?? []) map.set(preset.id, preset.name);
    return map;
  }, [presetsQuery.data]);

  // Track the sole timeline scroll owner. Reaching bottom consumes the exact
  // pending canonical reconciliation; repeated scroll events are no-ops once
  // the runtime advances its synchronous stage out of `idle`.
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    scrollRouteRef.current.userScrolled = true;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceToBottom < 80;
    isNearBottomRef.current = nearBottom;
    setIsAwayFromBottom(!nearBottom);
    if (nearBottom && hasPendingReconcile) void applyPendingReconcile();
  }, [applyPendingReconcile, hasPendingReconcile]);

  // First canonical page: after layout, initialize this route identity at the
  // latest row exactly once unless the user has already interacted with the
  // scroll owner. Later canonical replacements follow only a near-bottom
  // reader; older-page prepends retain the anchor path below.
  useLayoutEffect(() => {
    if (merged === undefined) return;
    const el = scrollRef.current;
    const route = scrollRouteRef.current;
    if (!el || route.conversationId !== id) return;

    if (!route.initialized) {
      route.initialized = true;
      route.canonicalRevision = pagesQuery.dataUpdatedAt;
      if (route.userScrolled || hasActiveMessageJump) {
        if (hasActiveMessageJump) isNearBottomRef.current = false;
        return;
      }
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      setIsAwayFromBottom(false);
      return;
    }

    const rowsChanged = route.canonicalRevision !== pagesQuery.dataUpdatedAt;
    route.canonicalRevision = pagesQuery.dataUpdatedAt;
    if (
      rowsChanged &&
      !hasActiveMessageJump &&
      pendingAnchor.current === null &&
      !pagesQuery.isFetchingNextPage &&
      isNearBottomRef.current
    ) {
      el.scrollTop = el.scrollHeight;
      setIsAwayFromBottom(false);
    }
  }, [id, merged, pagesQuery.dataUpdatedAt, pagesQuery.isFetchingNextPage, hasActiveMessageJump]);

  // Auto-scroll when new content streams in only if the reader stayed near
  // bottom. Scrolled-up reading position is never displaced.
  useEffect(() => {
    if (
      scrollRouteRef.current.initialized &&
      isNearBottomRef.current &&
      scrollRef.current
    ) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      setIsAwayFromBottom(false);
    }
  }, [optimisticUser, runtimeAssistant?.content]);

  // Preserve scroll position when older rows are prepended (Plan Task 7.7).
  useLayoutEffect(() => {
    if (pagesQuery.isFetchingNextPage || pendingAnchor.current === null) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = pendingAnchor.current.top + (el.scrollHeight - pendingAnchor.current.height);
    }
    pendingAnchor.current = null;
  }, [pagesQuery.isFetchingNextPage, pagesQuery.data?.pageCount]);

  // An arrival the shown history still lacks is a debt of the timeline sync,
  // which reads the newest window once the reader and the page allow it.
  useEffect(() => {
    if (hasPendingArrivals && !busy && !historyBusy) {
      const currentRows = merged?.rows ?? [];
      const hasUnmergedArrival = pendingArrivals.some(
        (arrival) => !currentRows.some((row) => row.id === arrival.message_id),
      );
      if (hasUnmergedArrival) {
        oweSync();
      }
    }
  }, [hasPendingArrivals, pendingArrivals, busy, historyBusy, merged?.rows, oweSync]);

  // Canonical row confirmation & consumption (focus-guarded, D1-R1-04)
  const checkAndConsumeConfirmedArrivals = useCallback(() => {
    if (id <= 0 || pendingArrivals.length === 0 || !merged?.rows) return;
    if (!document.hasFocus()) return; // Visible-unfocused exact remains unread

    const confirmedIds = new Set<number>();
    for (const arrival of pendingArrivals) {
      if (merged.rows.some((row) => row.id === arrival.message_id)) {
        confirmedIds.add(arrival.message_id);
      }
    }

    if (confirmedIds.size > 0) {
      consumeExactArrivals(id, confirmedIds);
    }
  }, [id, pendingArrivals, merged?.rows, consumeExactArrivals]);

  // Check whenever canonical rows update or pending arrivals change
  useEffect(() => {
    checkAndConsumeConfirmedArrivals();
  }, [checkAndConsumeConfirmedArrivals]);

  // Check whenever window gains focus
  useEffect(() => {
    const onFocus = () => {
      checkAndConsumeConfirmedArrivals();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [checkAndConsumeConfirmedArrivals]);

  if (invalid) return <InvalidConversationState />;

  const conversation = conversationQuery.data;
  // #130 CP4 (D-E): while sends are staged only text can go out.
  const textOnly = gate.send === 'text';
  const assistantName =
    conversation?.agentPresetId != null
      ? (presetById.get(conversation.agentPresetId) ?? `Taxon #${conversation.agentPresetId}`)
      : undefined;
  const agentLabel = assistantName ?? '未知 Taxon';
  const selectedEndpoint =
    controls.compatibleEndpoints.find((endpoint) => endpoint.id === controls.target.endpoint) ??
    catalogQuery.data?.endpoints.find((endpoint) => endpoint.id === controls.target.endpoint);
  const headerTelemetry = buildHeaderTelemetry({
    endpoint: selectedEndpoint,
    totalCount: merged?.totalCount,
    lastTurn: resolveHeaderLastTurn(
      telemetryProjection.lastTurn,
      conversation?.lastTurnTelemetry ?? null,
    ),
    sessionType: controls.preferences.sessionType,
  });
  const TaxonUnderline = activePack.decor?.taxonUnderline;
  const cacheRemaining =
    cacheControl.presentation.state === 'active'
      ? Math.max(0, cacheControl.presentation.cache.remainingSeconds ?? 0)
      : 0;
  // Strip text stays short (remaining seconds next to the release button);
  // snapshot_only omits the literal '快照' text so the refresh icon alone
  // signals releasing cache / triggering snapshot rebuild.
  const cacheSummary =
    cacheControl.presentation.state === 'active'
      ? `${cacheRemaining}s`
      : cacheControl.presentation.state === 'error'
        ? '缓存异常'
        : '';
  const cacheDetail =
    cacheControl.presentation.state === 'loading'
      ? '缓存读取中'
      : cacheControl.presentation.state === 'error'
        ? '缓存不可用'
        : cacheControl.presentation.state === 'active'
          ? `远端缓存剩余 ${cacheRemaining}s`
          : cacheControl.presentation.state === 'snapshot_only'
            ? '本地快照，无远端缓存'
            : '无缓存';

  const handleLoadMore = () => {
    const el = scrollRef.current;
    if (
      !el ||
      pendingAnchor.current !== null ||
      pagesQuery.isFetchingNextPage ||
      isLocatingMessage
    ) {
      return;
    }
    pendingAnchor.current = { top: el.scrollTop, height: el.scrollHeight };
    void pagesQuery.fetchNextPage();
  };

  const handleScrollToLatest = async () => {
    // U-06: move the sole timeline scroll owner to its CURRENT bottom
    // immediately — never wait on the pending canonical fetch. The pending
    // reconciliation is consumed next, exactly once; a canonical replacement
    // landing later follows the reader only while it stays near bottom.
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setIsAwayFromBottom(false);
    // A pending arrival needs nothing here: being at the bottom lets the timeline sync read.
    if (hasPendingReconcile) await applyPendingReconcile();
  };

  // Request-side action-target guards (§5.1/§5.5, C1B-R1-05): every
  // edit/regenerate/branch dispatch re-validates the target against the
  // CURRENT canonical persisted rows of this conversation before POST.
  const handleSaveAssistantMessage = (messageId: number, content: string) =>
    editAssistantMessage.mutateAsync({ messageId, content });

  const handleEditMessage = (msgId: number, content: string, isLatestUser: boolean) => {
    if (rewriteLocked || recordingLock.isPending()) return;
    if (!findPersistedMessage(merged?.rows, msgId, 'user')) return;
    if (isLatestUser) {
      startEdit(msgId, content);
    } else {
      setTruncateModal({
        isOpen: true,
        targetId: msgId,
        targetContent: content,
        actionType: 'edit',
      });
    }
  };

  const handleRegenerateMessage = (msgId: number, isLatestUser: boolean) => {
    if (rewriteLocked || recordingLock.isPending()) return;
    if (!findPersistedMessage(merged?.rows, msgId, 'user')) return;
    if (isLatestUser) {
      void regenerate(msgId);
    } else {
      setTruncateModal({
        isOpen: true,
        targetId: msgId,
        targetContent: '',
        actionType: 'regenerate',
      });
    }
  };

  const handleConfirmTruncate = () => {
    if (rewriteLocked || recordingLock.isPending()) return;
    if (!findPersistedMessage(merged?.rows, truncateModal.targetId, 'user')) return;
    if (truncateModal.actionType === 'edit') {
      startEdit(truncateModal.targetId, truncateModal.targetContent);
    } else {
      void regenerate(truncateModal.targetId);
    }
  };

  const handleBranchMessage = (msgId: number, snippet: string) => {
    if (runLocked || recordingLock.isPending()) return;
    if (!findPersistedMessage(merged?.rows, msgId, 'assistant')) return;
    // R5-A2: opening a new invocation revokes any still-pending one.
    if (branchCallerTokenRef.current) branchCallerTokenRef.current.revoked = true;
    branchCallerTokenRef.current = null;
    setBranchModal({
      isOpen: true,
      targetMessage: { id: msgId, snippet },
    });
  };

  const handleConfirmBranch = async (msgId: number) => {
    // R5-A2: per-invocation caller token captured BEFORE confirmation; every
    // await revalidates token + page identity, so close/replacement/route
    // switch can never let a stale caller navigate.
    const callerToken = { revoked: false };
    branchCallerTokenRef.current = callerToken;
    const callerEpoch = pageEpochRef.current;
    const callerConv = pageConversationIdRef.current;
    if (!findPersistedMessage(merged?.rows, msgId, 'assistant')) {
      throw new Error('该消息已不在当前会话中，无法创建分支。');
    }
    const res = await branchFrom(msgId);
    if (
      callerToken.revoked ||
      callerEpoch !== pageEpochRef.current ||
      callerConv !== pageConversationIdRef.current
    ) {
      return; // stale caller — source result is complete; never navigate
    }
    // Recent was refreshed inside branchFrom (positive refresh on
    // success/ambiguity); navigation is the only page-side act left.
    navigate(`/chat/${res.conversationId}`);
  };

  const cacheReleaseEligible =
    cacheControl.presentation.state === 'active' ||
    cacheControl.presentation.state === 'snapshot_only';

  return (
    <div className="app-page app-page--detail">
      {!activePack.decor?.hideAura ? (
        <AuraStage
          paletteId={aura.selectedId}
          theme={effectiveTheme}
          generating={busy || status === 'streaming' || status === 'polling' || status === 'submitting' || status === 'stopping'}
        />
      ) : null}
      <header
        className={`app-topbar app-topbar--conversation${activePack.assets?.headerBanner ? ' app-topbar--has-banner' : ''}`}
      >
        {activePack.assets?.headerBanner ? (
          <div className="app-topbar-banner" aria-hidden="true">
            <img src={activePack.assets.headerBanner} alt="" className="app-topbar-banner-img" />
          </div>
        ) : null}

        <Link
          to={backTarget.path}
          className="app-back-link app-topbar-corner-left"
          aria-label={`返回 ${backTarget.label}`}
          title={`返回 ${backTarget.label}`}
        >
          <ThemeSlotIcon
            slot="back"
            size={16}
            fallback={<ArrowLeft size={16} aria-hidden="true" />}
          />
        </Link>

        <div className="app-topbar-body">
          <div className="app-topbar-row app-topbar-row--primary">
            <div className="app-topbar-title app-topbar-title--conversation">
              <h1 className="app-h1">
                {conversation?.name ?? (conversationQuery.isPending ? '加载中…' : `会话 #${id}`)}
              </h1>
            </div>

            <div className="app-topbar-telemetry" role="group" aria-label="会话状态摘要">
              <span className="app-topbar-stat-primary" title={headerTelemetry.tooltip}>
                {headerTelemetry.leftText}
              </span>
              {headerTelemetry.rightText ? (
                <>
                  <span className="app-topbar-stat-sep" aria-hidden="true">|</span>
                  <span className="app-topbar-stat-turn">{headerTelemetry.rightText}</span>
                </>
              ) : null}
              {cacheSummary ? (
                <span className="app-topbar-stat-cache" title={cacheDetail}>
                  {cacheSummary}
                </span>
              ) : null}
              {cacheReleaseEligible ? (
                <button
                  type="button"
                  className={`v4-strip-cache-release${cacheControl.releasing ? ' is-releasing' : ''}`}
                  disabled={cacheControl.mutationsLocked}
                  aria-label="释放上下文缓存"
                  title={
                    cacheControl.releasing
                      ? '正在释放上下文缓存'
                      : `${cacheDetail} · 释放缓存并重建快照`
                  }
                  onClick={cacheControl.release}
                >
                  <RefreshCw size={12} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="app-topbar-row app-topbar-row--secondary">
            <div className="app-topbar-taxon">
              <div className="app-topbar-taxon-row">
                {conversation?.agentPresetId !== null && conversation?.agentPresetId !== undefined ? (
                  <Link
                    to={`/agents/${conversation.agentPresetId}`}
                    className="app-chip app-chip--link app-topbar-taxon-link"
                  >
                    {agentLabel}
                  </Link>
                ) : (
                  <span className="app-chip app-topbar-taxon-link">{agentLabel}</span>
                )}
                {presetsQuery.isError ? (
                  <button
                    type="button"
                    className="app-link-btn"
                    onClick={() => void presetsQuery.refetch()}
                  >
                    Taxon 名称加载失败，重试
                  </button>
                ) : null}
              </div>
              {TaxonUnderline ? <TaxonUnderline className="app-topbar-taxon-underline" /> : null}
            </div>

            <div className="app-topbar-right-actions">
              <button
                ref={minimapToggleRef}
                type="button"
                className="app-icon-btn app-minimap-toggle"
                onClick={() => setMinimapOpen((prev) => !prev)}
                aria-label="用户消息导航"
                aria-expanded={minimapOpen}
                title="用户消息导航与搜索"
                disabled={merged === undefined}
              >
                <ThemeSlotIcon
                  slot="minimap"
                  size={16}
                  fallback={<MapIcon size={16} aria-hidden="true" />}
                />
              </button>

              <button
                type="button"
                className="app-icon-btn app-topbar-setting-btn"
                onClick={() => setHudOpen(true)}
                aria-label="打开战术面板"
                title="打开战术面板（模型 / 思考 / 模式 / 缓存）"
              >
                <ThemeSlotIcon
                  slot="sessionSetting"
                  size={16}
                  fallback={<Settings size={16} aria-hidden="true" />}
                />
              </button>

              {conversation !== undefined ? (
                <SessionSettingTag
                  conversation={conversation}
                  isRefetching={conversationQuery.isFetching}
                  onOpenRefetch={() => void conversationQuery.refetch()}
                />
              ) : null}
            </div>
          </div>
        </div>

        <div className="app-topbar-corner-right">
          {conversation?.projectId ? (
            <button
              type="button"
              className="app-icon-btn app-topbar-project-btn"
              onClick={() => setProjectDrawerOpen(true)}
              aria-label="打开项目文件"
              title="打开项目文件"
            >
              <ThemeSlotIcon
                slot="projectFiles"
                size={16}
                fallback={<FolderOpen size={16} aria-hidden="true" />}
              />
            </button>
          ) : null}
        </div>
      </header>

      {conversationQuery.isPending ? (
        <div className="app-scroll">
          <LoadingState label="正在加载会话…" />
        </div>
      ) : null}

      {deleted || loadFailed ? (
        <div className="app-scroll">
          {deleted ? (
            <ErrorDetail error={conversationQuery.error} />
          ) : (
            <ErrorState
              title="会话加载失败"
              detail={detailError?.message ?? ''}
              onRetry={() => void conversationQuery.refetch()}
            />
          )}
        </div>
      ) : null}

      {conversation !== undefined ? (
        <div className="app-scroll-stage">
          {/* The sole timeline scroll owner; the stage stays a passive flex
              wrapper so the floating affordance anchors to the timeline
              viewport bottom, above the actual composer, with no secondary
              scroll owner and no hard-coded composer height. */}
          <PinBoard
            conversationId={id}
            pins={conversation.inlineState.pins}
            assistantName={agentLabel}
            draftPins={toys.draftPins}
            committingPins={toys.committingPins}
            onEditDraftPin={toys.editDraftPin}
            onRemoveDraftPin={toys.removeDraftPin}
          />
          <FloatingTimerBoard
            conversationId={id}
            timers={conversation.inlineState.timers}
          />
          <DiceRollOverlay
            overlay={toys.rollOverlay}
            onDismiss={toys.dismissRollOverlay}
            assistantName={assistantName}
          />
          <RollReplayContext.Provider value={toys.replayRoll}>
            <div className="app-scroll" ref={scrollRef} onScroll={handleScroll}>
              {pagesQuery.isPending && merged === undefined ? (
                <LoadingState label="正在加载消息…" />
              ) : null}

              {historyFailed ? (
                toAppApiError(pagesQuery.error).status === 404 ? (
                  <ErrorState
                    title="消息历史不可用"
                    detail="该会话的消息历史不存在（404）。"
                    onRetry={() => void pagesQuery.refetch()}
                  />
                ) : (
                  <ErrorState
                    title="消息加载失败"
                    detail={toAppApiError(pagesQuery.error).message}
                    onRetry={() => void pagesQuery.refetch()}
                  />
                )
              ) : null}

              {merged !== undefined && !historyFailed ? (
                merged.rows.length === 0 && !merged.hasOlder && !optimisticUser && !runtimeAssistant ? (
                  <EmptyState
                    title="还没有消息"
                    hint="这个会话还没有内容。在下方输入消息开始对话。"
                  />
                ) : (
                  <MessageTimeline
                    conversationId={id}
                    messages={merged.rows}
                    hasOlder={merged.hasOlder}
                    loadingMore={pagesQuery.isFetchingNextPage || isLocatingMessage}
                    onLoadMore={handleLoadMore}
                    optimisticUser={optimisticUser}
                    runtimeAssistant={runtimeAssistant}
                    isRunActive={runLocked}
                    rewriteLocked={rewriteLocked}
                    onEditMessage={handleEditMessage}
                    onRegenerateMessage={handleRegenerateMessage}
                    onBranchMessage={handleBranchMessage}
                    onSaveAssistantMessage={handleSaveAssistantMessage}
                    getSpeakUiState={speak.getSpeakUiState}
                    onRetrySpeak={speak.retrySpeak}
                    assistantName={assistantName}
                    assistantPresetId={conversation?.agentPresetId ?? null}
                  />
                )
              ) : null}

              {/* A+ closure: an accepted ordinary send (or the streaming
                  assistant overlay) must stay visible while the history is
                  still pending or has failed. The overlay-only list mounts
                  with an empty canonical set — stale cached rows are never
                  exposed by the error path — and is mutually exclusive with
                  the canonical timeline above (merged undefined vs defined,
                  historyFailed vs not). */}
              {(pagesQuery.isPending || historyFailed) &&
              (optimisticUser || runtimeAssistant) ? (
                <MessageTimeline
                  conversationId={id}
                  messages={[]}
                  hasOlder={false}
                  loadingMore={false}
                  onLoadMore={handleLoadMore}
                  optimisticUser={optimisticUser}
                  runtimeAssistant={runtimeAssistant}
                  isRunActive={runLocked}
                  onEditMessage={handleEditMessage}
                  onRegenerateMessage={handleRegenerateMessage}
                  onBranchMessage={handleBranchMessage}
                  assistantName={assistantName}
                  assistantPresetId={conversation?.agentPresetId ?? null}
                />
              ) : null}
            </div>
          </RollReplayContext.Provider>

          {merged !== undefined ? (
            <MessageMinimap
              messages={merged.rows}
              scrollRef={scrollRef}
              toggleRef={minimapToggleRef}
              open={minimapOpen}
              onClose={closeMinimap}
              hasOlder={merged.hasOlder}
              loadingMore={pagesQuery.isFetchingNextPage || isLocatingMessage}
              onLoadMore={handleLoadMore}
            />
          ) : null}

          {isAwayFromBottom ? (
            <button
              type="button"
              className="app-scroll-latest"
              onClick={() => void handleScrollToLatest()}
              aria-label={hasPendingArrivals ? '有新消息，点击返回最新' : '返回最新消息'}
              title={hasPendingArrivals ? '有新消息，点击返回最新' : '返回最新消息'}
            >
              <ArrowDown size={17} aria-hidden="true" />
              {hasPendingArrivals ? (
                <span
                  className="nav-badge"
                  style={{ position: 'absolute', top: -6, right: -6 }}
                >
                  {pendingArrivals.length > 99 ? '99+' : pendingArrivals.length}
                </span>
              ) : null}
            </button>
          ) : null}
        </div>
      ) : null}

      {runtimeNotice || controlNotice || controls.storageWarning ? (
        <div className="app-runtime-notice" role="status">
          <span>{runtimeNotice ?? controlNotice ?? controls.storageWarning}</span>
          <button
            type="button"
            onClick={() => {
              dismissRuntimeNotice();
              setControlNotice(null);
              controls.dismissStorageWarning();
            }}
            aria-label="关闭控制提示"
          >
            ×
          </button>
        </div>
      ) : null}

      {/* Runtime Status / Warning / Error Banners */}
      <RuntimeStatusBanner
        status={status}
        statusText={runtimeAssistant?.statusText}
        error={runtimeError}
        protocolWarning={protocolWarning}
        hasPendingReconcile={hasPendingReconcile}
        onApplyPendingReconcile={() => void handleScrollToLatest()}
        onRetrySync={() => void retrySync()}
        onRetryStop={() => void stopGeneration()}
        onResumePolling={resumePolling}
        onAcknowledgeUncertain={acknowledgeUncertain}
        onDismissTransient={dismissTransient}
      />

      {syncFailed ? (
        <p className="app-itag-block" role="status">
          消息记录同步失败，正在自动重试
        </p>
      ) : historyOutdated ? (
        <p className="app-itag-block" role="status">
          消息记录同步失败，当前显示的是上次读到的内容
          <button type="button" className="app-btn app-btn-xs" onClick={() => void pagesQuery.refetch()}>
            重新读取
          </button>
        </p>
      ) : null}

      {conversation !== undefined && !deleted ? (
        <FailedTimerNotices conversationId={id} timers={conversation.inlineState.failedTimers} />
      ) : null}

      {conversation !== undefined && !deleted && !localOwned ? (
        <SendGateLine
          key={inlineState?.block?.unblockAt}
          conversationId={id}
          phase={gate.phase}
          unblockAt={inlineState?.block?.unblockAt ?? null}
          stateMalformed={detailError?.code === 'CONTRACT'}
          onRefresh={() => void conversationQuery.refetch()}
          stopNotice={backgroundStop.notice}
        />
      ) : null}

      {/* Composer (Always accessible at bottom of conversation view) */}
      {conversation !== undefined ? (
        <ChatComposer
          conversationId={id}
          status={status}
          busy={localPending || gate.send === 'none'}
          dispatchSettings={controls.dispatchSettings}
          targetNotice={controls.targetNotice}
          projectId={conversation.projectId}
          pendingProjectInsert={pendingProjectInsert}
          onProjectInsertConsumed={() => setPendingProjectInsert(null)}
          onSend={sendMessage}
          onStop={() => void stopGeneration()}
          editingTarget={editingTarget}
          onCancelEdit={cancelEdit}
          onConfirmEdit={confirmEdit}
          compose={compose}
          attachmentManager={attachmentManager}
          recorder={recorder}
          audioGate={audioGate}
          recordingLock={recordingLock}
          onConfirmRecordingDispatch={confirmRecordingDispatch}
          restoredTurn={restoredTurn}
          collection={collectionCapable && !textOnly ? collection : undefined}
          textOnly={textOnly}
          rewriteLocked={rewriteLocked}
          backgroundStop={
            gate.phase === 'running' && !localOwned
              ? { pending: backgroundStop.pending, onStop: backgroundStop.stop }
              : null
          }
          toys={toys}
        />
      ) : null}

      <TacticalHud
        key={id}
        open={hudOpen}
        onClose={handleCloseHud}
        runtimeUncertain={localPending || recordingLock.pending}
        target={controls.target}
        onTargetChange={controls.setTarget}
        transport={transport}
        onTransportChange={setTransport}
        thinkingLevel={conversation?.thinkingLevel ?? null}
        thinkingSaveState={controls.thinkingSaveState}
        onThinkingChange={controls.saveThinkingLevel}
        onThinkingRetry={controls.retryThinkingSave}
        cacheControl={cacheControl}
        cacheEnabled={controls.preferences.cacheEnabled}
        onCacheEnabledChange={controls.setCacheEnabled}
        sessionType={controls.preferences.sessionType}
        onSessionTypeChange={controls.setSessionType}
        memoryInjectionEnabled={controls.preferences.memoryInjectionEnabled}
        onMemoryInjectionChange={controls.setMemoryInjectionEnabled}
        isG045={conversation?.agentType === 'g045'}
        aura={aura}
        theme={effectiveTheme}
        telemetry={telemetryProjection}
        onStorageWarning={setControlNotice}
      />

      <ProjectFilesDrawer
        projectId={conversation?.projectId ?? null}
        isOpen={projectDrawerOpen}
        onClose={() => setProjectDrawerOpen(false)}
        onInsertPath={(path) => {
          if (!conversation?.projectId) return;
          setPendingProjectInsert({
            key: ++projectInsertKeyRef.current,
            path,
            conversationId: id,
            projectId: conversation.projectId,
          });
          setProjectDrawerOpen(false);
        }}
      />

      {/* Confirmation Modals */}
      <TruncateConfirmModal
        isOpen={truncateModal.isOpen}
        targetMessageId={truncateModal.targetId}
        actionType={truncateModal.actionType}
        onConfirm={handleConfirmTruncate}
        onClose={() => setTruncateModal((prev) => ({ ...prev, isOpen: false }))}
      />

      <BranchConfirmModal
        isOpen={branchModal.isOpen}
        targetMessage={branchModal.targetMessage}
        locked={runLocked}
        onConfirm={handleConfirmBranch}
        onClose={() => {
          // R5-A2: explicit modal close revokes the per-invocation caller — a
          // later clear-retry may unlock but must NOT navigate.
          if (branchCallerTokenRef.current) branchCallerTokenRef.current.revoked = true;
          branchCallerTokenRef.current = null;
          setBranchModal({ isOpen: false, targetMessage: null });
        }}
      />
    </div>
  );
}
