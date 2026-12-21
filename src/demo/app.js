import { kvs } from '@forge/kvs';
import { createClock } from './clock.js';

// Demo mode is an app variable set by the developer, never something a request can ask for.
export const demoMode = process.env.CATENA_DEMO_MODE === 'true';
export const clock = createClock({ kvs, demoMode });
