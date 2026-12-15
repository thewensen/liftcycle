import { getExercise, OUTGROWN_REASON } from '../../engine';
import type { Prescription } from '../../engine';
import { Notice } from './Card';

/** Lifts that have added many reps because the next weight their equipment offers is too big a jump. */
export const outgrownLifts = (rx: Prescription[]) => rx.filter((p) => p.reasons.includes(OUTGROWN_REASON));

/** Open Settings -> Equipment and weights. `before` runs first (e.g. pause the session). */
export function openEquipmentSettings(before?: () => void) {
  try { sessionStorage.setItem('settingsPage', 'equipment'); } catch { /* storage blocked */ }
  before?.();
  location.hash = '/settings';
}

/** Gentle advice when the next equipment step is too big a jump for a lift (advice only). */
export function OutgrownHint({ rx, onOpen }: { rx: Prescription[]; onOpen?: () => void }) {
  const held = outgrownLifts(rx);
  if (!held.length) return null;
  return (
    <div className="mt12" data-testid="outgrown-hint">
      <Notice tone="info" title="You've outgrown this weight.">
        {held.map((p) => getExercise(p.exerciseId).name).join(', ')}: you're well past the rep range and the next weight is a big jump.
        Smaller dumbbells or plates (e.g. microplates) let you keep progressing.{' '}
        <button type="button" className="link" onClick={() => openEquipmentSettings(onOpen)}>Edit equipment</button>
      </Notice>
    </div>
  );
}
