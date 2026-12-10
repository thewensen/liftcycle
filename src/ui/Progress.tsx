import { useEffect, useState } from 'react';
import { getExercise } from '../engine';
import type { LiftState } from '../engine';
import { db } from '../data/instance';
import { kg } from './util';

export function Progress() {
  const [lifts, setLifts] = useState<LiftState[] | null>(null);
  useEffect(() => { db.lifts.toArray().then(setLifts); }, []);
  if (!lifts) return <main className="screen"><p className="muted">Loading…</p></main>;
  const main = lifts.filter((l) => getExercise(l.exerciseId).main);
  const acc = lifts.filter((l) => !getExercise(l.exerciseId).main);
  return (
    <main className="screen">
      <h1>Progress</h1>
      <h2>Main lifts</h2>
      <table className="table">
        <thead><tr><th>Lift</th><th>Est. 1RM</th><th>Last load</th><th>Track</th></tr></thead>
        <tbody>
          {main.map((l) => (
            <tr key={l.exerciseId}>
              <td>{getExercise(l.exerciseId).name}{l.painFlag ? ' (pain)' : ''}</td>
              <td>{l.e1rm ? `${kg(Math.round(l.e1rm * 2) / 2)}${l.track === 'novice' ? ' (rough)' : ''}` : '–'}</td>
              <td>{kg(l.workingLoad)}</td>
              <td>{l.track === 'novice' ? 'Beginner' : 'Main'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {acc.length > 0 && (
        <>
          <h2>Accessories</h2>
          <table className="table">
            <thead><tr><th>Exercise</th><th>Working load</th></tr></thead>
            <tbody>{acc.map((l) => <tr key={l.exerciseId}><td>{getExercise(l.exerciseId).name}</td><td>{kg(l.workingLoad)}</td></tr>)}</tbody>
          </table>
        </>
      )}
      <p className="muted">Estimated 1RM is calculated from your logged sets and reps in reserve. It is not a tested max.</p>
    </main>
  );
}
