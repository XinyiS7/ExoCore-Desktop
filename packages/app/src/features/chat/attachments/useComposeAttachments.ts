import { useCallback, useEffect, useRef, useState } from 'react';
import { AppApiError } from '../api';
import { uploadAttachments } from './api';
import type {
  AttachmentDiagnostic,
  AttachmentUploadOutcome,
  AudioTarget,
  ComposeAttachmentEntry,
  UploadResultItem,
} from './types';

/**
 * P1C Compose Attachment Coordinator (Task 2, §5.3).
 *
 * Owns: selected File objects, per-input upload states, successful IDs,
 * upload abort/epoch, preview object URLs, remove-from-turn and route
 * isolation. It deliberately does NOT own the send/stop/reconciliation
 * controller (that stays in the C1B runtime; Task 4 wires the bridge).
 *
 * Race invariants:
 * - results are mapped by validated `input_index`, never by filename or
 *   post-mutation array position;
 * - batch epoch + Conversation id are re-checked before any UI write;
 * - a removed entry can never be resurrected by a late callback;
 * - route departure aborts in-flight uploads, clears entries, revokes
 *   previews and ignores late responses.
 */

function imagePreviewFor(file: File): string | null {
  if (!file.type.startsWith('image/')) return null;
  try {
    return URL.createObjectURL(file);
  } catch {
    return null;
  }
}

function revokePreview(entry: ComposeAttachmentEntry): void {
  if (entry.preview) {
    try {
      URL.revokeObjectURL(entry.preview);
    } catch {
      /* ignore revoke failures */
    }
  }
}

/** One upload batch: stable client ids in exact input order. */
interface ActiveBatch {
  epoch: number;
  controller: AbortController;
  clientIds: number[];
}

let nextClientId = 1;

/** What one `addFiles` call came to. */
export type UploadBatchResult =
  /** The conversation was left or the strip was cleared meanwhile. */
  | { kind: 'stale' }
  | {
      kind: 'settled';
      /** Still owned by the composer, in input order. */
      succeeded: ComposeAttachmentEntry[];
      failed: { clientId: number; diagnostics: AttachmentDiagnostic[] }[];
    };

type SettledUpload = Pick<ComposeAttachmentEntry, 'status' | 'attachmentId' | 'diagnostics'>;

function failedUpload(stage: string, code: string, message: string): SettledUpload {
  return { status: 'failed', attachmentId: null, diagnostics: [{ stage, code, level: 'error', message }] };
}

/** Maps the wire results to the inputs of the batch, by `input_index`. */
function readUploadResults(results: UploadResultItem[] | undefined, batchSize: number): SettledUpload[] {
  const byIndex = new Map<number, UploadResultItem>();
  if (Array.isArray(results)) {
    for (const item of results as (UploadResultItem | null)[]) {
      const index = item?.input_index;
      if (item && Number.isInteger(index) && (index as number) >= 0 && (index as number) < batchSize) {
        byIndex.set(index as number, item);
      }
    }
  }
  // Every input must have exactly one in-range owner: a duplicate, missing,
  // extra or malformed one invalidates the batch before anything is sendable.
  if (byIndex.size !== batchSize || results?.length !== batchSize) {
    return Array.from({ length: batchSize }, () =>
      failedUpload('contract', 'results_ownership_invalid', '上传结果归属异常，请重试'),
    );
  }
  return Array.from({ length: batchSize }, (_, index) => {
    const item = byIndex.get(index) as UploadResultItem;
    const diagnostics = Array.isArray(item.diagnostics) ? item.diagnostics : [];
    if (item.status === 'ok' || item.status === 'ok_degraded') {
      const id = item.attachment?.id;
      return Number.isInteger(id) && (id as number) > 0
        ? { status: item.status, attachmentId: id as number, diagnostics }
        : failedUpload('contract', 'invalid_attachment_id', '上传成功但返回无效的附件编号');
    }
    return diagnostics.length > 0
      ? { status: 'failed', attachmentId: null, diagnostics }
      : failedUpload('upload', 'upload_failed', '上传失败');
  });
}

