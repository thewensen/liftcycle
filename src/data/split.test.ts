import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { dayDirection } from '../engine';
import type { Mesocycle } from '../engine';
import { LiftCycleDB, readSnapshot } from './db';
import { parseBackup, toBackup } from './backup';
import { acceptReview, draftReview, getActiveMeso, getProfile, isPlanStale, onboard, previewRebuild, updateProfile } from './app';

const NOW = '2027-01-07T09:00:00.000Z';
const firstDay = (m: Mesocycle) => dayDirection(m.sessions[0].exercises.map((e) => e.exerciseId));

it('a picked split leaves the current cycle alone, travels in backups and starts with the next cycle', async () => {
  const db = new LiftCycleDB('split');
  await onboard(db, { experienceMonths: 24, goals: { hyp: 1 }, daysPerWeek: 4, baselines: {}, now: '2027-01-01T00:00:00.000Z', mesoId: 'm1' });
  const before = await getActiveMeso(db);
  await updateProfile(db, { split: 'pplu' }, NOW);
  expect(await getActiveMeso(db)).toEqual(before);
  expect(await isPlanStale(db)).toBe(false);
  expect(parseBackup(JSON.stringify(toBackup(await readSnapshot(db), NOW))).profile?.split).toBe('pplu');

  const rebuild = await previewRebuild(db, NOW);
  expect(rebuild.ok && firstDay(rebuild.preview.meso)).toBe('push');

  const draft = (await draftReview(db, { now: NOW, nextId: 'm2' }))!;
  await acceptReview(db, draft, { now: NOW, reviewId: 'r1' });
  expect(firstDay((await getActiveMeso(db))!)).toBe('push');

  await updateProfile(db, { split: undefined }, NOW);
  expect('split' in (await getProfile(db))!).toBe(false);
});
