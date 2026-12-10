import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

interface ToastMsg { id: number; message: string; undo?: () => void; action?: { label: string; run: () => void } }
const Ctx = createContext<(t: Omit<ToastMsg, 'id'>) => void>(() => {});

export const useToast = () => useContext(Ctx);

/** Bottom toast above the dock, 4 s, optional Undo. role="status". */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const n = useRef(0);
  const show = useCallback((t: Omit<ToastMsg, 'id'>) => setMsg({ ...t, id: ++n.current }), []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg((m) => (m?.id === msg.id ? null : m)), 4000);
    return () => clearTimeout(t);
  }, [msg]);
  return (
    <Ctx.Provider value={show}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {msg && (
          <div className="toast">
            <span className="grow">{msg.message}</span>
            {msg.undo && <button type="button" className="btn sm" onClick={() => { msg.undo!(); setMsg(null); }}>Undo</button>}
            {msg.action && <button type="button" className="btn sm" onClick={() => { msg.action!.run(); setMsg(null); }}>{msg.action.label}</button>}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
