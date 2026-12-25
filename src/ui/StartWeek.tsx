import { useState } from 'react';
import { startWeekOptions, waitingFor } from '../engine';
import type { Mesocycle } from '../engine';
import { setPlanStart } from '../data/app';
import { db } from '../data/instance';
import { Button, Notice, Segmented, Sheet, useToast } from './components';
import { fmtDay, fmtShort, localDay } from './util';

/** Choose the week a plan starts: this week (null) or one of the next Mondays. */
export function StartWeekPicker({ value, onChange }: { value: string | null; onChange: (startsOn: string | null) => void }) {
  const [thisWeek, ...later] = startWeekOptions(localDay(new Date()));
  return (
    <Segmented label="Starting week" scroll value={value ?? thisWeek} onChange={(d) => onChange(d === thisWeek ? null : d)}
      options={[{ value: thisWeek, label: 'This week' }, ...later.map((d) => ({ value: d, label: fmtShort(`${d}T12:00:00`), aria: `Week of ${fmtDay(d)}` }))]} />
  );
}

/** "Your plan starts Mon 28 Dec", with a way to change it. Nothing once the plan has started. */
export function PlanStartNotice({ meso }: { meso: Mesocycle }) {
  const toast = useToast();
  const startsOn = waitingFor(meso, localDay(new Date()));
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  if (!startsOn) return null;
  return (
    <div className="mt12" data-testid="plan-start">
      <Notice tone="info" title={`Your lifting plan starts ${fmtDay(startsOn)}`} action={<Button size="sm" onClick={() => { setPick(startsOn); setOpen(true); }}>Change</Button>}>
        No lifting days are planned until then.
      </Notice>
      {open && (
        <Sheet title="When does your plan start?" onClose={() => setOpen(false)} actions={
          <Button variant="primary" block onClick={async () => {
            await setPlanStart(db, pick, new Date().toISOString());
            setOpen(false);
            toast({ message: pick ? `Your plan starts ${fmtDay(pick)}` : 'Your plan starts this week' });
          }}>Save</Button>}>
          <StartWeekPicker value={pick} onChange={setPick} />
        </Sheet>
      )}
    </div>
  );
}
