import { canVibrate } from './runs/cues';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { getExercise } from '../engine';
import type { EquipmentProfile } from '../engine';
import {
  applyIronLedger, previewIronLedgerAgainst, previewIronLedgerRuns, getProfile, impossibleInActive, readIronLedger, saveSettings, updateEquipment,
} from '../data/app';
import { ImportError } from '../data/importers/ironLedger';
import type { IronLedgerImport } from '../data/importers/ironLedger';
import { IronLedgerPreview } from './IronLedgerPreview';
import { BackupError, getEquipment, logsToCsv, mergeSnapshots, parseBackup, runsToCsv } from '../data/backup';
import type { BackupFile, MergeSummary, StoredProfile } from '../data/backup';
import type { Settings as AppSettings } from '../data/db';
import { getMeta, readSnapshot, writeSnapshot } from '../data/db';
import { db } from '../data/instance';
import { signOut, useAccount } from '../account/client';
import { accountEnabled } from '../account/config';
import { useSyncUi } from '../sync/controller';
import { needsAttention } from '../sync/copy';
import { AccountPanel } from './account/AccountPanel';
import { exportBackupFile } from './account/exportBackup';
import { useStoredInAccount } from './account/storedIn';
import { A2hsSheet } from './a2hs/A2hsSheet';
import { currentPlatform } from './a2hs/platform';
import { Button, Card, Lockup, Notice, Segmented, Sheet, useToast } from './components';
import { DISCLAIMER, GLOSSARY, TABS_HELP } from './copy';
import { PLAN_SETTINGS_HASH } from './routes';
import { EquipmentEditor, equipmentError } from './onboarding/EquipmentEditor';
import { SavedLocationsCard } from './quick/SavedLocations';
import { CustomExercisesCard } from './custom/CustomExerciseSheet';
import { fmtDate, shareOrDownload } from './util';

type Page = 'root' | 'equipment' | 'preferences' | 'backup' | 'about' | 'account';

/** Open Settings on Equipment, scrolled to the plates (the "Can't load this?" action). */
export function openPlateSettings() {
  try { sessionStorage.setItem('settingsPage', 'equipment'); sessionStorage.setItem('settingsFocus', 'plates'); } catch { /* private mode */ }
}
const VERSION = '2.0.0';

function Row({ label, value, onClick, danger }: { label: string; value?: ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <li><button type="button" className="list-row" onClick={onClick}>
      <span className={`grow${danger ? ' danger-text' : ''}`}>{label}</span>{value && <span className="val">{value}</span>}<ChevronRight className="chev" aria-hidden />
    </button></li>
  );
}

function Sub({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <main className="app">
      <div className="row"><button type="button" className="btn icon" aria-label="Back to settings" onClick={onBack}><ArrowLeft aria-hidden /></button><p className="eyebrow">Settings</p></div>
      <h1>{title}</h1>
      {children}
    </main>
  );
}