export interface ComposeAttachmentApi {
  entries: ComposeAttachmentEntry[];
  /** True while any retained entry is still uploading (blocks turn submit). */
  anyUploading: boolean;
  /** Positive validated IDs eligible for `pending_attachments`. */
  successfulIds: number[];
  /** Same-tick authoritative read (filters IDs purged by a 204 callback). */
  getSuccessfulIds: () => number[];
  /** The entries behind `getSuccessfulIds`, same rule and order. */
  getSuccessfulEntries: () => ComposeAttachmentEntry[];
  /** Count of entries still uploading (for UI copy). */
  uploadingCount: number;
  /** Select new files (image or generic) and start one multipart upload. */
  addFiles: (files: File[]) => Promise<UploadBatchResult>;
  /** Remove from turn; late callbacks can never resurrect it. */
  removeEntry: (clientId: number) => void;
  /** Purge a backend-deleted ID before canonical refresh begins. */
  purgeAttachmentId: (attachmentId: number) => void;
  /** Clear compose state after an accepted ordinary send (Task 4 hook). */
  clearCompose: () => void;
  /** Restore previously uploaded compose entries after an unpersisted failure. */
  restoreEntries: (entries: ComposeAttachmentEntry[]) => void;
}

export function useComposeAttachments(
  conversationId: number,
  uploadTarget: AudioTarget | null = null,
): ComposeAttachmentApi {
  const [entries, setEntries] = useState<ComposeAttachmentEntry[]>([]);
  const epochRef = useRef(0);
  const batchRef = useRef<ActiveBatch | null>(null);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const uploadTargetRef = useRef<AudioTarget | null>(uploadTarget);
  uploadTargetRef.current = uploadTarget;
  const purgedIdsRef = useRef<Set<number>>(new Set());
  const removedClientIdsRef = useRef<Set<number>>(new Set());

  const clearAll = useCallback(() => {
    epochRef.current += 1;
    batchRef.current?.controller.abort();
    batchRef.current = null;
    setEntries((prev) => {
      for (const entry of prev) revokePreview(entry);
      return [];
    });
  }, []);

  // Route switch / unmount: abort in-flight, clear and revoke everything.
  // Old callbacks check epoch + conversationId and become no-ops.
  useEffect(() => {
    epochRef.current += 1; // invalidate any pending batch from a previous route
    purgedIdsRef.current = new Set();
    return () => {
      epochRef.current += 1;
      batchRef.current?.controller.abort();
      batchRef.current = null;
      setEntries((prev) => {
        for (const entry of prev) revokePreview(entry);
        return [];
      });
    };
  }, [conversationId, clearAll]);

  const addFiles = useCallback(
    async (files: File[]): Promise<UploadBatchResult> => {
      if (!files.length) return { kind: 'settled', succeeded: [], failed: [] };
      const convId = conversationIdRef.current;
      if (!Number.isInteger(convId) || convId <= 0) return { kind: 'stale' };

      // Snapshot the epoch BEFORE creating entries so a route switch that
      // lands between entry creation and response arrival invalidates us.
      const epoch = epochRef.current;
      const controller = new AbortController();
      batchRef.current?.controller.abort(); // one upload at a time per compose
      batchRef.current = { epoch, controller, clientIds: [] };

      const clientIds = files.map(() => nextClientId++);
      batchRef.current.clientIds = clientIds;

      const newEntries: ComposeAttachmentEntry[] = files.map((file, i) => ({
        clientId: clientIds[i],
        file,
        preview: imagePreviewFor(file),
        name: file.name || `file-${i + 1}`,
        type: file.type || 'application/octet-stream',
        size: file.size,
        status: 'uploading',
        attachmentId: null,
        diagnostics: [],
      }));
      setEntries((prev) => [...prev, ...newEntries]);

      // One calculation feeds both the strip and the caller. An entry removed
      // or purged meanwhile is dropped: a late result never resurrects it.
      const settle = (outcomes: SettledUpload[]): UploadBatchResult => {
        const purged = purgedIdsRef.current;
        const settled = new Map<number, ComposeAttachmentEntry>();
        newEntries.forEach((entry, i) => {
          if (removedClientIdsRef.current.has(entry.clientId)) return;
          const { attachmentId } = outcomes[i];
          if (attachmentId !== null && purged.has(attachmentId)) revokePreview(entry);
          else settled.set(entry.clientId, { ...entry, ...outcomes[i] });
        });
        setEntries((prev) =>
          prev.flatMap((entry) =>
            clientIds.includes(entry.clientId) ? (settled.get(entry.clientId) ?? []) : entry,
          ),
        );
        const owned = [...settled.values()];
        return {
          kind: 'settled',
          succeeded: owned.filter((entry) => entry.status !== 'failed'),
          failed: owned
            .filter((entry) => entry.status === 'failed')
            .map(({ clientId, diagnostics }) => ({ clientId, diagnostics })),
        };
      };

      // Snapshot the same Conversation-local target used by the recorder.
      // A later HUD switch affects the next batch, never this in-flight one.
      const target = uploadTargetRef.current;
      let outcome: AttachmentUploadOutcome;
      try {
        outcome = await uploadAttachments(convId, files, target, controller.signal);
      } catch (cause) {
        if (epochRef.current !== epoch || conversationIdRef.current !== convId) return { kind: 'stale' };
        // Transport-level failure: mark every retained entry of this batch failed.
        const code = (cause as AppApiError)?.code ?? 'NETWORK_ERROR';
        const message =
          code === 'ABORTED' ? '上传已取消' : '上传失败，请检查网络后重试';
        return settle(files.map(() => failedUpload('transfer', code, message)));
      }

      if (epochRef.current !== epoch || conversationIdRef.current !== convId) return { kind: 'stale' };
      return settle(readUploadResults(outcome.payload.results, files.length));
    },
    [],
  );

  const removeEntry = useCallback((clientId: number) => {
    // Do NOT bump the batch epoch here: other entries of the same in-flight
    // batch must still be able to complete.
    removedClientIdsRef.current.add(clientId);
    setEntries((prev) => {
      const target = prev.find((e) => e.clientId === clientId);
      if (target) revokePreview(target);
      return prev.filter((e) => e.clientId !== clientId);
    });
  }, []);

  const purgeAttachmentId = useCallback((attachmentId: number) => {
    purgedIdsRef.current.add(attachmentId);
    setEntries((prev) => {
      const removed = prev.filter((entry) => entry.attachmentId === attachmentId);
      for (const entry of removed) revokePreview(entry);
      return prev.filter((entry) => entry.attachmentId !== attachmentId);
    });
  }, []);

  const clearCompose = useCallback(() => {
    epochRef.current += 1;
    purgedIdsRef.current = new Set();
    batchRef.current?.controller.abort();
    batchRef.current = null;
    setEntries((prev) => {
      for (const entry of prev) revokePreview(entry);
      return [];
    });
  }, []);

  const anyUploading = entries.some((e) => e.status === 'uploading');
  const uploadingCount = entries.reduce((n, e) => (e.status === 'uploading' ? n + 1 : n), 0);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const getSuccessfulEntries = useCallback(
    () =>
      entriesRef.current.filter(
        (e) =>
          (e.status === 'ok' || e.status === 'ok_degraded') &&
          e.attachmentId !== null &&
          !removedClientIdsRef.current.has(e.clientId) &&
          !purgedIdsRef.current.has(e.attachmentId),
      ),
    [],
  );
  const getSuccessfulIds = useCallback(
    () => getSuccessfulEntries().map((e) => e.attachmentId as number),
    [getSuccessfulEntries],
  );
  const successfulIds = getSuccessfulIds();

  const restoreEntries = useCallback((restored: ComposeAttachmentEntry[]) => {
    setEntries((prev) => {
      const existingAttachmentIds = new Set(
        prev.map((e) => e.attachmentId).filter((id): id is number => typeof id === 'number' && id > 0),
      );
      const toAdd: ComposeAttachmentEntry[] = restored
        .filter((e) => {
          if (e.attachmentId === null || typeof e.attachmentId !== 'number' || e.attachmentId <= 0) return false;
          if (purgedIdsRef.current.has(e.attachmentId)) return false;
          return !existingAttachmentIds.has(e.attachmentId);
        })
        .map((e) => ({
          ...e,
          clientId: nextClientId++,
          preview: e.file ? imagePreviewFor(e.file) : e.preview,
        }));
      if (toAdd.length === 0) return prev;
      return [...prev, ...toAdd];
    });
  }, []);

  return {
    entries,
    anyUploading,
    successfulIds,
    getSuccessfulIds,
    getSuccessfulEntries,
    uploadingCount,
    addFiles,
    removeEntry,
    purgeAttachmentId,
    clearCompose,
    restoreEntries,
  };
}