/** Accounts are OFF unless both public build-time values are present (GitHub Actions variables). */
export interface SupabaseConfig { url: string; key: string }

type Env = Record<string, string | undefined>

export function readConfig(env: Env = import.meta.env as Env): SupabaseConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim();
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    return { url: u.origin, key };
  } catch { return null; }
}

export const accountEnabled = (env?: Env): boolean => readConfig(env) !== null;

/** supabase-js stores the session in localStorage under `sb-<project ref>-auth-token`. */
export function storageKeyFor(url: string): string {
  return `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
}
