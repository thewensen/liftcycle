// Plain Australian English for the sync UI. Pure, so it is unit-tested.
import type { SyncIssue } from './index';
import type { SyncUi } from './controller';

export type Tone = 'ok' | 'busy' | 'warn' | 'muted';

export const OUT_OF_DATE = 'Not everything can be saved yet';
export const SETUP_MISSING = "Saving to your account isn't switched on yet";

/** The one-line status shown in Settings, Account: is my training in my account? */
export function statusLine(ui: SyncUi): { text: string; tone: Tone } {
  if (ui.previewing) return { text: 'Getting your training…', tone: 'busy' };
  if (ui.starting || ui.running) return { text: 'Saving…', tone: 'busy' };
  if (ui.problem === 'migration') return { text: OUT_OF_DATE, tone: 'warn' };
  if (ui.problem === 'setup') return { text: SETUP_MISSING, tone: 'warn' };
  if (ui.inSession || ui.status === 'deferred') return { text: 'Saves when your workout is finished', tone: 'muted' };
  if (!ui.online || ui.status === 'offline') return { text: "Offline. Saves when you're back online.", tone: 'muted' };
  switch (ui.status) {
    case 'paused-update': return { text: 'Needs an app update', tone: 'warn' };
    case 'quota': return { text: 'Account storage full', tone: 'warn' };
    case 'account-mismatch': return { text: 'Not saved: this phone has another account\'s training', tone: 'warn' };
    case 'confirm-deletes': return { text: 'Not saved: check the deletions first', tone: 'warn' };
    case 'auth': return { text: 'Sign in again to save your training', tone: 'warn' };
    case 'error':
    case 'needs-first-sync': return { text: "Can't reach your account right now. Trying again soon.", tone: 'warn' };
    case null: return { text: 'Not saved to your account yet', tone: 'muted' };
    default:
  }
  if (ui.issues.length) return { text: 'Saved, with a few things to check', tone: 'warn' };
  if ((ui.pending ?? 0) > 0 || ui.status === 'pending') return { text: 'Saving soon', tone: 'muted' };
  return { text: 'Saved to your account', tone: 'ok' };
}

/** Saving is automatic: a button only helps when something went wrong that trying again can fix. */
export const canRetry = (ui: SyncUi): boolean =>
  ui.online && (ui.problem !== null || ui.issues.length > 0 || ['error', 'needs-first-sync', 'quota'].includes(ui.status ?? ''));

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
    case 'quota': return `${some} couldn't be saved because your account is full. Everything is still safe on this phone.`;
    case 'clock': return `${some} look to be dated in the future. Check this phone's date and time, then try again.`;
    case 'too-large': return `${some} too big to upload. ${n === 1 ? 'It stays' : 'They stay'} on this phone only.`;
    case 'invalid': return `${some} your account refused. ${n === 1 ? 'It stays' : 'They stay'} on this phone.`;
    case 'bad-id': return `${some} can't be uploaded because of an unusual ID. ${n === 1 ? 'It stays' : 'They stay'} on this phone.`;
    case 'pulled-invalid': return `${some} from your account couldn't be read and ${n === 1 ? 'was' : 'were'} skipped.`;
    default: return 'Something needs a look.';
  }
}

export const needsAttention = (ui: SyncUi): boolean =>
  ui.active && (ui.problem !== null || ['auth', 'confirm-deletes', 'account-mismatch', 'paused-update', 'quota'].includes(ui.status ?? ''));
