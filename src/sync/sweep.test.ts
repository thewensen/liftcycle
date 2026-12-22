// Seeded multi-device simulation: random offline edits, deletes, sessions, rebuilds, new cycles and syncs
// on three devices.
// After everyone syncs, all devices and a fresh restore hold the same data, lift states equal a replay,
// and no record that was never deleted went missing.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { replayLiftStates } from '../data/backup';
import { acceptReview, applyRebuild, completeSession, deleteLog, draftReview, deleteRun, getActiveMeso, getLogs, nextPlannedSession, onboard, prescribeSession, previewRebuild, saveRun, saveSettings, updateProfile } from '../data/app';
import { canonical } from './canon';
import { FakeServer } from './fakeServer';
import { Clock, liftView, makeDevice, syncedView } from './testkit';
import type { Device } from './testkit';

function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function logNext(d: Device, at: string, id: string): Promise<boolean> {
  const meso = await getActiveMeso(d.db);
  if (!meso) return false;
  const session = nextPlannedSession(meso, await getLogs(d.db, meso.id));
  if (!session) return false;
  const rx = await prescribeSession(d.db, session, { now: at });
  const sets = rx.flatMap((p) => Array.from({ length: p.sets }, () => ({ exerciseId: p.exerciseId, load: p.load, reps: p.repMax, rir: p.targetRir })));
  await completeSession(d.db, { id, meso, session, prescriptions: rx, sets, now: at });
  return true;
}

async function simulate(seed: number, steps: number) {
  const r = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const clock = new Clock();
  const server = new FakeServer(clock.now);
  const devs = ['A', 'B', 'C'].map((n) => makeDevice(server, 'u', clock, n));
  await onboard(devs[0].db, { experienceMonths: 2, goals: { hyp: 1 }, daysPerWeek: 3, baselines: { squat: { load: 60, reps: 5 } }, now: clock.now(), mesoId: 'm1' });
  for (const d of devs) await d.engine.applyFirstSync(await d.engine.previewFirstSync());
  const createdLogs = new Set<string>();
  const deletedLogs = new Set<string>();
  const createdRuns = new Set<string>();
  const deletedRuns = new Set<string>();
  let k = 0;
  for (let i = 0; i < steps; i++) {
    const d = pick(devs);
    const now = clock.tick(Math.floor(r() * 6 * 3600_000) + 60_000);
    const op = r();
    if (op < 0.2) {
      const id = `${d.name}-log-${k++}`;
      if (await logNext(d, now, id)) createdLogs.add(id);
      else {
        // Cycle finished on this device: review it and start the next one (two devices can do this offline).
        const review = await draftReview(d.db, { now, nextId: `${d.name}-m${k++}` });
        if (review) await acceptReview(d.db, review, { now, reviewId: `${d.name}-rev${k++}` });
      }
    } else if (op < 0.23) {
      const p = await previewRebuild(d.db, now, `${d.name}${k++}`);
      if (p.ok) await applyRebuild(d.db, p.preview);
    } else if (op < 0.35) {
      const id = `${d.name}-run-${k++}`;
      await saveRun(d.db, { id, date: now, modality: 'incline-walk', inclinePct: 5, durationSecs: 1200, structure: { warmup: 0, cooldown: 0, blocks: [] }, source: 'manual' }, now);
      createdRuns.add(id);
    } else if (op < 0.43) {
      const runs = await d.db.runs.toArray();
      if (runs.length) { const x = pick(runs); await saveRun(d.db, { ...x, notes: `edit ${k++}` }, now); }
    } else if (op < 0.5) {
      const runs = await d.db.runs.toArray();
      if (runs.length) { const x = pick(runs); await deleteRun(d.db, x.id); deletedRuns.add(x.id); }
    } else if (op < 0.54) {
      const logs = await d.db.logs.toArray();
      if (logs.length) { const x = pick(logs); await deleteLog(d.db, x.id, now); deletedLogs.add(x.id); }
    } else if (op < 0.6) {
      await updateProfile(d.db, { bodyweight: 60 + Math.floor(r() * 40) }, now);
    } else if (op < 0.65) {
      await saveSettings(d.db, { units: r() < 0.5 ? 'kg' : 'lb', theme: r() < 0.5 ? 'dark' : 'light' });
    } else if (op < 0.75) {
      d.transport.online = !d.transport.online;
    } else {
      await d.engine.sync({ confirmDeletes: true });
    }
  }
  // Someone sets up again on a new phone before signing in: the untouched plan must not take over.
  const again = makeDevice(server, 'u', clock, 'again');
  await onboard(again.db, { experienceMonths: 2, goals: { str: 1 }, daysPerWeek: 2, baselines: {}, now: clock.tick(60_000), mesoId: 'again' });
  await again.engine.applyFirstSync(await again.engine.previewFirstSync());
  devs.push(again);
  for (const d of devs) d.transport.online = true;
  for (let round = 0; round < 3; round++) for (const d of devs) await d.engine.sync({ confirmDeletes: true });
  return { server, clock, devs, createdLogs, deletedLogs, createdRuns, deletedRuns };
}

describe('multi-device simulation', () => {
  it.each([1, 2, 3, 4])('seed %i converges with no loss and the replay invariant', async (seed) => {
    const { server, clock, devs, createdLogs, deletedLogs, createdRuns, deletedRuns } = await simulate(seed, 60);
    const views = await Promise.all(devs.map((d) => syncedView(d.store)));
    expect(views[1]).toBe(views[0]);
    expect(views[2]).toBe(views[0]);
    const fresh = makeDevice(server, 'u', clock, 'fresh');
    await fresh.engine.applyFirstSync(await fresh.engine.previewFirstSync());
    expect(await syncedView(fresh.store)).toBe(views[0]);
    for (const d of devs) expect((await d.db.mesocycles.toArray()).filter((m) => m.status === 'active')).toHaveLength(1);
    const { data } = await devs[0].store.read();
    const s = data.snapshot;
    const lifts = (xs: typeof s.lifts) => canonical([...xs].sort((a, b) => (a.exerciseId < b.exerciseId ? -1 : 1)).map(liftView));
    expect(lifts(replayLiftStates(s.lifts, s.logs, s.mesocycles, s.profile))).toBe(lifts(s.lifts));
    // Logs are never edited here, so exactly the created-minus-deleted logs remain.
    expect(s.logs.map((l) => l.id).sort()).toEqual([...createdLogs].filter((id) => !deletedLogs.has(id)).sort());
    // Runs can be edited after a delete elsewhere (the edit wins), so only check that none went missing.
    const runs = new Set(s.runs.map((x) => x.id));
    for (const id of createdRuns) if (!deletedRuns.has(id)) expect(runs.has(id)).toBe(true);
    // Everything is in the cloud, and nothing is left to push.
    for (const d of devs) expect(await d.engine.pending()).toEqual({ upserts: 0, tombstones: 0 });
  });
});
