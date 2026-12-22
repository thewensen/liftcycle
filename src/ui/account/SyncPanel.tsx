import { useState } from 'react';
import type { ReactElement } from 'react';
import { Cloud, CloudOff } from 'lucide-react';
import { syncController } from '../../sync/controller';
import type { SyncUi } from '../../sync/controller';
import { canRetry, issueText, OUT_OF_DATE, SETUP_MISSING, statusLine } from '../../sync/copy';
import { Button, Card, Notice, Sheet } from '../components';
import { exportBackupFile } from './exportBackup';

/** True only once a real sync has finished for this account on this phone. */
export const storedInAccount = (ui: SyncUi): boolean =>
  ui.lastSyncAt !== null && ui.status === 'synced' && ui.problem === null && ui.issues.length === 0 && !ui.pending;

/** Settings, Account: is my training saved? Saving is automatic, so there is nothing to press unless something is wrong. */
export function SyncPanel({ ui }: { ui: SyncUi }) {
  const line = statusLine(ui);
  const off = !ui.online || ui.status === 'offline';
  const Icon = off ? CloudOff : Cloud;
  const busy = ui.running || ui.starting || ui.previewing;
  return (
    <>
      <Card className="stack">
        <h3>Your training</h3>
        <p className="row" role="status"><Icon size={20} aria-hidden /><b>{line.text}</b></p>
        <p className="muted">Sign in on any device and your training is there. It saves by itself, and workouts still log when you're offline.</p>
        {canRetry(ui) && <Button block loading={busy} disabled={busy} onClick={() => syncController.syncNow()}>Try again</Button>}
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
  if (ui.problem === 'migration') out.push(<Notice key="mig" tone="warn" role="alert" title={OUT_OF_DATE}>Some of your training can't be saved to your account until the server is updated. It's safe on this phone.</Notice>);
  if (ui.problem === 'setup') out.push(<Notice key="setup" tone="warn" role="alert" title={SETUP_MISSING}>Your training can't be saved to your account yet. It's safe on this phone.</Notice>);
  if (ui.status === 'paused-update') out.push(<Notice key="upd" tone="warn" title="Update LiftCycle">Your account holds data from a newer version of the app. Close and reopen LiftCycle to get the latest version. Nothing has been changed or lost.</Notice>);
  if (ui.status === 'quota') out.push(<Notice key="quota" tone="warn" title="Cloud space full">Your account has reached its storage limit, so new changes can't be saved there. Everything is still on this phone. Export a backup to be safe.</Notice>);
  if (ui.status === 'auth') out.push(<Notice key="auth" tone="warn" title="Sign in again">Your sign-in has expired, so new training is only on this phone. Sign out and sign in again to save it.</Notice>);
  if (ui.status === 'error') out.push(<Notice key="err" tone="info" title="Trying again soon">We couldn't reach your account. Your training is saved on this phone and goes to your account when it works.</Notice>);
  if (ui.status === 'account-mismatch') {
    out.push(
      <Notice key="mis" tone="warn" title="This phone's data belongs to another account" action={<div className="stack"><Button block onClick={backup}>Export a backup</Button><Button block onClick={() => setUseAcct(true)}>Use this account on this phone</Button></div>}>
        It has training that was never saved to that account, so we've left it alone. Sign in with the original account to save it, or use this account here and combine the two.
      </Notice>,
    );
  }
  if (ui.previewFailed === 'error') out.push(<Notice key="first" tone="info" title="Couldn't read your account">We'll keep trying. Nothing has been changed.</Notice>);
  if (ui.status === 'confirm-deletes' && ui.deletes) {
    out.push(<Notice key="del" tone="warn" title="Check the deletions" action={<Button block onClick={() => syncController.openDeletes()}>Review deletions</Button>}>{ui.deletes.count} items were removed from this phone, so saving is paused until you decide what to do.</Notice>);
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
    <Sheet title="Use this account on this phone?" onClose={onClose} actions={<Button variant="primary" block loading={busy} onClick={go}>Combine and continue</Button>}>
      <p className="muted">The training data on this phone came from a different account. If you continue, it will be combined with this account. Nothing is deleted on this phone or in either account.</p>
      <p className="muted mt8">We recommend saving a backup first.</p>
      <div className="mt12"><Button block onClick={backup}>{saved ? 'Backup saved. Save another' : 'Download a backup first'}</Button></div>
      {err && <div className="mt12"><Notice tone="warn" role="alert" title="Backup not saved">{err}</Notice></div>}
    </Sheet>
  );
}

