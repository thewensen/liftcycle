import { useEffect, useState } from 'react';
import { ExternalLink, Info, WifiOff } from 'lucide-react';
import { howToFor, watchHowUrl } from '../../engine/howto';
import { Sheet } from './Sheet';

/** Tracks the browser's online state. The cues work offline; only the video search needs a connection. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

function CueList({ title, items, ordered }: { title: string; items: string[]; ordered?: boolean }) {
  const List = ordered ? 'ol' : 'ul';
  return (
    <>
      <h3 className="mt16">{title}</h3>
      <List className="cues">{items.map((c) => <li key={c}>{c}</li>)}</List>
    </>
  );
}

/** Bottom sheet with setup, execution, mistakes, muscles and a "Watch how" search link. Cues are bundled, so it works offline. */
export function ExerciseInfoSheet({ exerciseId, onClose, cancelLabel = 'Close' }: { exerciseId: string; onClose: () => void; cancelLabel?: string }) {
  const online = useOnline();
  const h = howToFor(exerciseId);
  return (
    <Sheet title={h.name} onClose={onClose} cancelLabel={cancelLabel}
      actions={online ? (
        <a className="btn block" href={watchHowUrl(h.name)} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={20} aria-hidden />Watch how<span className="sr-only"> (opens YouTube in a new tab)</span>
        </a>
      ) : (
        <p className="muted small offline-note"><WifiOff size={16} aria-hidden /> Watch how needs an internet connection. The steps above work offline.</p>
      )}>
      <p className="muted" data-testid="info-muscles">
        <b>Works:</b> {h.primary.join(', ')}{h.secondary.length > 0 && <> · <span>Helps: {h.secondary.join(', ')}</span></>}
      </p>
      {h.setup.length === 0 && h.execution.length === 0 ? (
        <p className="muted mt16" data-testid="no-cues">No cues yet: this is your own exercise.</p>
      ) : (<>
        <CueList title="Set up" items={h.setup} ordered />
        <CueList title="How to do it" items={h.execution} ordered />
        <CueList title="Common mistakes" items={h.mistakes} />
      </>)}
      <p className="muted small mt16">General guidance, not personal coaching. Start light and stop if something hurts.</p>
    </Sheet>
  );
}

/** (i) button. Controlled with `onOpen`, or self-contained (renders its own sheet) without it. */
export function ExerciseInfoButton({ exerciseId, name, onOpen }: { exerciseId: string; name: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn icon info-btn" aria-label={`How to do ${name}`} onClick={() => (onOpen ? onOpen() : setOpen(true))}>
        <Info size={22} aria-hidden />
      </button>
      {open && <ExerciseInfoSheet exerciseId={exerciseId} onClose={() => setOpen(false)} />}
    </>
  );
}
