import { store } from '../storage/app.js';
import { sweepGaps } from './sweep.js';

// Hourly scheduled trigger. A thrown error marks the run as failed.
export async function sweep() {
  await sweepGaps(store, new Date().toISOString());
}
