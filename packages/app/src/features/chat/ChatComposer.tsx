import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { Dices, FilePlus2, Mic, MicOff, PackageOpen, Paperclip, Send, Snowflake, Square, X } from 'lucide-react';
import { ThemeSlotIcon } from '../../themes/ThemeSlotIcon';
import { ComposerSplitTrigger, type ComposerSecondaryItem } from './ComposerSplitTrigger';
import { useComposerPlaceholder } from './composerPlaceholder';
import type {
  ChatTurnInput,
  ConversationDispatchSettings,
  RuntimeStatus,
  TurnAcceptance,
} from './runtime/types';
import { loadConversationDraft, saveConversationDraft } from './runtime/storage';
import { ComposeAttachmentList } from './attachments/ComposeAttachmentList';
import { ComposeCollectionCards } from './attachments/ComposeCollectionCards';
import type { ComposeCollectionApi } from './attachments/useComposeCollectionCards';
import type { ComposeAttachmentApi } from './attachments/useComposeAttachments';
import type { ComposeAttachmentEntry } from './attachments/types';
import { UserAttachmentManager } from './attachments/UserAttachmentManager';
import type { UserAttachmentManagerApi } from './attachments/useUserAttachmentManager';
import { AudioComposeBar } from './audio/AudioComposeBar';
import type { AudioRecorderApi } from './audio/useAudioRecorder';
import type { AudioTargetGate } from './audio/audioTarget';
import { audioTargetUnsupportedText } from './audio/audioTarget';
import type { RecordingSubmitLock } from './audio/useRecordingSubmitLock';
import { MAX_AUDIO_BYTES } from './audio/types';
import { audioUploadErrorMessage } from './attachments/api';
import { useProjectTree } from './control/queries';
import type { ProjectTreeEntry } from './control/types';
import {
  cleanProjectRefsForSend,
  extractCurrentAtQuery,
  extractProjectRefs,
  insertProjectRefToken,
  isInsertablePath,
} from './project/paths';
import { ToyDrawer } from './inlineTags/ToyDrawer';
import type { ComposerToysApi } from './inlineTags/useComposerToys';
import type { PendingDiceState } from './inlineTags/diceTypes';
import type { DraftPin } from './inlineTags/pinColors';

export interface ChatComposerProps {
  conversationId: number;
  status: RuntimeStatus;
  /** Nothing can be sent: a local operation (R1-01), or the send gate is closed (#176). */
  busy: boolean;
  /** Null while model/endpoint cannot be resolved; every chat/audio POST is blocked. */
  dispatchSettings: ConversationDispatchSettings | null;
  targetNotice: string | null;
  projectId: number | null;
  pendingProjectInsert: {
    key: number;
    path: string;
    conversationId: number;
    projectId: number;
  } | null;
  onProjectInsertConsumed: () => void;
  onSend: (turn: ChatTurnInput) => Promise<TurnAcceptance>;
  onStop: () => void;
  editingTarget: { id: number; content: string } | null;
  onCancelEdit: () => void;
  onConfirmEdit: (newContent: string) => Promise<TurnAcceptance>;
  /** P1C compose attachment lifecycle (Task 2). */
  compose: ComposeAttachmentApi;
  /** P1C narrow user-attachment manager (Task 2.5). */
  attachmentManager: UserAttachmentManagerApi;
  /** P1C recorder lifecycle (Task 3). */
  recorder: AudioRecorderApi;
  /** P1C automatic audio target gate (Task 3.2). */
  audioGate: AudioTargetGate;
  /** #176: taken here for one recording submission; the page only reads it. */
  recordingLock: RecordingSubmitLock;
  /** Re-reads the conversation state right before an uploaded recording is sent. */
  onConfirmRecordingDispatch: () => Promise<'open' | 'closed' | 'stale'>;
  /** Unpersisted failure recovery payload dispatched by useChatRuntime. */
  restoredTurn?: {
    token: number;
    conversationId: number;
    text: string;
    attachmentIds: number[];
    /** #61 brought-back cards of the failed turn, in their original order. */
    collectionItemIds?: number[];
  } | null;
  /** #61 brought-back Collection cards; absent where the page offers none. */
  collection?: ComposeCollectionApi;
  /**
   * #130 CP4 (D-E): sends are being staged (block / held-back rows), and a
   * staged send can only be text — uploads, recording, sending a recording
   * and edits are disabled; an existing clip or attachment is kept
   * for after the staging ends.
   */
  textOnly?: boolean;
  /** #176: requests that rewrite a turn are closed; an open edit keeps its text. */
  rewriteLocked?: boolean;
  /** #176: STOP for a turn the backend runs on its own; a local run has its own. */
  backgroundStop?: { pending: boolean; onStop: () => void } | null;
  /** Plan 2026-11-14: interactive dice tray & draft sticky notes owner. */
  toys?: ComposerToysApi;
}

