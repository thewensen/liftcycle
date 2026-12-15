// Plan settings, "Plan type" (spec 2.1): App-built or Custom, with Edit / Resume / switch back.
import { useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import type { CustomTemplate, Mesocycle } from '../../engine';
import { getActiveMeso, getProfile, saveTemplateDraft, switchToAppBuilt } from '../../data/app';
import type { StoredProfile } from '../../data/backup';
import { db } from '../../data/instance';
import { Badge, Button, Card, Notice, Segmented, Sheet, Skeleton, useToast } from '../components';

export const CUSTOM_HASH = '#/plan/custom';
const summary = (t: CustomTemplate) => `${t.days.length} days · ${t.days.reduce((a, d) => a + d.exercises.length, 0)} exercises`;

export function PlanTypeCard({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [state, setState] = useState<{ meso: Mesocycle | null; profile: StoredProfile | null } | null>(null);
  const [error, setError] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const load = () => Promise.all([getActiveMeso(db), getProfile(db)]).then(([meso, profile]) => setState({ meso, profile })).catch(() => setError(true));
  useEffect(() => { load(); }, []);
  if (error) return <Notice tone="danger" title="Couldn't load your plan type. Try again." action={<Button onClick={() => { setError(false); load(); }}>Try again</Button>} />;
  if (!state) return <Skeleton blocks={[120]} />;
  const { meso, profile } = state;
  const custom = meso?.authoring === 'custom' && !!meso.template;
  const draft = profile?.customTemplateDraft;
  const open = async (t?: CustomTemplate) => {
    if (t) await saveTemplateDraft(db, t, new Date().toISOString());
    location.hash = CUSTOM_HASH;
  };

  return (
    <Card className="stack" data-testid="plan-type">
      <div className="row"><h3 className="grow">Plan type</h3>{custom && draft && <Badge tone="warn">Draft</Badge>}</div>
      <Segmented label="Plan type" value={custom ? 'custom' : 'app'} onChange={(v) => { if (v === 'app' && custom) setConfirm(true); if (v === 'custom' && !custom) void open(); }}
        options={[{ value: 'app', label: 'App-built' }, { value: 'custom', label: 'Custom' }]} />
      {custom ? (
        <>
          <p className="muted num">{summary(meso!.template!)}. You pick the exercises. The app sets weights.</p>
          <Button block icon={<Pencil aria-hidden />} onClick={() => open(draft ?? meso!.template)}>{draft ? 'Resume editing' : 'Edit'}</Button>
        </>
      ) : (
        <>
          <p className="muted">The app picks exercises, sets and loads.</p>
          {profile?.pendingTemplate && <p className="small"><Badge tone="accent">Custom plan from your next cycle</Badge></p>}
          {draft ? (
            <div className="row"><Badge tone="warn">Draft</Badge><Button className="grow" onClick={() => open()}>{draft.derivedFrom ? 'Restore my custom plan' : 'Resume'}</Button></div>
          ) : (
            <Button block variant="ghost" onClick={() => open()}>Customise this plan</Button>
          )}
        </>
      )}
      {confirm && (
        <Sheet title="Switch to app-built?" onClose={() => !busy && setConfirm(false)} cancelLabel="Keep my custom plan" actions={
          <Button variant="primary" block loading={busy} onClick={async () => {
            setBusy(true);
            const r = await switchToAppBuilt(db, new Date().toISOString());
            setBusy(false);
            if (!r.ok) { setFailed(r.reason); return; }
            setConfirm(false);
            toast({ message: 'App-built plan restored' });
            await load();
            onChanged();
          }}>Switch to app-built</Button>}>
          <p className="muted">The app rebuilds sessions you haven't done. Logged sessions and weights stay. We keep your custom plan so you can switch back.</p>
          {failed && <Notice tone="danger" title={failed} />}
        </Sheet>
      )}
    </Card>
  );
}
