/**
 * Maintenance Event & Archived Register DTOs (#145, ReactSheet 第十五篇).
 */

export type MaintenanceMode = 'ordinary' | 'deep';
export type MaintenanceStatus = 'running' | 'succeeded' | 'failed';
export type MaintenanceNoteStatus = 'pending' | 'written' | 'missing';

export type MaintenancePhase = 'phase1' | 'branch1' | 'branch2' | 'archive' | 'molt';
export type MaintenanceTable =
  | 'Register'
  | 'PrivateLog'
  | 'MemoryPlasmid'
  | 'ChronicleEntry'
  | 'recent_alicia';
export type MaintenanceAction = 'add' | 'edit' | 'delete' | 'archive';

export type MaintenanceOperationCounts = Record<string, Record<string, number>>;

export interface MaintenanceEventListItem {
  runId: string;
  presetId: number;
  mode: MaintenanceMode;
  status: MaintenanceStatus;
  noteStatus: MaintenanceNoteStatus;
  moltNote: string;
  operationCounts: MaintenanceOperationCounts;
  startedAt: string;
  completedAt: string | null;
}

export interface MaintenanceEventsResponse {
  events: MaintenanceEventListItem[];
  totalCount: number;
  hasMore: boolean;
}

export interface MaintenanceDiffRecord {
  seq: number;
  phase: string;
  table: string;
  target: string | null;
  action: string;
  id: number | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  at: string;
}

export interface RegisterSnapshotItem {
  id: number;
  content: string;
  modifiedAt: string;
}

export interface MaintenanceEventDetail extends MaintenanceEventListItem {
  diffRecords: MaintenanceDiffRecord[];
  registerBefore: RegisterSnapshotItem[];
  registerAfter: RegisterSnapshotItem[];
  errorSummary: string;
  curationWindowStart: string | null;
  windowEnd: string;
}

export interface ArchivedRegisterItem {
  id: number;
  content: string;
  lastModifiedAt: string;
}

export interface ArchivedRegistersResponse {
  registers: ArchivedRegisterItem[];
}
