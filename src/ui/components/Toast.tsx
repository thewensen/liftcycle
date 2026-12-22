import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface ToastMsg { id: number; message: string; undo?: () => void; action?: { label: string; run: () => void } }
const DismissCtx = createContext<() => void>(() => {});
const Ctx = createContext<(t: Omit<ToastMsg, 'id'>) => void>(() => {});

export const useToast = () => useContext(Ctx);
/** Clears the current toast (a sheet does this when it opens, so an old message never covers its question). */
export const useDismissToast = () => useContext(DismissCtx);

/** Bottom toast just above the dock: 3 s (4 s with Undo or an action), then fades. role="status". */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const [leaving, setLeaving] = useState(false);
  const n = useRef(0);
  const show = useCallback((t: Omit<ToastMsg, 'id'>) => setMsg({ ...t, id: ++n.current }), []);
  const dismiss = useCallback(() => setMsg(null), []);
  useEffect(() => {
    if (!msg) return;
    const ms = msg.undo || msg.action ? 4000 : 3000;
    setLeaving(false);
    // Fully opaque (AA contrast) the whole time; slides away in the last 250 ms.
    const f = setTimeout(() => setLeaving(true), ms - 250);
    const t = setTimeout(() => setMsg((m) => (m?.id === msg.id ? null : m)), ms);
    return () => { clearTimeout(f); clearTimeout(t); };
  }, [msg]);
  return (
    <Ctx.Provider value={show}>
      <DismissCtx.Provider value={dismiss}>{children}</DismissCtx.Provider>
      <div className="toast-wrap" role="status" aria-live="polite">
        {msg && (
          <div className={leaving ? 'toast leaving' : 'toast'} key={msg.id}>
            <span className="grow">{msg.message}</span>
            {msg.undo && <button type="button" className="btn sm" onClick={() => { msg.undo!(); setMsg(null); }}>Undo</button>}
            {msg.action && <button type="button" className="btn sm" onClick={() => { msg.action!.run(); setMsg(null); }}>{msg.action.label}</button>}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
