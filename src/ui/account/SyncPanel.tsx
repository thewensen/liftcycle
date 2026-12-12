import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { Cloud, CloudOff } from 'lucide-react';
import { syncController } from '../../sync/controller';
import type { SyncUi } from '../../sync/controller';
import { agoText, issueText, OUT_OF_DATE, SETUP_MISSING, statusLine } from '../../sync/copy';
import { Button, Card, Notice, Sheet } from '../components';
import { exportBackupFile } from './exportBackup';

/** True only once a real sync has finished for this account on this phone. */
export const storedInAccount = (ui: SyncUi): boolean =>
  ui.lastSyncAt !== null && ui.status !== null && !['account-mismatch', 'needs-first-sync', 'auth'].includes(ui.status);

/** Settings, Account (beta): sync status and the actions that go with each state. */
export function SyncPanel({ ui }: { ui: SyncUi }) {
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  void tick;
  const now = Date.now();
  const line = statusLine(ui, now);
  const off = !ui.online || ui.status === 'offline';
  const Icon = off ? CloudOff : Cloud;
  const busy = ui.running || ui.starting || ui.previewing;
  return (
    <>
      <Card className="stack">
        <h3>Sync</h3>
        <p className="row" role="status"><Icon size={20} aria-hidden /><b>{line.text}</b></p>
        <p className="muted">Pending changes: {ui.pending ?? 'unknown'}<br />Last sync: {ui.lastSyncAt ? `${agoText(ui.lastSyncAt, now)}` : 'not yet'}</p>
        <Button block loading={busy} disabled={busy} onClick={() => syncController.syncNow()}>Sync now</Button>
        {storedInAccount(ui) && <p className="muted">Your training is stored in your account, and this phone keeps its own copy so LiftCycle works offline.</p>}
      </Card>
      <div className="stack mt12">
        <Alerts ui={ui} />
      </div>
    </>
  );
}

function Alerts({ ui }: { ui: SyncUi }) {
  const [err, setErr] = useState<string | null>(null);
  const [useAcct, setUseAcct] = useState(false);
  async function backup() {
    setErr(null);
    try { await exportBackupFile(); } catch { setErr("Couldn't save a backup. Try again."); }
  }
  const out: ReactElement[] = [];
  if (ui.problem === 'migration') out.push(<Notice key="mig" tone="warn" role="alert" title={OUT_OF_DATE}>The cloud database needs one more step before everything can sync. Your training is safe on this phone. Whoever runs the beta needs to run the 0002 setup SQL (see supabase/SETUP.md), then you can tap Sync now.</Notice>);
  if (ui.problem === 'setup') out.push(<Notice key="setup" tone="warn" role="alert" title={SETUP_MISSING}>The cloud database hasn't been set up for syncing yet. Your training is safe on this phone. Once the setup SQL has been run, tap Sync now.</Notice>);
  if (ui.status === 'paused-update') out.push(<Notice key="upd" tone="warn" title="Update LiftCycle to keep syncing">Your account holds data from a newer version of the app. Close and reopen LiftCycle to get the latest version. Nothing has been changed or lost.</Notice>);
  if (ui.status === 'quota') out.push(<Notice key="quota" tone="warn" title="Cloud space full">Your account has reached its storage limit, so new changes can't be saved there. Everything is still on this phone. Export a backup to be safe.</Notice>);
  if (ui.status === 'auth') out.push(<Notice key="auth" tone="warn" title="Sign in again">Your sign-in has expired, so syncing is paused. Sign out and sign in again. Your data stays on this phone.</Notice>);
  if (ui.status === 'error') out.push(<Notice key="err" tone="info" title="Trying again soon">We couldn't reach your account. Your changes are saved on this phone and will upload when it works.</Notice>);
  if (ui.status === 'account-mismatch') {
    out.push(
      <Notice key="mis" tone="warn" title="This phone's data belongs to another account" action={<div className="stack"><Button block onClick={backup}>Export a backup</Button><Button block onClick={() => setUseAcct(true)}>Use this account on this phone</Button></div>}>
        This phone was last synced with a different account, so we haven't synced it with this one. That keeps the two accounts' data apart. You can sign in with the original account, or choose to use this account on this phone.
      </Notice>,
    );
  }
  if (ui.status === 'needs-first-sync') {
    out.push(
      <Notice key="first" tone="info" title={ui.previewFailed ? "Couldn't read your account" : 'Choose how to sync your data'}
        action={ui.previewFailed ? <Button block onClick={() => syncController.retryFirstSync()}>Try again</Button> : ui.preview ? <Button block variant="primary" onClick={() => syncController.openFirstSync()}>Review and sync</Button> : undefined}>
        {ui.previewFailed ? 'Check your connection and try again. Nothing has been copied yet.' : "Nothing has been copied yet. We'll show you what will happen first."}
      </Notice>,
    );
  }
  if (ui.status === 'confirm-deletes' && ui.deletes) {
    out.push(<Notice key="del" tone="warn" title="Check the deletions" action={<Button block onClick={() => syncController.openDeletes()}>Review deletions</Button>}>{ui.deletes.count} items were removed from this phone, so syncing is paused until you decide what to do.</Notice>);
  }
  for (const i of ui.issues) out.push(<Notice key={i.kind} tone="warn" title="Needs a look">{issueText(i)}</Notice>);
  if (err) out.push(<Notice key="be" tone="warn" role="alert" title="Backup not saved">{err}</Notice>);
  return <>{out}{useAcct && <UseAccountSheet onClose={() => setUseAcct(false)} />}</>;
}

function UseAccountSheet({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function backup() {
    setErr(null);
    try { await exportBackupFile(); setSaved(true); } catch { setErr("Couldn't save a backup. You can try again."); }
  }
  async function go() { setBusy(true); await syncController.useThisAccount(); setBusy(false); onClose(); }
  return (
    <Sheet title="Use this account on this phone?" onClose={onClose} actions={<Button variant="primary" block loading={busy} onClick={go}>Continue to the preview</Button>}>
      <p className="muted">The training data on this phone came from a different account. If you continue, it will be merged into this account and uploaded to it. Nothing is deleted on this phone or in either account, and you'll see a preview of what will be copied before anything happens.</p>
      <p className="muted mt8">We recommend saving a backup first.</p>
      <div className="mt12"><Button block onClick={backup}>{saved ? 'Backup saved. Save another' : 'Download a backup first'}</Button></div>
      {err && <div className="mt12"><Notice tone="warn" role="alert" title="Backup not saved">{err}</Notice></div>}
    </Sheet>
  );
}

