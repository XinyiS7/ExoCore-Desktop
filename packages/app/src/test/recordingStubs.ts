import { vi } from 'vitest';
import type { UploadBatchResult } from '../features/chat/attachments/useComposeAttachments';
import type { ComposeAttachmentEntry } from '../features/chat/attachments/types';
import type { RecordingSubmitLock } from '../features/chat/audio/useRecordingSubmitLock';

/** Props and answers a composer rendered without its page needs to send a recording (#176). */

export function recordingLockStub(): RecordingSubmitLock {
  return { pending: false, isPending: () => false, acquire: () => 1, release: () => {} };
}

export function uploadedEntry(attachmentId: number): ComposeAttachmentEntry {
  return {
    clientId: attachmentId,
    file: new File(['x'], `f${attachmentId}`),
    preview: null,
    name: `f${attachmentId}`,
    type: 'application/octet-stream',
    size: 1,
    status: 'ok',
    attachmentId,
    diagnostics: [],
  };
}

/** `addFiles` whose upload succeeds with this attachment id. */
export const uploadStub = (attachmentId: number) =>
  vi.fn(async (_files: File[]): Promise<UploadBatchResult> => ({
    kind: 'settled',
    succeeded: [uploadedEntry(attachmentId)],
    failed: [],
  }));
