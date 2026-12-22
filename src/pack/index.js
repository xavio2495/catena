import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';
import { alongside, createSetupState } from '../admin/setupState.js';
import { connector } from '../graph/app.js';
import { readLinkedAssets, readLinkedDesigns, readSharedDrawings } from '../graph/links.js';
import { openRecord } from '../portal/evidence.js';
import { store } from '../storage/app.js';
import { loadPack } from '../rules/pack.js';
import fireImpairment from '../packs/fire-impairment.json';
import { clock, demoMode } from '../demo/app.js';
import { safely } from '../errors.js';
import { createPackHandlers } from './handlers.js';
import { createReviewHandlers } from '../review/handlers.js';
import fos from '@forge/object-store';
import { createChecklistHandlers } from '../desk/handlers.js';

const { pack, errors } = loadPack(fireImpairment);
if (!pack) throw new Error(`The fire impairment pack is not valid: ${errors.join('; ')}`);

const checks = new Queue({ key: 'evidence-checks' });
const requestGraph = (q, variables) => api.asUser().requestTeamworkGraph(q, variables);
const handlers = createPackHandlers({
  checkEvidence: (requestKey) => checks.push({ body: { requestKey } }),
  api, route, pack, store, connector, demoMode, now: clock.now, demoStatus: clock.status,
  readGraph: (query) => readLinkedDesigns({ requestGraph, ...query }),
  readShared: (query) => readSharedDrawings({ requestGraph, ...query }),
  readAssets: (query) => readLinkedAssets({ requestGraph, ...query }),
});
const review = createReviewHandlers({ api, route, fos, pack, store, demoMode, openRecord, now: clock.now });

const base = new Resolver();
const resolver = clock.resolver(base);
resolver.define('demoStatus', () => clock.status());
for (const name of ['load', 'turnOn', 'saveDetails', 'swapDrawing', 'relinkProcedure', 'dropLink', 'override', 'graph', 'assets']) {
  resolver.define(name, safely(name, handlers[name]));
}

const checklist = createChecklistHandlers({ api, route, pack, store, now: clock.now });
for (const [name, handler] of Object.entries({ ...review, ...checklist })) resolver.define(name, safely(name, handler));

export const packResolver = base.getDefinitions();
const setupState = createSetupState({ kvs });
export const validateRelease = clock.wrap((event) => alongside(() => handlers.validate(event), setupState.ruleRan));
