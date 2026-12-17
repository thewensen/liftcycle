import { useCallback, useEffect, useState } from 'react';
import { getMeta, setMeta } from '../data/db';
import { db } from '../data/instance';

const KEY = 'dismissedNotices';

/** Notice ids the user closed (device-local kv, never synced). */
export function useDismissed(): { dismissed: ReadonlySet<string>; dismiss: (id: string) => void } {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    getMeta<string[]>(db, KEY).then((v) => setIds(Array.isArray(v) ? v : []));
  }, []);
  const dismiss = useCallback((id: string) => {
    setIds((cur) => {
      if (cur.includes(id)) return cur;
      const next = [...cur, id].slice(-200);
      void setMeta(db, KEY, next);
      return next;
    });
  }, []);
  return { dismissed: new Set(ids), dismiss };
}
