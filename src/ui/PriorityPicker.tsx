import { ALL_GROUPS } from '../engine';
import type { MuscleGroup } from '../engine';
import { Chip } from './components';
import { muscleName } from './charts/VolumeBars';

export const MAX_PRIORITIES = 3;

/** "What do you want to bring up?" Up to three muscles; `suggested` are marked as found in history. */
export function PriorityPicker({ value, onChange, suggested = [] }: {
  value: MuscleGroup[]; onChange: (v: MuscleGroup[]) => void; suggested?: MuscleGroup[];
}) {
  const toggle = (g: MuscleGroup) => onChange(value.includes(g) ? value.filter((x) => x !== g) : value.length >= MAX_PRIORITIES ? value : [...value, g]);
  return (
    <div className="stack" data-testid="priority-picker">
      <div className="pill-row" role="group" aria-label="Priority muscles" style={{ flexWrap: 'wrap', gap: 8, display: 'flex' }}>
        {ALL_GROUPS.map((g) => (
          <Chip key={g} pressed={value.includes(g)} onClick={() => toggle(g)} disabled={!value.includes(g) && value.length >= MAX_PRIORITIES}>
            {muscleName(g)}{suggested.includes(g) ? ' ·' : ''}
          </Chip>
        ))}
      </div>
      <p className="muted small">
        Up to {MAX_PRIORITIES}. Priority muscles start at least 2 sets above the minimum and never get less than the rest.
        {suggested.length > 0 && ` Marked with a dot: lagging in your history (${suggested.map(muscleName).join(', ')}).`}
      </p>
    </div>
  );
}
