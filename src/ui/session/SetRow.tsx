import { Check, Flag, Trash2 } from 'lucide-react';
import type { SetEntry } from './draft';
import { useUnits } from '../util';

/** 56 px set row: number dot, "72.5 kg × 6", reps-left meta. Done rows can be edited or deleted. */
export function SetRow({ n, e, range, current, editing, onEdit, onDelete, bodyweight }: {
  /** Planned reps as shown, e.g. "6–8". */
  n: number; e: SetEntry; range?: string; current: boolean; editing: boolean; onEdit: () => void; onDelete: () => void; bodyweight: boolean;
}) {
  const u = useUnits();
  const what = bodyweight ? `${e.reps} reps` : `${u.fmt(e.load)} × ${e.reps}`;
  const plan = bodyweight ? `${range ?? e.targetReps} reps` : `${u.fmt(e.target)} × ${range ?? e.reps}`;
  if (!e.done) {
    return (
      <div className={`set${current ? ' cur' : ''}`} aria-current={current ? 'step' : undefined}>
        <span className="n">{n}</span><span>{plan}</span>{current && <span className="meta">now</span>}
      </div>
    );
  }
  return (
    <div className="set-wrap">
      <button type="button" className={`set done${editing ? ' cur' : ''}`} onClick={onEdit} aria-label={`Set ${n}: ${what}. Edit`}>
        <span className="n"><Check size={16} strokeWidth={3} aria-hidden /></span><b>{what}</b>
        <span className="meta">
          {e.pain && <><Flag size={16} color="var(--danger)" aria-hidden /><span className="sr-only">pain flagged</span></>}
          {e.rir !== undefined ? `${e.rir >= 4 ? '4+' : e.rir} left` : ''}
        </span>
      </button>
      <button type="button" className="set del" style={{ flex: 'none', width: 48, justifyContent: 'center' }} onClick={onDelete} aria-label={`Delete set ${n}`}>
        <Trash2 size={20} aria-hidden />
      </button>
    </div>
  );
}