/** Settings and data (spec 3.7). */
export function Settings({ settings, onChanged }: { settings: AppSettings; onChanged: () => void }) {
  const [page, setPage] = useState<Page>(() => { try { return (sessionStorage.getItem('settingsPage') as Page) || 'root'; } catch { return 'root'; } });
  const [profile, setProfile] = useState<StoredProfile | null>(null);
  const [lastBackup, setLastBackup] = useState<string | undefined>();
  const [a2hs, setA2hs] = useState(false);
  useEffect(() => { try { sessionStorage.setItem('settingsPage', page); } catch { /* private mode */ } }, [page]);
  useEffect(() => { getProfile(db).then(setProfile); getMeta<string>(db, 'lastBackupAt').then(setLastBackup); }, [page]);
  const save = async (patch: Partial<AppSettings>) => { await saveSettings(db, patch); onChanged(); };
  const back = () => setPage('root');
  const accounts = accountEnabled();
  const acct = useAccount();
  const syncUi = useSyncUi();
  const inAccount = useStoredInAccount();
  if (!profile) return <main className="app" />;

  if (page === 'equipment') return <EquipmentPage profile={profile} onBack={back} />;
  if (page === 'backup') return <BackupPage onBack={back} onChanged={onChanged} />;
  if (page === 'account' && accounts) return <Sub title="Account" onBack={back}><AccountPanel /></Sub>;
  if (page === 'about') {
    return (
      <Sub title="Help, about and legal" onBack={back}>
        <Card className="stack"><h3>Finding your way around</h3>{TABS_HELP.map(([t, d]) => <p key={t}><b>{t}</b><br /><span className="muted">{d}</span></p>)}</Card>
        <Card className="stack mt12"><h3>Disclaimer</h3>{DISCLAIMER.map((d) => <p key={d} className="muted">{d}</p>)}</Card>
        <Card className="stack mt12"><h3>Privacy</h3>{accounts
          ? <p className="muted">Sign in to save your training to your account and use it on any phone. Without an account, it stays on this phone.</p>
          : <p className="muted">Nothing leaves this phone. There are no accounts and no servers; your backup file is yours.</p>}</Card>
        <Card className="stack mt12"><h3>Glossary</h3>{GLOSSARY.map(([t, d]) => <p key={t}><b>{t}</b><br /><span className="muted">{d}</span></p>)}</Card>
        <div className="about-brand mt16"><Lockup className="lockup lockup-sm" /><p className="muted">Version {VERSION}</p></div>
      </Sub>
    );
  }
  if (page === 'preferences') {
    return (
      <Sub title="Timers, warm-up and cues" onBack={back}>
        <div className="stack">
          <h3>Rest timer: main lifts</h3>
          <Segmented label="Rest for main lifts" value={settings.restDefaults.main} options={[120, 150, 180].map((s) => ({ value: s, label: `${s / 60} min` }))} onChange={(main) => save({ restDefaults: { ...settings.restDefaults, main } })} />
          <h3 className="mt16">Rest timer: other exercises</h3>
          <Segmented label="Rest for other exercises" value={settings.restDefaults.accessory} options={[60, 90, 120].map((s) => ({ value: s, label: `${s} s` }))} onChange={(accessory) => save({ restDefaults: { ...settings.restDefaults, accessory } })} />
          <h3 className="mt16">How you rate effort</h3>
          <Segmented label="Effort scale" value={settings.effortScale ?? 'rir'} options={[{ value: 'rir', label: 'Reps left' }, { value: 'rpe', label: 'RPE' }]} onChange={(effortScale) => save({ effortScale: effortScale === 'rir' ? undefined : effortScale })} />
          <p className="muted small mt8">RPE 10 is an all-out set, RPE 8 means 2 reps left. Both work the same way.</p>
          <label className="check card mt16"><input type="checkbox" checked={settings.generalWarmup} onChange={(e) => save({ generalWarmup: e.target.checked })} /><span>Show the general warm-up at the start of each session (ramp-up sets stay)</span></label>
          <label className="check card mt16"><input type="checkbox" checked={settings.sound} onChange={(e) => save({ sound: e.target.checked })} /><span>{canVibrate ? 'Sound and vibration' : 'Sound'} when rest ends</span></label>
          <h3 className="mt16">Cardio timer cues</h3>
          <label className="check card"><input type="checkbox" checked={settings.runBeep} onChange={(e) => save({ runBeep: e.target.checked })} /><span>Beep at each run and walk change, and for the last 3 seconds</span></label>
          {canVibrate && <label className="check card mt8"><input type="checkbox" checked={settings.runVibrate} onChange={(e) => save({ runVibrate: e.target.checked })} /><span>Vibrate at each change</span></label>}
        </div>
      </Sub>
    );
  }

  const eq = getEquipment(profile);
  const backupOld = !lastBackup || Date.now() - Date.parse(lastBackup) > 30 * 86400000;
  // No copy anywhere but this phone: the backup row leads until there is one.
  const atRisk = !lastBackup && !inAccount;
  const backupRow = <Row label="Backup and data" value={<span className={backupOld ? 'warn-text' : undefined}>{lastBackup ? `Last ${fmtDate(lastBackup)}` : 'Never backed up'}</span>} onClick={() => setPage('backup')} />;
  return (
    <main className="app">
      <h1>Settings</h1>
      {atRisk && <Card flush className="mt12"><ul className="list">{backupRow}</ul></Card>}
      <p className="eyebrow group-title">Preferences</p>
      <Card flush><ul className="list">
        <Row label="Timers, warm-up and cues" onClick={() => setPage('preferences')} />
        <Row label="Equipment and weights" value={eq.gymType === 'commercial' ? 'Commercial gym' : eq.gymType === 'home' ? 'Home gym' : 'Custom'} onClick={() => setPage('equipment')} />
      </ul></Card>
      <p className="muted small mt8">Goals, training days, cardio and Rebuild plan are in <a className="link inline" href={PLAN_SETTINGS_HASH}>Plan settings</a>.</p>
      <p className="eyebrow group-title">Display</p>
      <Card className="stack">
        <h3>Units</h3>
        <Segmented label="Units" value={settings.units} onChange={(units) => save({ units })} options={[{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }]} />
        <h3>Appearance</h3>
        <Segmented label="Appearance" value={settings.theme} onChange={(theme) => save({ theme })} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
      </Card>
      <p className="eyebrow group-title">Your data</p>
      <Card flush><ul className="list">
        {!atRisk && backupRow}
        {accounts && <Row label="Account" value={acct.status !== 'signed-in' ? 'Local-only' : needsAttention(syncUi) ? 'Needs a look' : 'Signed in'} onClick={() => setPage('account')} />}
        <Row label="How to add to Home Screen" onClick={() => setA2hs(true)} />
        <Row label="Help, about and legal" onClick={() => setPage('about')} />
      </ul></Card>
      {a2hs && <A2hsSheet platform={currentPlatform()} onClose={() => setA2hs(false)} />}
    </main>
  );
}

