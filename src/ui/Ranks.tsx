import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { RANK_FROM, RANKS } from '../engine';
import type { LiftGroup, LiftRank, LoggedSession, Rank, RankedLift } from '../engine';
import { liftRanks, updateProfile } from '../data/app';
import type { StoredProfile } from '../data/backup';
import { db } from '../data/instance';
import { Button, Card, Segmented, Sheet, Stepper } from './components';
import { useUnits } from './util';

export const RANK_LABEL: Record<Rank, string> = { iron: 'Iron', bronze: 'Bronze', silver: 'Silver', gold: 'Gold', platinum: 'Platinum', diamond: 'Diamond' };
export const RANKED_LIFT_LABEL: Record<RankedLift, string> = { squat: 'Squat', deadlift: 'Deadlift', rdl: 'Romanian deadlift', bench: 'Bench press', ohp: 'Overhead press', row: 'Barbell row', pull_up: 'Pull-ups' };
const GROUP_LABEL: Record<LiftGroup, string> = { men: 'Men', women: 'Women' };

/** The mark differs per rank, so colour is never the only cue. */
const MARK: Record<Rank, string> = {
  iron: 'M11 17h10',
  bronze: 'M11 19l5-5 5 5',
  silver: 'M11 16l5-5 5 5M11 21.5l5-5 5 5',
  gold: 'M11 13.5l5-5 5 5M11 18.5l5-5 5 5M11 23.5l5-5 5 5',
  platinum: 'M16 8.5l2.2 4.8 5.2.6-3.9 3.5 1.1 5.1-4.6-2.6-4.6 2.6 1.1-5.1-3.9-3.5 5.2-.6z',
  diamond: 'M12 10h8l3.5 4.5L16 23.5l-7.5-9zM8.5 14.5h15',
};

