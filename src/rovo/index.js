import api, { route } from '@forge/api';
import { clock, demoMode } from '../demo/app.js';
import fireImpairment from '../packs/fire-impairment.json';
import { loadPack } from '../rules/pack.js';
import { store } from '../storage/app.js';
import { createRovoHandlers } from './handlers.js';

const { pack, errors } = loadPack(fireImpairment);
if (!pack) throw new Error(`The fire impairment pack is not valid: ${errors.join('; ')}`);

const handlers = createRovoHandlers({ api, route, store, pack, demoMode, now: clock.now, demoStatus: clock.status });

export const getWorkPack = clock.wrap(handlers.getWorkPack);
export const findDrawings = clock.wrap(handlers.findDrawings);
export const listOpenItems = clock.wrap(handlers.listOpenItems);