function EquipmentPage({ profile, onBack }: { profile: StoredProfile; onBack: () => void }) {
  const toast = useToast();
  const [eq, setEq] = useState<EquipmentProfile>(getEquipment(profile));
  const [ask, setAsk] = useState<string[] | null>(null);
  useEffect(() => {
    let focus: string | null = null;
    try { focus = sessionStorage.getItem('settingsFocus'); sessionStorage.removeItem('settingsFocus'); } catch { /* private mode */ }
    if (focus === 'plates') document.getElementById('plates')?.scrollIntoView({ block: 'start' });
  }, []);
  async function saveIt() {
    const bad = await impossibleInActive(db, eq);
    if (bad.length) return setAsk(bad);
    await updateEquipment(db, eq, { now: new Date().toISOString(), swapActive: false });
    toast({ message: 'Equipment saved. Weights adjust from your next session.' });
    onBack();
  }
  async function finish(swapActive: boolean) {
    const swapped = await updateEquipment(db, eq, { now: new Date().toISOString(), swapActive });
    setAsk(null);
    toast({ message: swapActive ? `Swapped ${Object.keys(swapped).length} exercise(s) for the rest of this cycle` : 'Equipment saved' });
    onBack();
  }
  return (
    <Sub title="Equipment and weights" onBack={onBack}>
      <div style={{ paddingBottom: 80 }}><EquipmentEditor value={eq} onChange={setEq} /><SavedLocationsCard /><CustomExercisesCard /></div>
      <div className="footer above-tabs"><div className="inner"><Button variant="primary" block disabled={!!equipmentError(eq)} onClick={saveIt}>Save equipment</Button></div></div>
      {ask && (
        <Sheet title={`${ask.length} exercise${ask.length > 1 ? 's need' : ' needs'} your old equipment. Swap them for the rest of this cycle?`} onClose={() => setAsk(null)}
          actions={<><Button variant="primary" block onClick={() => finish(true)}>Swap</Button><Button block onClick={() => finish(false)}>Keep for now</Button></>} hideCancel>
          <p className="muted">{ask.map((id) => getExercise(id).name).join(', ')}</p>
        </Sheet>
      )}
    </Sub>
  );
}

