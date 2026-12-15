import { LiftCycleDB } from './db';
import { loadCustomExercises } from './custom';
import { subscribePlan, watchPlanChanges } from './planEvents';

/** The app's single database instance. */
export const db = new LiftCycleDB();
// Every write to the plan's tables tells the screens to re-read their selectors (see `planEvents.ts`).
watchPlanChanges(db);
// Custom exercises resolve through the engine's registry: load them now and again after any change (edit, import, sync).
export const customReady = loadCustomExercises(db).catch(() => []);
subscribePlan(() => { void loadCustomExercises(db).catch(() => undefined); });