/** Rank emblem. Decorative: always shown beside the rank's name. */
export function RankShield({ rank, size = 32 }: { rank: Rank; size?: number }) {
  return (
    <svg className="rank-shield" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M16 1.5l12.5 4v10.8c0 6.9-5 11.7-12.5 14.2C8.500 28 3.5 23.2 3.5 16.300V5.5z" fill={`var(--rank-${rank})`} />
      <path d={MARK[rank]} fill="none" stroke="var(--rank-mark)" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Position on the shared scale; the lines are where each rank starts. Full = Diamond. */
function RankBar({ score }: { score: number }) {
  return (
    <span className="rank-bar" aria-hidden>
      <span className="fill" style={{ width: `${Math.min(1, score) * 100}%` }} />
      {RANKS.slice(1, -1).map((r) => <span key={r} className="tick" style={{ left: `${RANK_FROM[r] * 100}%` }} />)}
    </span>
  );
}

/** Bodyweight and comparison group: the two things a rank needs. */
function RankSetup({ profile, onClose, onSaved }: { profile: StoredProfile; onClose: () => void; onSaved: () => void }) {
  const [group, setGroup] = useState<LiftGroup | null>(profile.rankGroup ?? null);
  const [bw, setBw] = useState(profile.bodyweight ?? 75);
  return (
    <Sheet title="Compare your lifts" onClose={onClose} actions={
      <Button variant="primary" block disabled={!group} onClick={async () => { await updateProfile(db, { rankGroup: group!, bodyweight: bw }, new Date().toISOString()); onSaved(); }}>Save</Button>
    }>
      <div className="stack">
        <h3>Compare me with</h3>
        <Segmented label="Compare me with" value={group} onChange={setGroup} options={(['men', 'women'] as const).map((g) => ({ value: g, label: GROUP_LABEL[g] }))} />
        <p className="muted small">Competition results are split this way. It's only used for ranks and never changes your plan.</p>
        <h3>Bodyweight</h3>
        <Stepper label="Bodyweight" unit="kg" value={bw} min={30} step={(v, d) => Math.min(250, Math.max(30, v + d))} onChange={(v) => setBw(Math.min(250, v))} describe={(v) => `Bodyweight ${v} kg`} />
      </div>
    </Sheet>
  );
}

function useAmount() {
  const u = useUnits();
  const half = (x: number) => Math.round(x * 2) / 2;
  return {
    value: (r: LiftRank, x: number) => (r.unit === 'kg' ? u.fmt(half(x)) : `${Math.round(x)} rep${Math.round(x) === 1 ? '' : 's'}`),
    // Rounded up, so reaching the number shown always earns the rank.
    target: (r: LiftRank, x: number) => (r.unit === 'kg' ? u.fmt(Math.ceil(x * 2 - 1e-6) / 2) : `${x} rep${x === 1 ? '' : 's'}`),
  };
}

function RankDetail({ r, profile, onClose }: { r: LiftRank; profile: StoredProfile; onClose: () => void }) {
  const a = useAmount();
  return (
    <Sheet title={RANKED_LIFT_LABEL[r.lift]} onClose={onClose} cancelLabel="Close">
      <p className="row"><RankShield rank={r.rank} size={40} /><span><b>{RANK_LABEL[r.rank]}</b><br /><span className="muted num">{r.unit === 'kg' ? `Best estimated max ${a.value(r, r.value)}` : `Best set ${a.value(r, r.value)}`}</span></span></p>
      {r.beats !== undefined && <p className="mt12">Stronger than about <b className="num">{r.beats}%</b> of {profile.rankGroup} your size who compete in powerlifting. Most people in a gym never compete, so this is a tough crowd.</p>}
      <ul className="list mt12" aria-label="Ranks">{[...r.ladder].reverse().map((l) => (
        <li key={l.rank} className={`rank-step${l.rank === r.rank ? ' on' : ''}`} aria-current={l.rank === r.rank || undefined}>
          <RankShield rank={l.rank} size={26} /><span className="grow">{RANK_LABEL[l.rank]}{l.rank === r.rank ? ' · you' : ''}</span>
          <span className="num">{l.at > 0 ? `from ${a.target(r, l.at)}` : 'start'}</span>
        </li>
      ))}</ul>
      <p className="muted small mt12">{r.source === 'competition'
        ? `Diamond is a typical competitor at ${profile.bodyweight} kg. Based on OpenPowerlifting results from drug-tested meets.`
        : r.lift === 'pull_up'
          ? 'An estimate: there are no competition results for pull-ups. Silver is the pass mark and Diamond full marks in the US Marine Corps fitness test.'
          : `An estimate: there are no competition results for this lift, so its ranks are set as a share of the ${r.lift === 'rdl' ? 'deadlift' : 'bench press'} ranks.`}</p>
    </Sheet>
  );
}

/** Strength ranks on Progress: an overall rank, then every lift on one scale, so the bars also show balance. */
export function Ranks({ logs, profile, onChanged }: { logs: LoggedSession[]; profile: StoredProfile | null; onChanged: () => void }) {
  const a = useAmount();
  const [setup, setSetup] = useState(false);
  const [open, setOpen] = useState<LiftRank | null>(null);
  if (!profile) return null;
  const s = liftRanks(logs, profile);
  const sheet = setup && <RankSetup profile={profile} onClose={() => setSetup(false)} onSaved={() => { setSetup(false); onChanged(); }} />;
  if (!s) {
    return (
      <Card className="mt12 stack" data-testid="ranks">
        <h3>Rank your lifts</h3>
        <p className="muted">See how you compare with other lifters your size, from Iron to Diamond, and which lift is behind.</p>
        <Button onClick={() => setSetup(true)}>Show my ranks</Button>
        {sheet}
      </Card>
    );
  }
  const missing = s.unranked.map((l) => RANKED_LIFT_LABEL[l]).join(', ');
  return (
    <Card className="mt12" data-testid="ranks">
      {s.overall ? (
        <div className="row"><RankShield rank={s.overall.rank} size={56} /><div className="grow"><p className="eyebrow">Overall rank</p><h2>{RANK_LABEL[s.overall.rank]}</h2></div></div>
      ) : <h3>Your ranks</h3>}
      {s.overall && <p className="muted mt8">{s.behind ? `${RANKED_LIFT_LABEL[s.behind]} is furthest behind your other lifts.` : 'Your lifts are well balanced.'}</p>}
      {s.lifts.length > 0 && <ul className="list mt8">{s.lifts.map((r) => (
        <li key={r.lift}><button type="button" className="rank-row" onClick={() => setOpen(r)}>
          <RankShield rank={r.rank} size={30} />
          <span className="grow">
            <span className="row between"><b>{RANKED_LIFT_LABEL[r.lift]}</b><span className="num">{a.value(r, r.value)}</span></span>
            <RankBar score={r.score} />
            <span className="muted small num">{RANK_LABEL[r.rank]}{r.next ? ` · ${RANK_LABEL[r.next.rank]} at ${a.target(r, r.next.at)}` : ' · top rank'}{r.source === 'estimate' ? ' · estimate' : ''}</span>
          </span>
          <ChevronRight className="chev" size={18} aria-hidden />
        </button></li>
      ))}</ul>}
      {missing && <p className="muted small mt8">Not ranked yet: {missing}. {s.overall ? 'Log a hard set of 10 reps or fewer to add one.' : 'Three ranked lifts give you an overall rank.'}</p>}
      <button type="button" className="link" onClick={() => setSetup(true)}>Compared with {profile.rankGroup} at {profile.bodyweight} kg. Change</button>
      {sheet}
      {open && <RankDetail r={open} profile={profile} onClose={() => setOpen(null)} />}
    </Card>
  );
}
