const VALUES = [0, 1, 2, 3, 4];

export type EffortScale = 'rir' | 'rpe';

/** Effort as the user reads it: "2 left" or "RPE 8" (RPE = 10 - reps left; 4+ left = RPE 6 or less). Stored as RIR. */
export function effortLabel(rir: number, scale: EffortScale = 'rir'): string {
  if (scale === 'rpe') return rir >= 4 ? 'RPE ≤6' : `RPE ${10 - rir}`;
  return rir >= 4 ? '4+ left' : `${rir} left`;
}

/** "Reps left": 0, 1, 2, 3, 4+ (or RPE 10, 9, 8, 7, ≤6) as five equal 48 px buttons. The value is always RIR. */
export function RirPicker({ value, onChange, scale = 'rir' }: { value: number | undefined; onChange: (v: number) => void; scale?: EffortScale }) {
  const rpe = scale === 'rpe';
  return (
    <div className="rir" role="group" aria-label={rpe ? 'Effort (RPE)' : 'Reps left in the tank'}>
      <span className="rl" aria-hidden>{rpe ? 'RPE' : 'Reps left'}</span>
      {VALUES.map((v) => (
        <button type="button" key={v} aria-pressed={value !== undefined && Math.min(4, value) === v} onClick={() => onChange(v)}
          aria-label={rpe ? (v === 4 ? 'RPE 6 or less' : `RPE ${10 - v}`) : v === 4 ? '4 or more reps left' : `${v} reps left`}>
          {rpe ? (v === 4 ? '≤6' : 10 - v) : v === 4 ? '4+' : v}
        </button>
      ))}
    </div>
  );
}
