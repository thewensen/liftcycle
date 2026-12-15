import { LiftCycleDB } from './db';
import { watchPlanChanges } from './planEvents';

/** The app's single database instance. */
export const db = new LiftCycleDB();
// Every write to the plan's tables tells the screens to re-read their selectors (see `planEvents.ts`).
watchPlanChanges(db);
