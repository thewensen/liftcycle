const VALUES = [0, 1, 2, 3, 4];

/** "Reps left": 0, 1, 2, 3, 4+ as five equal 48 px buttons. */
export function RirPicker({ value, onChange }: { value: number | undefined; onChange: (v: number) => void }) {
  return (
    <div className="rir" role="group" aria-label="Reps left in the tank">
      <span className="rl" aria-hidden>Reps left</span>
      {VALUES.map((v) => (
        <button type="button" key={v} aria-pressed={value !== undefined && Math.min(4, value) === v} onClick={() => onChange(v)}
          aria-label={v === 4 ? '4 or more reps left' : `${v} reps left`}>
          {v === 4 ? '4+' : v}
        </button>
      ))}
    </div>
  );
}
