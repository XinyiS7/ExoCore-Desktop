/**
 * P1A DTOs — transport rows (C0 allowlist) and feature domain models.
 * No field is invented beyond the verified serializer/snapshot contracts
 * (Plan §6.2–§6.6, Canonical_API_Snapshot.json).
 */

import type { CollectionKind } from '../collection/types';
import type { PinColor } from './inlineTags/pinColors';
import type { RuntimeTelemetry, TelemetryPayload } from './runtime/types';

// ── Transport rows (server contract) ──────────────────────────────────────

export interface AgentPresetRow {
  id: number;
  name: string;
  description: string | null;
  agent_type: string;
  default_model: string | null;
  system_prompt: string | null;
  is_visible: boolean;
}

export interface ProjectRow {
  id: number;
  name: string;
  description: string | null;
  prompt: string | null;
  work_dir: string | null;
  /** Session tags (#96); prefill source for new conversations. */
  tags?: string[];
  created_at: string;
}

/** Conversation row: `project` is the DB-NULL sentinel `0` on the wire. */
export interface ConversationRow {
  id: number;
  name: string;
  created_at: string;
  frozen_project_ids: number[];
  project: number;
  project_name: string | null;
  agent_type: string;
  agent_preset_id: number | null;
  last_message_at: string | null;
  thinking_level: string | null;
  memory_injection_enabled: boolean | null;
  /** Gate 0 required boolean Prime Conversation flag */
  is_prime: boolean;
  /** #96 session tags (canonical names) and hand-written session prompt. */
  tags?: string[];
  session_prompt?: string;
  /** #122 latest session_prompt revision metadata (detail endpoint only). */
  session_prompt_revision?: {
    id: number;
    modified_by: string;
    modified_at: string;
    before: string;
  } | null;
  /** #122 pending session reload reservation (detail endpoint only). */
  session_reload?: {
    id: number;
    version: number;
    status: string;
    reason: string | null;
    requested_by: string;
    requested_at: string;
    created_at: string;
    cancelled_at: string | null;
    consumed_at: string | null;
    consumed_path: string | null;
    old_generation: number | null;
    new_generation: number | null;
    instructions_changed: boolean | null;
    last_failure_code: string | null;
    last_failed_at: string | null;
  } | null;
  /** #164 persisted latest turn telemetry snapshot (detail endpoint only). */
  last_turn_telemetry?: TelemetryPayload | null;
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'developer';

export interface AttachmentMeta {
  id: number;
  display_name: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  file_uri: string | null;
  content_url: string | null;
  /** #83: soft-removed by the user; file_uri / content_url are null. */
  removed?: boolean;
}

export type AttachmentRefType = 'session_attachment' | 'message_attachment';

export interface AttachmentRef {
  type: AttachmentRefType;
  id: number;
}

export type MessageAttachmentKind = 'audio' | 'image' | 'file';
export type MessageAttachmentStatus = 'pending' | 'ready' | 'failed';

export interface MessageAttachmentRow {
  ref: AttachmentRef;
  kind: MessageAttachmentKind;
  source: string;
  status: MessageAttachmentStatus;
  position: number;
  display_name: string;
  mime_type: string | null;
  file_size: number | null;
  content_url: string | null;
  duration_ms: number | null;
  error_code: string | null;
  /** #83: soft-removed session row; content_url is null. */
  removed?: boolean;
}

export interface MessageAttachmentView {
  /** Collision-safe identity `${ref.type}:${ref.id}` */
  key: string;
  ref: AttachmentRef;
  kind: MessageAttachmentKind;
  source: string;
  status: MessageAttachmentStatus;
  position: number;
  displayName: string;
  mimeType: string | null;
  fileSize: number | null;
  contentUrl: string | null;
  durationMs: number | null;
  errorCode: string | null;
  /** #83: soft-removed by the user; renders a trace chip with no open/play entry. */
  removed?: boolean;
  /**
   * Session rows only: confirmed upload occurrence that can be collected (#74);
   * null for older / JSON attachments, absent on other rows.
   */
  provenanceId?: string | null;
  /** Enriched from legacy meta for session rows if available */
  fileUri?: string | null;
  originalFilename?: string | null;
}

export interface AssistantRunTraceThinkingItem {
  itemId: string;
  order: number;
  kind: 'thinking';
  text: string;
}

export type AssistantToolLifecycle = 'started' | 'succeeded' | 'failed' | 'incomplete';

export interface AssistantRunTraceToolItem {
  itemId: string;
  order: number;
  kind: 'tool';
  callId: string;
  lifecycle: AssistantToolLifecycle;
  toolName: string;
  argumentPreview?: string | null;
  resultSummary?: string | null;
  errorSummary?: string | null;
  durationMs?: number | null;
}

export type AssistantRunTraceItem = AssistantRunTraceThinkingItem | AssistantRunTraceToolItem;

/**
 * CP-C `send_voice_msg` failed-synthesis outcome (backend Plan REVISE-7 §5.3).
 * `errorCode` is an opaque bounded safe token — never tool content/style or
 * provider prose; the UI owns the copy around it.
 */
export interface VoiceToolError {
  position: number;
  errorCode: string;
}

export type AssistantRunTraceProjection =
  | {
      version: 1;
      availability: 'available';
      items: AssistantRunTraceItem[];
      truncated?: boolean;
    }
  | {
      version: 1;
      availability: 'legacy_unavailable';
      reason: 'ordering_unavailable';
    };

export interface MessageRow {
  id: number;
  role: MessageRole;
  content: string;
  reasoning_content: string | null;
  /** Additive backend field; normalized fail-closed at the API boundary. */
  assistant_run_trace?: unknown;
  /** B5 additive voice projection; normalized fail-closed at the API boundary. */
  voice?: unknown;
  /** CP-C additive failed-synthesis projection; fail-closed at the API boundary. */
  voice_tool_errors?: unknown;
  /**
   * A+ additive ordinary-send correlation; normalized fail-closed at the API
   * boundary (absent / null / malformed never participate in the handoff).
   */
  client_turn_id?: unknown;
  platform: string | null;
  model_version: string | null;
  token_count: number | null;
  index_in_session: number;
  attachment_ids: number[];
  /** User input attachments only (#84); normalized fail-closed. */
  attachments?: unknown;
  attachments_meta: AttachmentMeta[] | null;
  /** #84 presentation gate items; normalized fail-closed at the API boundary. */
  presentations?: unknown;
  /** #130 CP2 assistant roll results; normalized fail-closed at the API boundary. */
  inline_rolls?: unknown;
  /** #176 inline `<speak>` attempts; normalized fail-closed at the API boundary. */
  inline_speaks?: unknown;
  /** #176 deferred delivery of a user row; unknown values are contract errors. */
  delivery_state?: unknown;
  created_at: string;
}

export interface MessagePageEnvelope {
  messages: MessageRow[];
  total_count: number;
  has_more: boolean;
}

export interface InitEnvelope {
  msg: string;
  data: {
    /** Canonical identity of the created Conversation (P1A-B0, frozen 2026-09-02). */
    conversation_id: number;
    /** Deprecated V3 compatibility alias == conversation_id. V4 must not read it. */
    session_id?: number;
    session_name: string;
  };
}

// ── Feature domain models (normalized at the feature boundary) ────────────

/** Project sentinel `0` normalized to `null` (Drift); row itself untouched. */
export interface ConversationSummary {
  id: number;
  name: string;
  createdAt: string;
  projectId: number | null;
  projectName: string | null;
  agentType: string;
  agentPresetId: number | null;
  lastMessageAt: string | null;
  /** Canonical thinking level ('' or null => 'auto' at request time, §5.1). */
  thinkingLevel: string | null;
  /** Backend row value only; P1D dispatch is owned by the local g045 Conversation preference. */
  memoryInjectionEnabled: boolean | null;
  /** Gate 0 required boolean Prime Conversation flag */
  isPrime: boolean;
  tags: string[];
  sessionPrompt: string;
  /** #122 latest session_prompt revision (detail endpoint only). */
  sessionPromptRevision?: SessionPromptRevisionView | null;
  /** #122 current pending session reload reservation (detail endpoint only). */
  sessionReload?: SessionReloadView | null;
  /** #164 persisted latest turn telemetry snapshot (detail endpoint only). */
  lastTurnTelemetry?: RuntimeTelemetry | null;
}

/** `inline_state` (#176): the backend's word on what this conversation may do now. */
export interface InlineStateView {
  block: ConversationBlockView | null;
  pendingQueueCount: number;
  backendTurnRunning: boolean;
  runtimeRecoveryPending: boolean;
  pins: ConversationPinView[];
  timers: ConversationTimerView[];
  failedTimers: FailedTimerView[];
}

/** Detail endpoint row: only this one carries `inline_state`; list rows never do. */
export interface ConversationDetail extends ConversationSummary {
  inlineState: InlineStateView;
}

/** Latest revision of Conversation.session_prompt (#122). */
export interface SessionPromptRevisionView {
  id: number;
  modifiedBy: string;
  modifiedAt: string;
  before: string;
}

/** Pending or historical session reload reservation (#122). */
export interface SessionReloadView {
  id: number;
  version: number;
  status: string;
  reason: string | null;
  requestedBy: string;
  requestedAt: string;
  createdAt: string;
  cancelledAt: string | null;
  consumedAt: string | null;
  consumedPath: string | null;
  oldGeneration: number | null;
  newGeneration: number | null;
  instructionsChanged: boolean | null;
  lastFailureCode: string | null;
  lastFailedAt: string | null;
}

/** One pending conversation timer (`inline_state.timers[]`). */
export interface ConversationTimerView {
  id: number;
  title: string;
  fireAt: string;
  createdAt: string;
}

/** `inline_state.block`: the conversation is blocked until `unblockAt`. */
export interface ConversationBlockView {
  unblockAt: string;
}

/** One timer that failed and has not been dismissed (`inline_state.failed_timers[]`). */
export interface FailedTimerView {
  id: number;
  title: string;
  fireAt: string;
  failedAt: string;
  failureCode: string;
}

/** One conversation sticky note (`inline_state.pins[]`). */
export interface ConversationPinView {
  id: number;
  content: string;
  /** Inline-tag author domain (#176), not `MessageRole`. */
  author: 'human' | 'ai';
  color: PinColor;
  createdAt: string;
}

/** #176: `unrendered` is derived by the backend (closed and speakable, never synthesized). */
export type InlineSpeakStatus = 'rendered' | 'failed' | 'retrying' | 'unrendered';

/** State of one closed `<speak>` (`inline_speaks[]`), keyed by tag index. */
export interface InlineSpeakAttemptView {
  tagIndex: number;
  status: InlineSpeakStatus;
  /** Set for `failed` only. */
  errorCode: string | null;
  retryable: boolean;
}

/** One persisted assistant `<roll>` result (`inline_rolls[]`), keyed by tag index. */
export interface InlineRollView {
  tagIndex: number;
  expression: string;
  dice: number[];
  total: number;
}

/**
 * B5 message-level voice read model: availability and a consultative cache
 * snapshot (validity itself stays backend-owned, D10). `directed` was removed
 * with the CP-B backend read model.
 */
export interface VoiceProjection {
  available: boolean;
  cached: boolean;
}

export interface MessageView {
  id: number;
  role: MessageRole;
  content: string;
  reasoningContent: string | null;
  /** `null` means absent or malformed external trace data. */
  assistantRunTrace?: AssistantRunTraceProjection | null;
  /** `null` means absent, malformed or non-assistant voice data. */
  voice?: VoiceProjection | null;
  /**
   * CP-C durable `send_voice_msg` failures, deduped by position and ordered.
   * Optional so pre-CP-C fixtures keep compiling; the API adapter always
   * emits it (empty array when absent/malformed/non-assistant).
   */
  voiceToolErrors?: VoiceToolError[];
  /**
   * A+ exact ordinary-send correlation; normalization always emits it.
   * `null` means absent, malformed or unbound — only a canonical UUID string
   * can ever match an optimistic row.
   */
  clientTurnId: string | null;
  platform: string | null;
  modelVersion: string | null;
  tokenCount: number | null;
  indexInSession: number;
  attachmentIds: number[];
  attachmentsMeta: AttachmentMeta[] | null;
  /**
   * CP-E canonical attachments projection, user input attachments only (#84).
   * Emitted as array by normalizeMessageRow; optional for pre-CP-E fixture compatibility.
   */
  attachments?: MessageAttachmentView[];
  /**
   * #84 presentation gate items in backend order; each claimed media appears
   * only here. Optional for older fixtures; the API adapter always emits an array.
   */
  presentations?: PresentationView[];
  /** #130 CP2; optional for older fixtures, the API adapter always emits an array. */
  inlineRolls?: InlineRollView[];
  /** #176; optional for older fixtures, the API adapter always emits an array. */
  inlineSpeaks?: InlineSpeakAttemptView[];
  /** #176; optional for older fixtures, the API adapter always emits it. */
  deliveryState?: DeliveryState;
  createdAt: string;
}

/** #176: `queued` waits for delivery, `admitted` was held back and then delivered. */
export type DeliveryState = '' | 'queued' | 'admitted';

/**
 * One brought-back Collection card, whichever speaker brought it (#61 D10):
 * the `card` of a `collection_card` presentation (#84).
 */
export interface CollectionShowCard {
  key: string;
  itemId: number | null;
  itemKind: CollectionKind | null;
  title: string;
  detail: string | null;
  /** Complete snapshotted text; text cards only. */
  text: string | null;
}

/** #84 surfaces the backend gate declares; unknown surfaces are dropped. */
export type PresentationSurface = 'image' | 'voice' | 'collection_card';

/** One `presentations[]` item: what the gate decided this message shows. */
export interface PresentationView {
  /** `assistant_artifact:${id}` or `user_collection_show:${id}` */
  key: string;
  surface: PresentationSurface;
  owner: string;
  position: number;
  label: string;
  /** Non-null only for `collection_card`. */
  card: CollectionShowCard | null;
  /** Claimed ready media; required for image/voice, optional for cards. */
  media: MessageAttachmentView | null;
  /** Alicia may collect this item (#74); absent (older fixtures) means false. */
  collectible?: boolean;
  /**
   * #130: a `voice` produced by the reply's inline `<speak>` names that tag's
   * index (the backend `tag_index`); null / absent for `send_voice_msg` and
   * every other surface.
   */
  inlineTagIndex?: number | null;
}

export interface MessagePage {
  messages: MessageView[];
  totalCount: number;
  hasMore: boolean;
  /** Offset this page was requested with (needed for the offset invariant). */
  offset: number;
}

export interface CreateConversationInput {
  name?: string;
  presetId: number;
  projectId: number;
  /** g045 extension list; omitted for non-g045 presets. */
  frozenProjectIds?: number[];
  /** #96: omitted / empty means no tags (the backend never inherits project tags). */
  tags?: string[];
  sessionPrompt?: string;
}

/** #96 minimal edit entry: both fields are replaced as a whole. */
export interface ConversationSettingsInput {
  tags: string[];
  sessionPrompt: string;
}

/** #128 one theater document row (body is never returned). */
export interface TheaterDocumentView {
  id: number;
  filename: string;
  charCount: number;
  /** Append order (max+1 at upload); deletes do not renumber. */
  position: number;
  createdAt: string;
}

/** #128 full theater-document state; every write returns it whole. */
export interface TheaterDocumentsState {
  documents: TheaterDocumentView[];
  totalChars: number;
  limit: number;
  /** Backend is_sealed(conversation): documents are read only when true. */
  injected: boolean;
}

export interface CreateConversationResult {
  /** Canonical Conversation identity returned by init (required; no inference). */
  conversationId: number;
  sessionName: string;
}
