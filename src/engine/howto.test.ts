import { describe, expect, it } from 'vitest';
import { EXERCISES } from './exercises';
import { HOWTO } from './howtoData';
import { howToFor, isNewExercise, watchHowUrl } from './howto';

describe('exercise how-to cues', () => {
  it('has cues for every exercise and none for unknown ids', () => {
    expect(EXERCISES.length).toBeGreaterThanOrEqual(123);
    expect(Object.keys(HOWTO).sort()).toEqual(EXERCISES.map((e) => e.id).sort());
  });

  it.each(EXERCISES.map((e) => e.id))('%s: setup >= 2, execution >= 3, mistakes 1-2, muscles shown', (id) => {
    const h = howToFor(id);
    expect(h.setup.length).toBeGreaterThanOrEqual(2);
    expect(h.setup.length).toBeLessThanOrEqual(3);
    expect(h.execution.length).toBeGreaterThanOrEqual(3);
    expect(h.execution.length).toBeLessThanOrEqual(4);
    expect(h.mistakes.length).toBeGreaterThanOrEqual(1);
    expect(h.mistakes.length).toBeLessThanOrEqual(2);
    expect(h.primary.length).toBeGreaterThan(0);
    for (const cue of [...h.setup, ...h.execution, ...h.mistakes]) expect(cue.trim().length).toBeGreaterThan(8);
  });

  it('uses Australian spelling in the cues', () => {
    const text = Object.values(HOWTO).flatMap((h) => [...h.setup, ...h.execution, ...h.mistakes]).join(' ');
    expect(text).not.toMatch(/\b(meter|center|color|stabilize|gray)s?\b/i);
  });
});

describe('Watch how link', () => {
  it('builds a YouTube search for the exercise name', () => {
    expect(watchHowUrl('Cable Leg Extension')).toBe('https://www.youtube.com/results?search_query=how%20to%20do%20Cable%20Leg%20Extension%20proper%20form');
  });

  it('encodes characters that would break the query', () => {
    const url = new URL(watchHowUrl('Push-up & Pull (x)'));
    expect(url.origin).toBe('https://www.youtube.com');
    expect(url.searchParams.get('search_query')).toBe('how to do Push-up & Pull (x) proper form');
    expect(url.search.split('&')).toHaveLength(1);
  });

  it('every exercise name builds a valid link that round-trips', () => {
    for (const e of EXERCISES) expect(new URL(watchHowUrl(e.name)).searchParams.get('search_query')).toBe(`how to do ${e.name} proper form`);
  });
});

describe('new-exercise prompt', () => {
  it('shows only when the exercise has no logged history', () => {
    expect(isNewExercise('cable_leg_ext', new Set(['squat', 'bench']))).toBe(true);
    expect(isNewExercise('squat', new Set(['squat', 'bench']))).toBe(false);
  });

  it('shows for a brand-new user with no history at all', () => {
    expect(isNewExercise('squat', new Set())).toBe(true);
  });

  it('shows nothing while history is still loading', () => {
    expect(isNewExercise('squat', null)).toBe(false);
  });
});
