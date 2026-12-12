// Cloud sync (part A): the engine, with an injectable transport. Part B supplies a supabase-js transport,
// calls `SyncEngine.sync()` (on start, `online`, visibility and after writes) and shows the reports.
export { SyncEngine, SyncStopped, forgetSyncState, DEFAULT_CONFIG } from './engine';
export type { SyncConfig, SyncReport, SyncStatus, SyncIssue, IssueKind, FirstSyncPreview, DirectionCounts, EngineDeps } from './engine';
export { dexieStore } from './store';
export type { LocalStore, LocalRead, LocalWrite } from './store';
export { TransportError } from './transport';
export type { SyncTransport, PushRow, PulledRow, Rejection, RejectReason, TransportErrorCode } from './transport';
export { SYNC_KINDS, DEVICE_LOCAL_SETTINGS, MAX_RECORD_BYTES } from './records';
export type { SyncKind } from './records';
export { SYNC_STATE_KEY, PRE_SYNC_BACKUP_KEY } from './state';
export { DEFAULT_DELETE_GUARD } from './tracker';
export type { DeleteGuard } from './tracker';
