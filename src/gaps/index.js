import api, { route } from '@forge/api';
import { store } from '../storage/app.js';
import { loadPack } from '../rules/pack.js';
import fireImpairment from '../packs/fire-impairment.json';
import { createNotifier } from './notify.js';
import { createTransitionHandler } from './transitions.js';
import { sweepGaps } from './sweep.js';

const { pack, errors } = loadPack(fireImpairment);
if (!pack) throw new Error(`The fire impairment pack is not valid: ${errors.join('; ')}`);
const notify = createNotifier({ api, route, store });

// Hourly scheduled trigger. A thrown error marks the run as failed.
export async function sweep() {
  await sweepGaps(store, new Date().toISOString(), notify);
}

export const onIssueUpdated = createTransitionHandler({ api, route, store, pack, notify });
