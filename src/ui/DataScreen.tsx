import { useEffect, useState } from 'react';
import { BackupError, logsToCsv, mergeSnapshots, parseBackup, toBackup } from '../data/backup';
import type { BackupFile, MergeSummary } from '../data/backup';
import { getMeta, readSnapshot, setMeta, writeSnapshot } from '../data/db';
import { db } from '../data/instance';
import { download, fmtDate } from './util';

export function DataScreen({ onChanged }: { onChanged: () => void }) {
  const [lastBackup, setLastBackup] = useState<string | undefined>();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [pending, setPending] = useState<{ file: BackupFile; summary: MergeSummary } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    getMeta<string>(db, 'lastBackupAt').then(setLastBackup);
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  async function exportJson() {
    const now = new Date().toISOString();
    const file = toBackup(await readSnapshot(db), now);
    download(`liftcycle-backup-${now.slice(0, 10)}.json`, JSON.stringify(file), 'application/json');
    await setMeta(db, 'lastBackupAt', now);
    setLastBackup(now);
  }

  async function exportCsv() {
    const s = await readSnapshot(db);
    download(`liftcycle-sets-${new Date().toISOString().slice(0, 10)}.csv`, logsToCsv(s.logs), 'text/csv');
  }

  async function pickFile(f: File | undefined) {
    setMessage(null);
    if (!f) return;
    try {
      const file = parseBackup(await f.text());
      const { summary } = mergeSnapshots(await readSnapshot(db), file);
      setPending({ file, summary });
    } catch (e) {
      setMessage(e instanceof BackupError ? e.message : 'Could not read that file.');
    }
  }

  async function applyImport() {
    if (!pending) return;
    const { result } = mergeSnapshots(await readSnapshot(db), pending.file);
    await writeSnapshot(db, result);
    setPending(null);
    setMessage('Import complete.');
    onChanged();
  }

  async function requestPersist() {
    setPersisted((await navigator.storage?.persist?.()) ?? false);
  }

  async function eraseAll() {
    if (!confirm('Erase all LiftCycle data on this device? Export a backup first if you want to keep it.')) return;
    await db.delete();
    location.reload();
  }

  return (
    <main className="screen">
      <h1>Your data</h1>
      <div className="card">
        <p>All data stays on this device. Nothing is sent to a server. Back up regularly: clearing browser data or losing your phone deletes it.</p>
        <p><b>Last backup:</b> {lastBackup ? fmtDate(lastBackup) : 'never'}</p>
        <p><b>Protected storage:</b> {persisted === null ? 'unknown' : persisted ? 'on' : 'off'}
          {persisted === false && <button className="link" onClick={requestPersist}>Turn on</button>}</p>
        <p className="muted">Tip: install the app (Add to Home Screen) so the browser is less likely to clear its data.</p>
      </div>
      <div className="stack">
        <button className="primary" onClick={exportJson}>Export backup (JSON)</button>
        <button onClick={exportCsv}>Export sets (CSV)</button>
        <label className="button">
          Import backup…
          <input type="file" accept="application/json,.json" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
        </label>
      </div>
      {message && <p className="card" role="status">{message}</p>}
      {pending && (
        <div className="card">
          <p>Backup from {fmtDate(pending.file.exportedAt)}: {pending.summary.added} new records, {pending.summary.updated} newer versions
            {pending.summary.archivedPlans ? `, ${pending.summary.archivedPlans} older plan(s) will be archived` : ''}. Your existing data is kept.</p>
          <div className="row">
            <button onClick={() => setPending(null)}>Cancel</button>
            <button className="primary" onClick={applyImport}>Import</button>
          </div>
        </div>
      )}
      <h2>Danger zone</h2>
      <button className="danger" onClick={eraseAll}>Erase all data</button>
      <h2>About</h2>
      <p className="muted">LiftCycle provides general fitness information only and is not medical advice. Stop any exercise that causes pain and seek professional advice.</p>
    </main>
  );
}