function BackupPage({ onBack, onChanged }: { onBack: () => void; onChanged: () => void }) {
  const toast = useToast();
  const inAccount = useStoredInAccount();
  const [lastBackup, setLastBackup] = useState<string | undefined>();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [pending, setPending] = useState<{ file: BackupFile; summary: MergeSummary } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const acct = useAccount();
  const [erase, setErase] = useState(false);
  const [eraseText, setEraseText] = useState('');
  const [il, setIl] = useState<IronLedgerImport | null>(null);
  const [ilCounts, setIlCounts] = useState<Awaited<ReturnType<typeof previewIronLedgerAgainst>> | null>(null);
  const [ilRunCounts, setIlRunCounts] = useState<Awaited<ReturnType<typeof previewIronLedgerRuns>> | null>(null);
  useEffect(() => {
    getMeta<string>(db, 'lastBackupAt').then(setLastBackup);
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  async function exportJson() {
    await exportBackupFile();
    setLastBackup(await getMeta<string>(db, 'lastBackupAt'));
    toast({ message: 'Backup saved' });
  }
  async function pick(f: File | undefined) {
    setError(null);
    if (!f) return;
    try {
      const file = parseBackup(await f.text());
      setPending({ file, summary: mergeSnapshots(await readSnapshot(db), file).summary });
    } catch (e) {
      setError(e instanceof BackupError ? e.message : "Couldn't read that file.");
    }
  }
  async function pickIronLedger(f: File | undefined) {
    setError(null);
    if (!f) return;
    try {
      const imp = readIronLedger(await f.text(), new Date().toISOString());
      setIlCounts(await previewIronLedgerAgainst(db, imp));
      setIlRunCounts(await previewIronLedgerRuns(db, imp));
      setIl(imp);
    } catch (e) {
      setError(e instanceof ImportError ? e.message : "Couldn't read that file.");
    }
  }
  const sessionChanges = ilCounts ? ilCounts.added + ilCounts.updated : il?.preview.sessions ?? 0;
  const runChanges = ilRunCounts ? ilRunCounts.added + ilRunCounts.updated : il?.runs.length ?? 0;
  const changes = sessionChanges + runChanges;
  async function applyIl() {
    if (!il) return;
    await applyIronLedger(db, il, new Date().toISOString());
    setIl(null);
    toast({ message: `Imported ${[sessionChanges ? `${sessionChanges} session${sessionChanges === 1 ? '' : 's'}` : '', runChanges ? `${runChanges} cardio session${runChanges === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')}` });
    onChanged();
  }
  async function apply(mode: 'merge' | 'replace') {
    if (!pending) return;
    await writeSnapshot(db, mode === 'merge' ? mergeSnapshots(await readSnapshot(db), pending.file).result : pending.file);
    setPending(null);
    toast({ message: 'Import complete' });
    onChanged();
  }
  const dates = pending?.file.logs.map((l) => l.date).sort() ?? [];
  const old = !lastBackup || Date.now() - Date.parse(lastBackup) > 30 * 86400000;
  return (
    <Sub title="Backup and data" onBack={onBack}>
      <Card className="stack">
        <p>Last backup: <b className={old ? 'warn-text' : undefined}>{lastBackup ? fmtDate(lastBackup) : 'never'}</b></p>
        <p className="muted">{inAccount ? 'Your training is also saved to your account. A backup file is your own copy, kept on your device.' : 'Your training is stored on this phone. Clearing browser data or losing your phone deletes it, so back up regularly.'}</p>
        <Button variant="primary" block onClick={exportJson}>Export backup</Button>
        <Button block onClick={async () => shareOrDownload(`liftcycle-sets-${new Date().toISOString().slice(0, 10)}.csv`, logsToCsv((await readSnapshot(db)).logs), 'text/csv')}>Export sets (CSV)</Button>
        <Button block onClick={async () => shareOrDownload(`liftcycle-cardio-${new Date().toISOString().slice(0, 10)}.csv`, runsToCsv((await readSnapshot(db)).runs ?? []), 'text/csv')}>Export cardio (CSV)</Button>
        <label className="btn block">Import backup<input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} /></label>
        {error && <Notice tone="danger" title="Couldn't import that file" role="alert">{error}</Notice>}
      </Card>
      <Card className="stack mt12">
        <h3>Import from FitRPG / Iron Ledger</h3>
        <p className="muted">Bring in your workout and cardio history. In FitRPG open Settings, tap "Export my data", then pick that file here. It's added to what you have; nothing is replaced.</p>
        <label className="btn block">Import from FitRPG / Iron Ledger<input type="file" accept="application/json,.json,text/csv,.csv" className="sr-only" onChange={(e) => pickIronLedger(e.target.files?.[0])} /></label>
        <p className="muted small">Also reads Strong and Hevy CSV exports.</p>
      </Card>
      <Card className="stack mt12">
        <h3>Protected storage</h3>
        <p className="muted">{persisted === null ? 'Not supported by this browser.' : persisted ? 'On: the browser keeps your data even when space is low.' : 'Off: the browser may clear data when space is low.'}</p>
        {persisted === false && <Button onClick={async () => setPersisted((await navigator.storage?.persist?.()) ?? false)}>Turn on</Button>}
      </Card>
      <Button variant="danger-soft" block className="mt24" onClick={() => setErase(true)}>Erase all data</Button>

      {pending && (
        <Sheet title="Import this backup?" onClose={() => setPending(null)} actions={<>
          <Button variant="primary" block onClick={() => apply('merge')}>Merge (newer wins)</Button>
          <Button block onClick={() => apply('replace')}>Replace everything</Button>
        </>}>
          <ul className="list muted num">
            <li className="row between" style={{ minHeight: 40 }}><span>Sessions</span><b>{pending.file.logs.length}</b></li>
            <li className="row between" style={{ minHeight: 40 }}><span>Cycles</span><b>{pending.file.mesocycles.length}</b></li>
            <li className="row between" style={{ minHeight: 40 }}><span>Cardio sessions</span><b>{pending.file.runs?.length ?? 0}</b></li>
            {dates.length > 0 && <li className="row between" style={{ minHeight: 40 }}><span>Dates</span><b>{fmtDate(dates[0])} – {fmtDate(dates[dates.length - 1])}</b></li>}
            <li className="row between" style={{ minHeight: 40 }}><span>New records</span><b>{pending.summary.added}</b></li>
            <li className="row between" style={{ minHeight: 40 }}><span>Newer in the file</span><b>{pending.summary.updated}</b></li>
          </ul>
          {pending.summary.archivedPlans > 0 && <p className="muted mt8">{pending.summary.archivedPlans} older plan(s) will be archived.</p>}
        </Sheet>
      )}
      {il && (
        <Sheet title="Import your FitRPG history?" onClose={() => setIl(null)} actions={
          <Button variant="primary" block disabled={!changes} onClick={applyIl}>{changes ? `Import ${[sessionChanges ? `${sessionChanges} session${sessionChanges > 1 ? 's' : ''}` : '', runChanges ? `${runChanges} cardio session${runChanges > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ')}` : 'Nothing new to import'}</Button>}>
          {il.preview.sessions || il.runs.length ? <IronLedgerPreview p={il.preview} counts={ilCounts ?? undefined} runCounts={ilRunCounts ?? undefined} /> : <p className="muted">No workouts or cardio found in this file.</p>}
        </Sheet>
      )}
      {erase && (
        <Sheet title="Erase all data?" onClose={() => { setErase(false); setEraseText(''); }} actions={
          <Button variant="danger" block disabled={eraseText !== 'ERASE'} onClick={async () => { if (acct.status === 'signed-in') await signOut(); await db.delete(); location.reload(); }}>Erase everything</Button>}>
          <p className="muted">This deletes every session, cycle and setting on this phone. Export a backup first if you want to keep it.{acct.status === 'signed-in' && ' It also signs you out here. Your account keeps its copy.'}</p>
          <label className="lbl mt12" htmlFor="erase" style={{ display: 'block' }}>Type ERASE to confirm</label>
          <input id="erase" className="text-input" autoComplete="off" value={eraseText} onChange={(e) => setEraseText(e.target.value)} />
        </Sheet>
      )}
    </Sub>
  );
}
