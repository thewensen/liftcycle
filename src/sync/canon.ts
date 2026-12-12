// Canonical JSON and a fast content hash. Pure.
//
// Canonical form = what survives a JSON / Postgres jsonb round trip: object keys sorted, `undefined`
// properties dropped (JSON drops them), array holes and undefined array items as null. So a record read
// from IndexedDB and the same record pulled back from the server hash the same.

export function canonical(x: unknown): string {
  if (x === null || typeof x !== 'object') {
    if (x === undefined || typeof x === 'function' || typeof x === 'symbol') return 'null';
    if (typeof x === 'number' && !Number.isFinite(x)) return 'null';
    return JSON.stringify(x);
  }
  if (Array.isArray(x)) return `[${Array.from(x, (v) => canonical(v)).join(',')}]`;
  const o = x as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined && typeof o[k] !== 'function').sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

/** A deep copy through JSON, i.e. exactly what the server would store and return. */
export function jsonCopy<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** cyrb53 (public domain, bryc): a fast 53-bit string hash. */
function cyrb53(str: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** 106-bit content hash of a string (two seeded cyrb53 runs), as hex. Collisions are negligible at our sizes. */
export function hashString(s: string): string {
  return cyrb53(s, 1).toString(16).padStart(14, '0') + cyrb53(s, 7).toString(16).padStart(14, '0');
}

export function hashOf(x: unknown): string {
  return hashString(canonical(x));
}
