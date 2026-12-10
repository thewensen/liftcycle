import { getExercise, OUTGROWN_REASON } from '../../engine';
import type { Prescription } from '../../engine';
import { Notice } from './Card';

/** Lifts held at the safety cap with their reps maxed out (strict cap rule). */
export const outgrownLifts = (rx: Prescription[]) => rx.filter((p) => p.reasons.includes(OUTGROWN_REASON));

/** Open Settings -> Equipment and weights. `before` runs first (e.g. pause the session). */
export function openEquipmentSettings(before?: () => void) {
  try { sessionStorage.setItem('settingsPage', 'equipment'); } catch { /* storage blocked */ }
  before?.();
  location.hash = '/settings';
}

/** Gentle hint shown when a lift can't get heavier without breaking the per-session safety cap. */
export function OutgrownHint({ rx, onOpen }: { rx: Prescription[]; onOpen?: () => void }) {
  const held = outgrownLifts(rx);
  if (!held.length) return null;
  return (
    <div className="mt12" data-testid="outgrown-hint">
      <Notice tone="info" title="You've outgrown this weight.">
        {held.map((p) => getExercise(p.exerciseId).name).join(', ')}: reps are maxed and the next jump is bigger than the safe step.
        Smaller dumbbells or plates (e.g. microplates) let you keep progressing.{' '}
        <button type="button" className="link" onClick={() => openEquipmentSettings(onOpen)}>Edit equipment</button>
      </Notice>
    </div>
  );
}
