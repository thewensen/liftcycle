import { toBackup } from '../../data/backup';
import { readSnapshot, setMeta } from '../../data/db';
import { db } from '../../data/instance';
import { shareOrDownload } from '../util';

/** The Settings, Backup and data export, reused by the sync sheets ("Download a backup first"). */
export async function exportBackupFile(): Promise<void> {
  const now = new Date().toISOString();
  await shareOrDownload(`liftcycle-backup-${now.slice(0, 10)}.json`, JSON.stringify(toBackup(await readSnapshot(db), now)), 'application/json');
  await setMeta(db, 'lastBackupAt', now);
}
