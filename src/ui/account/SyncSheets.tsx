import { useState } from 'react';
import { syncController } from '../../sync/controller';
import type { SyncUi } from '../../sync/controller';
import { kindCount } from '../../sync/copy';
import type { DirectionCounts, FirstSyncPreview } from '../../sync/index';
import { Button, Notice, Sheet } from '../components';
import { exportBackupFile } from './exportBackup';

const TITLE: Record<FirstSyncPreview['mode'], string> = {
  upload: 'Upload your data to your account', download: 'Download your data', merge: 'Merge this phone with your account', nothing: 'Start syncing',
};
const BUTTON: Record<FirstSyncPreview['mode'], string> = {
  upload: 'Upload my data', download: 'Download my data', merge: 'Merge my data', nothing: 'Start syncing',
};
const EXPLAIN: Record<FirstSyncPreview['mode'], string> = {
  upload: 'Your account is empty, so this copies your training from this phone up to your account. Nothing on this phone changes.',
  download: 'This phone has no training yet, so this copies your account\'s data down to this phone.',
  merge: 'Both this phone and your account have training data. We combine them, and where both have the same item the newer one wins. Nothing is deleted on either side.',
  nothing: 'There is nothing to copy yet. Your training will sync from here on.',
};

const line = (c: DirectionCounts) => `${c.added} added, ${c.updated} updated, ${c.unchanged} unchanged`;

function breakdown(c: DirectionCounts): string {
  const parts = Object.entries(c.byKind).filter(([k, v]) => k !== 'lift' && v && v.added + v.updated > 0).map(([k, v]) => kindCount(k, v!.added + v!.updated));
  return parts.join(', ');
}

/** First sign-in: say what will be copied, offer a backup, then do it. Never deletes anything. */
export function FirstSyncSheet({ ui }: { ui: SyncUi }) {
  const p = ui.preview!;
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function backup() {
    setErr(null);
    try { await exportBackupFile(); setSaved(true); } catch { setErr("Couldn't save a backup. You can try again, or carry on without one."); }
  }
  async function go() { setBusy(true); await syncController.confirmFirstSync(); setBusy(false); }
  return (
    <Sheet title={TITLE[p.mode]} onClose={() => syncController.closeFirstSync()} cancelLabel="Not now"
      actions={<Button variant="primary" block loading={busy || ui.running} onClick={go}>{BUTTON[p.mode]}</Button>}>
      <p className="muted">{EXPLAIN[p.mode]}</p>
      {p.mode !== 'nothing' && (
        <ul className="plain-list mt12">
          {(p.mode === 'upload' || p.mode === 'merge') && <li><b>To your account:</b> {line(p.toCloud)}.{breakdown(p.toCloud) && <span className="muted"> ({breakdown(p.toCloud)})</span>}</li>}
          {(p.mode === 'download' || p.mode === 'merge') && <li><b>To this phone:</b> {line(p.toDevice)}.{breakdown(p.toDevice) && <span className="muted"> ({breakdown(p.toDevice)})</span>}</li>}
        </ul>
      )}
      {p.archivedPlans > 0 && <div className="mt12"><Notice tone="info" title="One plan at a time">Both sides had an active plan, so {p.archivedPlans === 1 ? 'the older one is' : `${p.archivedPlans} older ones are`} archived (kept, not deleted).</Notice></div>}
      <div className="stack mt12">
        <Button block onClick={backup}>{saved ? 'Backup saved. Save another' : 'Download a backup first'}</Button>
        <p className="muted">A backup is a file you keep. It's a good idea before combining two sets of data.</p>
      </div>
      {err && <div className="mt12"><Notice tone="warn" role="alert" title="Backup not saved">{err}</Notice></div>}
    </Sheet>
  );
}

export function FirstSyncDoneSheet({ ui }: { ui: SyncUi }) {
  const d = ui.firstSyncDone!;
  const text = d.mode === 'download' ? `${d.toDevice} items were downloaded to this phone.`
    : d.mode === 'upload' ? `${d.toCloud} items were uploaded to your account.`
      : d.mode === 'merge' ? `${d.toCloud} items went up to your account and ${d.toDevice} came down to this phone.` : 'Syncing is on.';
  return (
    <Sheet title="You're all synced up" onClose={() => syncController.dismissFirstSyncDone()} cancelLabel="Done" hideCancel={false}>
      <Notice tone="go" role="status" title="Your data is in your account">{text} From now on changes sync by themselves when you're online. This phone keeps its own copy, so LiftCycle still works offline.</Notice>
    </Sheet>
  );
}

/** The cloud copy would lose many records because they were deleted here: ask before sending that. */
export function DeletesSheet({ ui }: { ui: SyncUi }) {
  const d = ui.deletes!;
  const [busy, setBusy] = useState(false);
  const items = Object.entries(d.byKind).filter(([, n]) => n > 0);
  return (
    <Sheet title="Delete these from your account too?" onClose={() => syncController.closeDeletes()} cancelLabel="Cancel"
      actions={<>
        <Button variant="danger" block loading={busy} onClick={async () => { setBusy(true); await syncController.confirmDeletes(); setBusy(false); }}>Confirm and delete {d.count} from my account</Button>
        <Button block onClick={() => syncController.restoreDeleted()}>Restore deleted</Button>
      </>}>
      <p className="muted">{d.count} of the {d.total} items in your account were removed from this phone. That's a lot at once, so we're checking it wasn't a mistake. If you confirm, they're deleted from your account too.</p>
      {items.length > 0 && <ul className="plain-list mt12">{items.map(([k, n]) => <li key={k}>{kindCount(k, n)}</li>)}</ul>}
      <p className="muted mt12"><b>Restore deleted</b> keeps your account's copy and brings those items back onto this phone. Cancel leaves everything as it is and pauses syncing.</p>
    </Sheet>
  );
}

export function SyncSheets({ ui }: { ui: SyncUi }) {
  return (
    <>
      {ui.preview && ui.firstSyncOpen && <FirstSyncSheet ui={ui} />}
      {ui.firstSyncDone && !ui.firstSyncOpen && <FirstSyncDoneSheet ui={ui} />}
      {ui.deletes && ui.deletesOpen && <DeletesSheet ui={ui} />}
    </>
  );
}
