import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { clock, demoMode } from '../demo/app.js';
import fireImpairment from '../packs/fire-impairment.json';
import { loadPack } from '../rules/pack.js';
import { store } from '../storage/app.js';
import { createRovoHandlers } from './handlers.js';

const { pack, errors } = loadPack(fireImpairment);
if (!pack) throw new Error(`The fire impairment pack is not valid: ${errors.join('; ')}`);

const checks = new Queue({ key: 'evidence-checks' });
const handlers = createRovoHandlers({
  api, route, store, pack, demoMode, now: clock.now, demoStatus: clock.status,
  checkEvidence: (requestKey) => checks.push({ body: { requestKey } }),
});

export const getWorkPack = clock.wrap(handlers.getWorkPack);
export const findDrawings = clock.wrap(handlers.findDrawings);
export const listOpenItems = clock.wrap(handlers.listOpenItems);
export const findAffectedWorkOrders = clock.wrap(handlers.findAffectedWorkOrders);
export const previewChange = clock.wrap(handlers.previewChange);
export const setWorkDetails = clock.wrap(handlers.setWorkDetails);
export const useCurrentRevision = clock.wrap(handlers.useCurrentRevision);
export const reportGap = clock.wrap(handlers.reportGap);
export const escalateGap = clock.wrap(handlers.escalateGap);
export const recordFieldChange = clock.wrap(handlers.recordFieldChange);
