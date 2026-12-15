// Plain Australian English for the sync UI. Pure, so it is unit-tested.
import type { SyncIssue } from './index';
import type { SyncUi } from './controller';

export type Tone = 'ok' | 'busy' | 'warn' | 'muted';

export const OUT_OF_DATE = 'Syncing needs a server update';
export const SETUP_MISSING = "Syncing isn't switched on yet";

export function agoText(iso: string | null, nowMs: number): string {
  if (!iso) return 'never';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'never';
  const s = Math.max(0, (nowMs - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 172800) return 'yesterday';
  return new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

/** The one-line status shown in Settings, Account. */
export function statusLine(ui: SyncUi, nowMs: number): { text: string; tone: Tone } {
  if (ui.starting || ui.previewing) return { text: 'Syncing…', tone: 'busy' };
  if (ui.running) return { text: 'Syncing…', tone: 'busy' };
  if (ui.problem === 'migration') return { text: OUT_OF_DATE, tone: 'warn' };
  if (ui.problem === 'setup') return { text: SETUP_MISSING, tone: 'warn' };
  if (ui.inSession) return { text: 'Paused until your workout is finished', tone: 'muted' };
  if (!ui.online || ui.status === 'offline') return { text: 'Offline: saved on this device', tone: 'muted' };
  switch (ui.status) {
    case 'paused-update': return { text: 'Needs an app update', tone: 'warn' };
    case 'quota': return { text: 'Cloud space full', tone: 'warn' };
    case 'account-mismatch': return { text: 'Paused: this phone has another account\'s data', tone: 'warn' };
    case 'confirm-deletes': return { text: 'Paused: check the deletions first', tone: 'warn' };
    case 'needs-first-sync': return { text: ui.previewFailed ? "Paused: couldn't read your account" : 'Paused: choose how to sync your data', tone: 'warn' };
    case 'auth': return { text: 'Sign in again to keep syncing', tone: 'warn' };
    case 'error': return { text: "Can't reach your account right now. Trying again soon.", tone: 'warn' };
    case 'deferred': return { text: 'Paused until your workout is finished', tone: 'muted' };
    default:
  }
  if (ui.status === null) return { text: ui.lastSyncAt ? `Last synced ${agoText(ui.lastSyncAt, nowMs)}` : 'Waiting to sync', tone: 'muted' };
  if (ui.issues.length) return { text: 'Synced, with a few things to check', tone: 'warn' };
  if ((ui.pending ?? 0) > 0 || ui.status === 'pending') return { text: 'Waiting for changes to upload', tone: 'muted' };
  return { text: `Synced ${agoText(ui.lastSyncAt, nowMs)}`, tone: 'ok' };
}

export const KIND_LABEL: Record<string, [string, string]> = {
  profile: ['profile', 'profile'], settings: ['settings', 'settings'], mesocycle: ['plan', 'plans'], log: ['workout', 'workouts'],
  lift: ['lift record', 'lift records'], review: ['review', 'reviews'], run: ['cardio session', 'cardio sessions'], cardio_cycle: ['cardio plan', 'cardio plans'],
  custom_exercise: ['custom exercise', 'custom exercises'], location: ['saved location', 'saved locations'],
};

export function kindCount(kind: string, n: number): string {
  const [one, many] = KIND_LABEL[kind] ?? ['record', 'records'];
  return `${n} ${n === 1 ? one : many}`;
}

export function issueText(i: SyncIssue): string {
  const n = i.keys.length;
  const some = n === 1 ? 'One item' : `${n} items`;
  switch (i.kind) {
    case 'quota': return `${some} couldn't be saved because your cloud space is full. Everything is still safe on this phone.`;
    case 'clock': return `${some} look to be dated in the future. Check this phone's date and time, then sync again.`;
    case 'too-large': return `${some} too big to upload. ${n === 1 ? 'It stays' : 'They stay'} on this phone only.`;
    case 'invalid': return `${some} the cloud refused. ${n === 1 ? 'It stays' : 'They stay'} on this phone.`;
    case 'bad-id': return `${some} can't be uploaded because of an unusual ID. ${n === 1 ? 'It stays' : 'They stay'} on this phone.`;
    case 'pulled-invalid': return `${some} from your account couldn't be read and ${n === 1 ? 'was' : 'were'} skipped.`;
    default: return 'Something needs a look.';
  }
}

export const needsAttention = (ui: SyncUi): boolean =>
  ui.active && (ui.problem !== null || ['auth', 'confirm-deletes', 'account-mismatch', 'needs-first-sync', 'paused-update', 'quota'].includes(ui.status ?? ''));
