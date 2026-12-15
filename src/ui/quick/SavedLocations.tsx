// Settings, Equipment: saved locations for the Quick workout (rename, delete).
import { useEffect, useState } from 'react';
import { MapPin, Trash2 } from 'lucide-react';
import type { SavedLocation } from '../../engine';
import { deleteLocation, listLocations, saveLocation } from '../../data/app';
import { db } from '../../data/instance';
import { Button, Card, Sheet, useToast } from '../components';
import { equipmentSummary } from './QuickWorkout';

export function SavedLocationsCard() {
  const toast = useToast();
  const [list, setList] = useState<SavedLocation[] | null>(null);
  const [error, setError] = useState(false);
  const [rename, setRename] = useState<SavedLocation | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const load = () => listLocations(db).then(setList).catch(() => setError(true));
  useEffect(() => { load(); }, []);
  return (
    <Card className="stack mt12" data-testid="saved-locations">
      <h3>Saved locations</h3>
      {error && <p className="muted">Couldn't load your locations.</p>}
      {list && list.length === 0 && <p className="muted">Save one from a Quick workout, for a hotel gym or home.</p>}
      {list && list.length > 0 && (
        <ul className="list">
          {list.map((l) => (
            <li key={l.id} className="row" style={{ minHeight: 56 }}>
              <MapPin aria-hidden />
              <button type="button" className="list-row grow" aria-label={`Rename ${l.name}`} onClick={() => { setRename(l); setName(l.name); setErr(null); }}>
                <span className="grow"><b>{l.name}</b><br /><span className="muted small">{equipmentSummary(l.equipment)}</span></span>
              </button>
              <button type="button" className="btn icon" aria-label={`Delete ${l.name}`} onClick={async () => { await deleteLocation(db, l.id); toast({ message: `Deleted ${l.name}` }); load(); }}><Trash2 aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      {rename && (
        <Sheet title="Rename location" onClose={() => setRename(null)} actions={<Button variant="primary" block onClick={async () => {
          const r = await saveLocation(db, rename.id, name, rename.equipment, new Date().toISOString());
          if (!r.ok) { setErr(r.message); return; }
          setRename(null); load();
        }}>Save</Button>}>
          <label className="lbl" htmlFor="loc-rename">Name</label>
          <input id="loc-rename" className="text-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'loc-rename-err' : undefined} />
          {err && <p id="loc-rename-err" className="field-error" role="alert">{err}</p>}
        </Sheet>
      )}
    </Card>
  );
}