function flattenProjectFiles(entries: readonly ProjectTreeEntry[]): string[] {
  const paths: string[] = [];
  const visit = (items: readonly ProjectTreeEntry[]) => {
    for (const item of items) {
      if (item.type === 'file') paths.push(item.path);
      else if (item.entries) visit(item.entries);
    }
  };
  visit(entries);
  return paths;
}

export function ChatComposer({
  conversationId,
  status,
  busy,
  dispatchSettings,
  targetNotice,
  projectId,
  pendingProjectInsert,
  onProjectInsertConsumed,
  onSend,
  onStop,
  editingTarget,
  onCancelEdit,
  onConfirmEdit,
  compose,
  attachmentManager,
  recorder,
  audioGate,
  recordingLock,
  onConfirmRecordingDispatch,
  restoredTurn,
  collection,
  textOnly = false,
  rewriteLocked = false,
  backgroundStop = null,
  toys,
}: ChatComposerProps) {
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [composerFocused, setComposerFocused] = useState(false);
  const { effectivePlaceholder } = useComposerPlaceholder({ hydrate: true });
  const [activeSuggestion, setActiveSuggestion] = useState(0);
  const [autocompleteDismissed, setAutocompleteDismissed] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toyToggleRef = useRef<HTMLButtonElement>(null);
  const isComposingRef = useRef(false);
  const stashedSubmissionRef = useRef<{
    conversationId: number;
    text: string;
    entries: ComposeAttachmentEntry[];
    pendingDice: PendingDiceState | null;
    draftPins: DraftPin[];
  } | null>(null);
  /** #192: a send was attempted while no dispatch target was selected. */
  const [targetPrompted, setTargetPrompted] = useState(false);
  const targetMissing = dispatchSettings === null;
  useEffect(() => {
    if (!targetMissing) setTargetPrompted(false);
  }, [targetMissing]);
  /** Why `clip` could not be sent; gone with the clip. */
  const [clipError, setClipError] = useState<{ clip: Blob; message: string } | null>(null);
  const appliedRestoredTokenRef = useRef<number | null>(null);
  const composeRef = useRef(compose);
  composeRef.current = compose;
  const collectionRef = useRef(collection);
  collectionRef.current = collection;
  const toysRef = useRef(toys);
  toysRef.current = toys;
  const collectionCards = collection?.cards ?? [];
  const hasRejectedCollectionCard = collectionCards.some((card) => card.status === 'rejected');
  // A recording and brought-back cards never share a turn.
  const collectionBlockedByAudio = collectionCards.length > 0 && recorder.status === 'recorded';

  const atQuery =
    editingTarget || autocompleteDismissed ? null : extractCurrentAtQuery(text, caret);
  const projectTree = useProjectTree(atQuery !== null ? projectId : null);
  const projectRefs = useMemo(() => extractProjectRefs(text), [text]);
  const existingRefSet = useMemo(() => new Set(projectRefs), [projectRefs]);
  const suggestions = useMemo(() => {
    if (atQuery === null) return [];
    const query = atQuery.toLocaleLowerCase();
    const all = flattenProjectFiles(projectTree.entries).filter((path) =>
      isInsertablePath(path, existingRefSet),
    );
    const starts = all.filter((path) => path.toLocaleLowerCase().startsWith(query));
    const contains = all.filter(
      (path) => !path.toLocaleLowerCase().startsWith(query) && path.toLocaleLowerCase().includes(query),
    );
    return [...starts, ...contains].slice(0, 50);
  }, [atQuery, existingRefSet, projectTree.entries]);

  const runActive =
    status === 'submitting' ||
    status === 'streaming' ||
    status === 'polling' ||
    status === 'stopping';

  // Sendable-attachment fact shared by the ordinary-send gate, the Force
  // Cache entry and the Ctrl+Shift+Enter shortcut. Same round, same fact:
  // validated positive compose IDs + a recorded audio clip. Recorded audio
  // becomes one of those IDs on dispatch.
  const hasRecordedAudio = recorder.status === 'recorded' && recorder.blob !== null;
  const hasSendableAttachments = compose.getSuccessfulIds().length > 0 || hasRecordedAudio;
  const hasPendingDice = Boolean(toys?.pendingDice);
  const draftPinsCount = toys?.draftPins.length ?? 0;
  const hasUncommittedPinText = Boolean(toys && toys.drawerOpen && toys.activeTab === 'pin' && toys.pinEditor.body.trim().length > 0);
  const hasSendableToys = hasPendingDice || draftPinsCount > 0 || hasUncommittedPinText;
  const toyDisabled =
    busy ||
    runActive ||
    textOnly ||
    recordingLock.pending ||
    attachmentManager.deletePending ||
    Boolean(editingTarget);
  // #130 CP4: while staging only plain text can go out (D-E).
  const stagingBlocksSend = textOnly && (Boolean(editingTarget) || hasSendableAttachments || hasSendableToys);
  const stagingBlockedReason = !textOnly
    ? null
    : editingTarget
      ? '禁言或暂存期间无法编辑或重新生成消息'
      : hasSendableToys && !hasSendableAttachments
        ? '暂存期间只能发送文字：待发骰子与便利贴会保留，等禁言结束后再发送'
        : hasSendableToys
          ? '暂存期间只能发送文字：待发玩具与附件会保留，等禁言结束后再发送'
          : '暂存期间只能发送文字：录音与附件会保留，等暂存发出后再发送';

  const editBlocked = Boolean(editingTarget) && rewriteLocked;

  // Auto-collapse drawer when editing or staging禁言 activates, preserving armed drafts
  useEffect(() => {
    if (toyDisabled && toysRef.current?.drawerOpen) {
      toysRef.current.setDrawerOpen(false);
    }
  }, [toyDisabled]);

  // Audio target availability for the mic button.
  const audioSupported = audioGate.state === 'supported';
  const audioLoading = audioGate.state === 'loading';
  const audioTargetText =
    audioGate.state === 'unsupported' ? audioTargetUnsupportedText(audioGate.reason) : null;

  // Route switch: clear recorder and reset target-dependent error state.
  // Compose entries are cleared by useComposeAttachments(conversationId)'s
  // own effect; the recorder has no conversationKey, so cancel explicitly.
  useEffect(() => {
    recorder.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Load draft or populate edit target
  useEffect(() => {
    if (editingTarget) {
      setText(editingTarget.content);
      setCaret(editingTarget.content.length);
      textareaRef.current?.focus();
    } else {
      const saved = loadConversationDraft(conversationId);
      setText(saved);
      setCaret(saved.length);
    }
    setActiveSuggestion(0);
    setAutocompleteDismissed(false);
  }, [conversationId, editingTarget]);

  // Restore text and compose attachments if an ordinary turn failed without persistence
  useEffect(() => {
    if (!restoredTurn) return;
    if (appliedRestoredTokenRef.current === restoredTurn.token) return;
    if (restoredTurn.conversationId === conversationId) {
      appliedRestoredTokenRef.current = restoredTurn.token;
      const stashed =
        stashedSubmissionRef.current && stashedSubmissionRef.current.conversationId === conversationId
          ? stashedSubmissionRef.current
          : null;
      const textToRestore = stashed ? stashed.text : restoredTurn.text;
      setText((prev) => {
        const nextText = prev.trim()
          ? textToRestore
            ? `${textToRestore}\n\n${prev}`
            : prev
          : textToRestore;
        saveConversationDraft(conversationId, nextText);
        return nextText;
      });
      if (stashed) {
        composeRef.current.restoreEntries(stashed.entries);
        toysRef.current?.restoreToys(stashed.pendingDice, stashed.draftPins);
      }
      if (restoredTurn.collectionItemIds && restoredTurn.collectionItemIds.length > 0) {
        collectionRef.current?.addCards(restoredTurn.collectionItemIds, { restore: true });
      }
    }
    stashedSubmissionRef.current = null;
  }, [restoredTurn, conversationId]);

  const composerExpanded = composerFocused || text.length > 0 || Boolean(editingTarget);

  const adjustTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!composerExpanded || text.length === 0) {
      el.style.height = '26px';
      return;
    }
    el.style.height = '0px';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 26), 200)}px`;
  }, [composerExpanded, text]);

  useEffect(() => {
    adjustTextareaHeight();
  }, [adjustTextareaHeight]);

  const refreshAttachments = attachmentManager.refresh;
  useEffect(() => {
    void refreshAttachments();
  }, [conversationId, refreshAttachments]);

  const handleChange = (val: string) => {
    setText(val);
    if (!editingTarget) saveConversationDraft(conversationId, val);
  };

  useEffect(() => {
    // Frozen while a recording is on its way; inserted when that is over.
    if (!pendingProjectInsert || recordingLock.pending) return;
    if (
      pendingProjectInsert.conversationId !== conversationId ||
      pendingProjectInsert.projectId !== projectId ||
      existingRefSet.has(pendingProjectInsert.path)
    ) {
      onProjectInsertConsumed();
      return;
    }
    const inserted = insertProjectRefToken(text, caret, pendingProjectInsert.path);
    if (inserted.text !== text) {
      handleChange(inserted.text);
      setCaret(inserted.caret);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(inserted.caret, inserted.caret);
      });
    }
    onProjectInsertConsumed();
    // A keyed drawer command is consumed exactly once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingProjectInsert?.key, recordingLock.pending]);

  /**
   * Uploads the clip into the attachment strip, where it stays as an ordinary
   * attachment whatever happens next. `null` = it did not get there.
   */
  const uploadRecording = async (clip: Blob, mimeType: string): Promise<ComposeAttachmentEntry | null> => {
    const batch = await compose.addFiles([new File([clip], `recording-${Date.now()}.webm`, { type: mimeType })]);
    if (batch.kind === 'stale') return null;
    const [voice] = batch.succeeded;
    if (voice) {
      recorder.cancel();
      return voice;
    }
    for (const { clientId } of batch.failed) compose.removeEntry(clientId);
    const diagnostics = batch.failed[0]?.diagnostics ?? [];
    setClipError({
      clip,
      message: audioUploadErrorMessage({ body: { results: [{ diagnostics }] }, message: diagnostics[0]?.message ?? '语音上传失败' }),
    });
    return null;
  };

  const handleSubmit = async (forceRequested = false) => {
    if (busy || runActive || recordingLock.isPending()) return;
    if (dispatchSettings === null) {
      setTargetPrompted(true);
      return;
    }
    if (stagingBlocksSend || editBlocked) return;
    // The ref-backed delete guard closes the same-tick Delete → Send race;
    // state-backed disabling remains the presentation projection.
    if (compose.anyUploading || attachmentManager.isDeletePending()) return;
    const trimmed = text.trim();
    const submittedText = cleanProjectRefsForSend(trimmed);

    // Edit is deliberately text-only: newly composed IDs and recorded media
    // remain untouched for the next ordinary turn. Historical edits never
    // carry force rebuild.
    if (editingTarget) {
      if (!trimmed) return;
      const outcome = await onConfirmEdit(submittedText);
      if (outcome === 'accepted') setText('');
      return;
    }

    const currentAttachmentIds = compose.getSuccessfulIds();
    const collectionItemIds = collection?.getItemIds() ?? [];
    if (
      !trimmed &&
      currentAttachmentIds.length === 0 &&
      !hasRecordedAudio &&
      collectionItemIds.length === 0 &&
      !hasSendableToys
    ) {
      return;
    }
    // A rejected card stays until the user removes it; audio turns carry no cards.
    if (hasRejectedCollectionCard || (hasRecordedAudio && collectionItemIds.length > 0)) return;

    const preparedToys = toys ? toys.prepareSubmission(submittedText) : null;
    if (preparedToys && !preparedToys.ok) {
      // Blocked by unsafe literal `</pin>` inside uncommitted draft pin; let user fix it in drawer.
      toys?.commitPinEditor();
      return;
    }
    const toySnapshot = preparedToys?.ok ? preparedToys.snapshot : null;
    const finalContent = toySnapshot ? toySnapshot.assembledText : submittedText;
    if (!finalContent && currentAttachmentIds.length === 0 && !hasRecordedAudio && collectionItemIds.length === 0) {
      return;
    }

    // Explicit Force Cache without sendable attachments degrades to an
    // ordinary send — a forced empty request is never manufactured. Edit
    // mode above already exits without force.
    const forceCacheRebuild = forceRequested && hasSendableAttachments;
    const stagedBeforeCount = toys?.getStagedCounter() ?? 0;

    const dispatch = (entries: ComposeAttachmentEntry[]) => {
      const attachmentIds = entries.map((entry) => entry.attachmentId as number);
      return onSend({
        content: finalContent,
        pendingAttachments: attachmentIds.length > 0 ? attachmentIds : undefined,
        collectionItems: collectionItemIds.length > 0 ? collectionItemIds : undefined,
        forceCacheRebuild: forceCacheRebuild || undefined,
        dispatchSettings,
      });
    };

    let sentEntries = compose.getSuccessfulEntries();
    let outcome: TurnAcceptance;
    if (hasRecordedAudio) {
      const clip = recorder.blob as Blob;
      // An unsupported target blocks the upload without deleting the recording.
      if (audioGate.state !== 'supported' || !recorder.mimeType) return;
      if (clip.size === 0 || clip.size > MAX_AUDIO_BYTES) {
        setClipError({ clip, message: clip.size === 0 ? '录音内容为空，请重试' : '语音超过 10 MiB 上限' });
        return;
      }
      const token = recordingLock.acquire();
      if (token === null) return;
      setClipError(null);
      try {
        const voice = await uploadRecording(clip, recorder.mimeType);
        if (voice === null || (await onConfirmRecordingDispatch()) !== 'open') return;
        sentEntries = [
          ...compose.getSuccessfulEntries().filter((entry) => entry.clientId !== voice.clientId),
          voice,
        ];
        // The runtime refuses a send while the lock is held and takes its own
        // lock synchronously: nothing may come between these two lines.
        recordingLock.release(token);
        outcome = await dispatch(sentEntries);
      } finally {
        recordingLock.release(token);
      }
    } else {
      outcome = await dispatch(sentEntries);
    }

    if (outcome === 'accepted') {
      stashedSubmissionRef.current = {
        conversationId,
        text: trimmed,
        entries: sentEntries,
        pendingDice: toySnapshot?.pendingDice ?? null,
        draftPins: toySnapshot?.draftPins ?? [],
      };
      if (toySnapshot) toys?.completeAcceptedSubmission(toySnapshot, stagedBeforeCount);
      setText('');
      saveConversationDraft(conversationId, '');
      compose.clearCompose();
      collection?.clear();
      void attachmentManager.refresh();
    }
  };

  const selectSuggestion = (path: string) => {
    const start = text.slice(0, caret).lastIndexOf('@');
    if (start < 0) return;
    const token = `@[${path}] `;
    const next = text.slice(0, start) + token + text.slice(caret);
    const nextCaret = start + token.length;
    handleChange(next);
    setCaret(nextCaret);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const removeProjectRef = (path: string) => {
    const token = `@[${path}]`;
    const index = text.indexOf(token);
    if (index < 0) return;
    const next = text.slice(0, index) + text.slice(index + token.length).replace(/^ /, '');
    handleChange(next);
    setCaret(Math.min(caret, next.length));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // IME composition guard: Enter during IME should not submit/select (§6.6).
    if (e.nativeEvent.isComposing || isComposingRef.current || e.key === 'Process') return;

    if (atQuery !== null && suggestions.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        setActiveSuggestion((current) => (current + delta + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        selectSuggestion(suggestions[activeSuggestion] ?? suggestions[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAutocompleteDismissed(true);
        return;
      }
    }

    if (e.key === 'Enter' && e.ctrlKey && e.shiftKey) {
      // Restored V3 Force Cache Send: explicit ice entry. Degrades to an
      // ordinary send without sendable attachments (handled inside
      // handleSubmit); every existing send guard (busy/runActive/uploading/
      // target/delete-pending) still applies. IME composing is already
      // guarded above; edit mode is text-only and never forces.
      e.preventDefault();
      void handleSubmit(true);
      return;
    }

    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const attachmentInputDisabled =
    busy || runActive || textOnly || recordingLock.pending || attachmentManager.deletePending;

  const pickFiles = (input: HTMLInputElement | null, files: FileList | null) => {
    // FileList is live in real browsers: copy it before resetting the input,
    // otherwise clearing value can erase the selection before upload starts.
    const selectedFiles = files ? Array.from(files) : [];
    if (input) input.value = '';
    if (!attachmentInputDisabled && selectedFiles.length > 0) {
      void compose.addFiles(selectedFiles);
    }
  };

  const handleFileDragOver = (event: DragEvent<HTMLElement>) => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  };

  const handleFileDrop = (event: DragEvent<HTMLElement>) => {
    const selectedFiles = Array.from(event.dataTransfer.files ?? []);
    const isFileDrop =
      selectedFiles.length > 0 || event.dataTransfer.types.includes('Files');
    if (!isFileDrop) return;

    event.preventDefault();
    if (!attachmentInputDisabled && selectedFiles.length > 0) {
      void compose.addFiles(selectedFiles);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (editingTarget || attachmentInputDisabled) return;
    const data = event.clipboardData;
    if (!data) return;

    const pastedImages: File[] = [];
    const seen = new Set<string>();
    const pushImage = (file: File | null) => {
      if (!file || !file.type.startsWith('image/')) return;
      const ext = file.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
      const named =
        file.name && file.name.trim().length > 0
          ? file
          : new File([file], `pasted-image-${Date.now()}-${pastedImages.length + 1}.${ext}`, {
              type: file.type,
              lastModified: file.lastModified || Date.now(),
            });
      const key = `${named.name}:${named.size}:${named.type}`;
      if (seen.has(key)) return;
      seen.add(key);
      pastedImages.push(named);
    };

    if (data.items && data.items.length > 0) {
      for (const item of Array.from(data.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          pushImage(item.getAsFile());
        }
      }
    }
    if (pastedImages.length === 0 && data.files && data.files.length > 0) {
      for (const file of Array.from(data.files)) {
        pushImage(file);
      }
    }

    if (pastedImages.length === 0) return;

    const plainText = data.getData('text/plain');
    if (!plainText) {
      event.preventDefault();
    }
    void compose.addFiles(pastedImages);
  };

  const recordToggle = () => {
    if (recorder.status === 'recording') {
      recorder.stop();
      return;
    }
    if (audioGate.state !== 'supported') return;
    if (recorder.status === 'idle' || recorder.status === 'error') {
      if (audioGate.state === 'supported') void recorder.start();
    }
  };

  const micDisabled =
    busy ||
    runActive ||
    textOnly ||
    !audioSupported ||
    audioLoading ||
    recorder.status === 'recording';

  const stopButton = runActive ? { pending: status === 'stopping', onStop } : backgroundStop;

  return (
    <footer
      className="app-composer-wrap"
      aria-label="消息输入区域"
      onDragOver={handleFileDragOver}
      onDrop={handleFileDrop}
    >
      {editingTarget ? (
        <div className="app-composer-editbar" role="status">
          <span className="app-composer-editbar-title">正在编辑历史消息 #{editingTarget.id}</span>
          <button
            type="button"
            className="app-btn app-btn-ghost app-btn-xs"
            onClick={onCancelEdit}
            disabled={busy}
            title="取消编辑"
            aria-label="取消编辑"
          >
            <X size={14} aria-hidden="true" />
            取消
          </button>
        </div>
      ) : null}

      {/* P1C: narrow user-uploaded attachment manager */}
      <UserAttachmentManager
        manager={attachmentManager}
        busy={busy || runActive || recordingLock.pending}
        hideWhenEmpty
      />

      {toys ? (
        <ToyDrawer
          open={toys.drawerOpen}
          disabled={toyDisabled}
          activeTab={toys.activeTab}
          onSelectTab={toys.setActiveTab}
          onClose={() => toys.setDrawerOpen(false)}
          physicsDice={toys.physicsDice}
          onSetPhysicsDice={toys.setPhysicsDice}
          onAddDie={toys.addDie}
          onRemoveDie={toys.removeDie}
          onClearDice={toys.clearDice}
          modifier={toys.modifier}
          onChangeModifier={toys.setModifier}
          pinEditor={toys.pinEditor}
          onChangePinEditor={toys.setPinEditor}
          onCommitPinEditor={toys.commitPinEditor}
          onDiscardPinEditor={toys.discardPinEditor}
          draftPins={toys.draftPins}
          toggleButtonRef={toyToggleRef}
          onTrayBoundsChange={toys.setTrayBounds}
        />
      ) : null}

      <div className="app-composer">
        <div className="app-composer-dock">
          <ComposeCollectionCards
            cards={collectionCards}
            overflowed={collection?.overflowed}
            editing={Boolean(editingTarget)}
            disabled={busy || runActive || recordingLock.pending}
            onRemove={(itemId) => collection?.removeCard(itemId)}
          />

          {/* P1C: compose attachment strip (uploading/ok/ok_degraded/failed) */}
        <ComposeAttachmentList
          entries={compose.entries}
          onRemove={compose.removeEntry}
          disabled={busy || runActive || recordingLock.pending}
        />

        {/* P1C: recorder states */}
        <AudioComposeBar
          recorder={recorder}
          busy={
            busy ||
            runActive ||
            !audioSupported ||
            recordingLock.pending ||
            attachmentManager.deletePending
          }
          submitting={recordingLock.pending}
          onSend={recorder.status === 'recorded' ? () => void handleSubmit() : undefined}
          sendBlockedReason={
            textOnly
              ? stagingBlockedReason
              : collectionBlockedByAudio
                ? '录音不能和藏品卡一起发送：移除藏品卡后可发语音，取消录音后可发藏品卡。'
                : null
          }
        />
        {clipError !== null && clipError.clip === recorder.blob ? (
          <div className="app-audio-target-note" role="alert">
            {clipError.message}
          </div>
        ) : null}

        {audioGate.state === 'unsupported' && recorder.status !== 'error' ? (
          <div className="app-audio-target-note" role="status">
            <MicOff size={11} aria-hidden="true" />
            <span>{audioTargetText}</span>
          </div>
        ) : null}

        {projectRefs.length > 0 ? (
          <div className="app-project-ref-chips" aria-label="已引用项目文件">
            {projectRefs.map((path) => (
              <span key={path} className="app-project-ref-chip">
                <span>{path}</span>
                <button
                  type="button"
                  onClick={() => removeProjectRef(path)}
                  disabled={busy || runActive || recordingLock.pending}
                  aria-label={`移除文件引用 ${path}`}
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {toys && !toys.drawerOpen && toys.pendingDice ? (
          <div className={`app-toy-pending-bar${toyDisabled ? ' app-toy-pending-bar--muted' : ''}`}>
            <button
              type="button"
              className="app-toy-pending-badge"
              disabled={toyDisabled}
              onClick={() => {
                toys.setActiveTab('dice');
                toys.setDrawerOpen(true);
              }}
              title={toyDisabled ? '当前模式不会随本条发出' : '点击打开骰盘调整待发骰子'}
            >
              <Dices size={13} aria-hidden="true" />
              <span>已备 {toys.pendingDice.expr}</span>
              {toyDisabled ? <em className="app-toy-pending-note">（当前模式不随本条发送）</em> : null}
            </button>
            <button
              type="button"
              className="app-toy-pending-clear"
              aria-label="清空待发骰子"
              title="清空待发骰子"
              disabled={busy || runActive || recordingLock.pending}
              onClick={() => toys.clearDice()}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        ) : null}

          {dispatchSettings === null ? (
            <span
              key={targetPrompted ? 'prompted' : 'idle'}
              className={targetPrompted ? 'app-error-hint' : 'app-audio-target-note'}
              role={targetPrompted ? 'alert' : 'status'}
            >
              {targetPrompted ? '消息未发送：' : ''}
              {targetNotice ?? '当前模型或端点尚未就绪'}
            </span>
          ) : null}
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => pickFiles(imageInputRef.current, e.target.files)}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => pickFiles(fileInputRef.current, e.target.files)}
        />

        <div
          className="app-composer-line"
          data-composer-state={composerExpanded ? 'expanded' : 'resting'}
          onFocus={() => setComposerFocused(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setComposerFocused(false);
            }
          }}
        >
          <ComposerSplitTrigger
            side="left"
            primaryButtonRef={toyToggleRef}
            primaryAriaLabel="选择图片附件"
            primaryTitle="单击上传图片 · 长按上滑或右键展开文件与游乐抽屉"
            primaryDisabled={attachmentInputDisabled}
            primaryBadge={toys?.totalPendingToyCount}
            primaryIcon={
              <ThemeSlotIcon
                slot="attach"
                size={16}
                fallback={<Paperclip size={16} aria-hidden="true" />}
              />
            }
            onPrimaryClick={() => imageInputRef.current?.click()}
            menuAriaLabel="附件与工具菜单"
            caretAriaLabel="展开更多附件与游乐抽屉"
            items={(() => {
              const list: ComposerSecondaryItem[] = [
                {
                  id: 'file',
                  label: '选择文件',
                  ariaLabel: '选择文件附件',
                  title: '选择文件附件',
                  icon: <FilePlus2 size={14} />,
                  disabled: attachmentInputDisabled,
                  onSelect: () => fileInputRef.current?.click(),
                },
              ];
              if (toys) {
                list.push({
                  id: 'toys',
                  label: '游乐小抽屉',
                  ariaLabel: '游乐小抽屉',
                  title: editingTarget
                    ? '编辑历史消息期间不可使用游乐小抽屉'
                    : textOnly
                      ? '禁言或暂存期间仅可发送纯文字'
                      : '游乐小抽屉（骰盘 / 便利贴）',
                  icon: <PackageOpen size={14} />,
                  badge: toys.totalPendingToyCount,
                  disabled: toyDisabled,
                  active: toys.drawerOpen,
                  onSelect: () => toys.setDrawerOpen((v) => !v),
                });
              }
              return list;
            })()}
          />

          <div className="app-composer-input-wrap">
            <textarea
              ref={textareaRef}
              className="app-composer-input"
              value={text}
              onChange={(e) => {
                handleChange(e.target.value);
                setCaret(e.target.selectionStart);
                setAutocompleteDismissed(false);
              }}
              onClick={(e) => {
                setCaret(e.currentTarget.selectionStart);
                setAutocompleteDismissed(false);
              }}
              onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                setCaret(e.currentTarget.selectionStart);
              }}
              placeholder={editingTarget ? '修改消息内容…' : effectivePlaceholder}
              rows={1}
              disabled={status === 'stopping' || recordingLock.pending}
              aria-label="消息输入框"
              aria-autocomplete="list"
              aria-controls={atQuery !== null ? 'app-project-ref-options' : undefined}
              aria-expanded={atQuery !== null && suggestions.length > 0}
            />
            {atQuery !== null ? (
              <div id="app-project-ref-options" className="app-project-ref-options" role="listbox" aria-label="项目文件建议">
                {projectTree.rootPending ? (
                  <span className="app-muted">正在读取项目文件…</span>
                ) : projectTree.rootError ? (
                  <button type="button" className="app-link-btn" onClick={() => void projectTree.refetchRoot()}>
                    项目文件读取失败，重试
                  </button>
                ) : suggestions.length === 0 ? (
                  <span className="app-muted">没有匹配的工作目录文件</span>
                ) : (
                  suggestions.map((path, index) => (
                    <button
                      type="button"
                      role="option"
                      aria-selected={index === activeSuggestion}
                      className={index === activeSuggestion ? 'is-active' : ''}
                      key={path}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => selectSuggestion(path)}
                    >
                      {path}
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>

          <ComposerSplitTrigger
            side="right"
            overrideButton={
              stopButton
                ? {
                    className: 'app-btn app-btn-danger app-btn-sm app-composer-stop-btn',
                    ariaLabel: '停止生成',
                    title: stopButton.pending ? '正在停止…' : '停止生成',
                    disabled: stopButton.pending,
                    onClick: stopButton.onStop,
                    content: (
                      <>
                        <ThemeSlotIcon
                          slot="stop"
                          size={13}
                          fallback={<Square size={13} aria-hidden="true" />}
                        />
                        <span>{stopButton.pending ? '…' : '停止'}</span>
                      </>
                    ),
                  }
                : null
            }
            primaryClassName="app-composer-send-btn"
            primaryAriaLabel={editingTarget ? '确认修改并发送' : '发送消息'}
            primaryTitle={
              stagingBlocksSend
                ? (stagingBlockedReason ?? undefined)
                : editBlocked && !busy
                  ? '现在不能编辑或重新生成消息，取消编辑后可发送新消息'
                  : dispatchSettings === null
                    ? (targetNotice ?? '请先选择可用的模型与端点')
                    : compose.anyUploading || recordingLock.pending
                      ? '附件上传中，请稍候'
                      : attachmentManager.deletePending
                        ? '附件删除进行中，请稍候'
                        : !editingTarget && hasRejectedCollectionCard
                          ? '先移除发送失败的藏品卡'
                          : !editingTarget && collectionBlockedByAudio
                            ? '录音不能和藏品卡一起发送'
                            : editingTarget
                              ? '确认修改并发送'
                              : '单击发送 · 长按上滑或右键展开语音与 Force Cache'
            }
            primaryDisabled={
              busy ||
              stagingBlocksSend ||
              editBlocked ||
              compose.anyUploading ||
              attachmentManager.deletePending ||
              recordingLock.pending ||
              (editingTarget
                ? text.trim().length === 0
                : hasRejectedCollectionCard ||
                  collectionBlockedByAudio ||
                  (text.trim().length === 0 &&
                    compose.successfulIds.length === 0 &&
                    collectionCards.length === 0 &&
                    recorder.status !== 'recorded' &&
                    !hasSendableToys))
            }
            primaryIcon={
              <ThemeSlotIcon
                slot="send"
                size={16}
                fallback={<Send size={16} aria-hidden="true" />}
              />
            }
            onPrimaryClick={() => void handleSubmit()}
            menuAriaLabel="发送与语音菜单"
            caretAriaLabel="展开语音输入与 Force Cache"
            items={[
              {
                id: 'voice',
                label: recorder.status === 'recording' ? '停止录音' : '语音输入',
                ariaLabel: recorder.status === 'recording' ? '停止录音' : '开始录音',
                title:
                  recorder.status === 'recording'
                    ? '停止录音'
                    : audioSupported
                      ? '开始录音'
                      : (audioTargetText ?? '当前目标不支持录音'),
                icon:
                  recorder.status === 'recording' ? (
                    <Square size={13} />
                  ) : (
                    <Mic size={14} />
                  ),
                active: recorder.status === 'recording',
                disabled:
                  micDisabled ||
                  recordingLock.pending ||
                  attachmentManager.deletePending,
                onSelect: recordToggle,
              },
              {
                id: 'force-cache',
                label: 'Force Cache 发送',
                ariaLabel: '生成Cache并发送',
                title:
                  editingTarget
                    ? '编辑历史消息期间不可使用 Force Cache'
                    : !hasSendableAttachments
                      ? '需先附带图片/文件或录音后可使用 Force Cache (Ctrl+Shift+Enter)'
                      : '生成Cache并发送 (Ctrl+Shift+Enter)',
                icon: <Snowflake size={14} />,
                disabled:
                  Boolean(editingTarget) ||
                  !hasSendableAttachments ||
                  busy ||
                  textOnly ||
                  dispatchSettings === null ||
                  compose.anyUploading ||
                  attachmentManager.deletePending ||
                  recordingLock.pending,
                onSelect: () => void handleSubmit(true),
              },
            ]}
          />
        </div>
      </div>
    </footer>
  );
}