// The only static import of the SDK. `client.ts` loads this file with a dynamic import, so Vite emits it as its
// own `sdk-*.js` chunk that stays out of the main bundle and the precache.
export { createClient } from '@supabase/supabase-js';
