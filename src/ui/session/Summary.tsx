import { CheckCircle2, Trophy } from 'lucide-react';
import { getExercise } from '../../engine';
import type { NextStep } from '../../engine';
import { nextStepCopy } from '../copy';
import type { PR } from '../../data/app';
import { Badge, Button, Card } from '../components';
import { useStoredInAccount } from '../account/storedIn';
import { useUnits } from '../util';

export interface SummaryData {
  minutes: number;
  sets: number;
  planned: number;
  prs: PR[];
  below: string[];
  /** One "Next time" step per exercise logged. */
  next?: NextStep[];
  lightDay: boolean;
  deload: boolean;
}

/** Session summary (spec 3.3): duration, sets, PR cards, below-target list in a neutral tone. */
export function Summary({ data, onDone }: { data: SummaryData; onDone: () => void }) {
  const u = useUnits();
  const inAccount = useStoredInAccount();
  return (
    <main className="app with-footer">
      <p className="eyebrow">Session saved</p>
      <h1>Session done</h1>
      <div className="row mt12" style={{ gap: 12 }}>
        <Card className="grow"><p className="eyebrow">Time</p><p className="display num">{data.minutes}<span className="muted"> min</span></p></Card>
        <Card className="grow"><p className="eyebrow">Sets</p><p className="display num">{data.sets}<span className="muted"> / {data.planned}</span></p></Card>
      </div>
      {data.prs.length > 0 && (
        <section className="stack mt16">
          <h3>New bests</h3>
          {data.prs.map((p) => (
            <Card key={p.exerciseId + p.kind} className="row" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <Trophy color="var(--go)" aria-hidden />
              <div className="grow">
                <Badge tone="go">New best!</Badge>
                <p className="mt8"><b>{getExercise(p.exerciseId).name} {p.kind === 'e1rm' ? 'estimated max' : 'heaviest set'} {u.fmt(Math.round(p.value * 2) / 2)}</b></p>
                <p className="muted num">Was {u.fmt(Math.round(p.previous * 2) / 2)}</p>
              </div>
            </Card>
          ))}
        </section>
      )}
      {data.below.length > 0 && (
        <Card className="mt16">
          <h3>Below target today</h3>
          <ul className="muted" style={{ margin: '8px 0 0', paddingLeft: 18 }}>{data.below.map((b) => <li key={b}>{b}</li>)}</ul>
          <p className="muted mt8">That's normal. The plan adjusts next time.</p>
        </Card>
      )}
      {data.next && data.next.length > 0 && (
        <Card className="mt16">
          <h3>Next time</h3>
          <ul className="stack" style={{ margin: '8px 0 0', paddingLeft: 0, listStyle: 'none' }}>
            {data.next.map((n) => (
              <li key={n.exerciseId}><b>{getExercise(n.exerciseId).name}</b><br /><span className="muted num">{nextStepCopy(n, u.fmt)}</span></li>
            ))}
          </ul>
        </Card>
      )}
      {(data.lightDay || data.deload) && <p className="muted mt16">{data.deload ? 'Deload session done: recovery is part of getting stronger.' : 'Light day done: the habit counts.'}</p>}
      <p className="row mt16 go-text"><CheckCircle2 aria-hidden />{inAccount ? 'Saved. It will sync to your account.' : 'Saved on this phone'}</p>
      <div className="footer"><div className="inner"><Button variant="primary" block onClick={onDone}>Done</Button></div></div>
    </main>
  );
}
