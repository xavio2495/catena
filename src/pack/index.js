import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { connector } from '../graph/app.js';
import { readLinkedDesigns } from '../graph/links.js';
import { openRecord } from '../portal/evidence.js';
import { store } from '../storage/app.js';
import { loadPack } from '../rules/pack.js';
import fireImpairment from '../packs/fire-impairment.json';
import { createPackHandlers } from './handlers.js';
import { createReviewHandlers } from '../review/handlers.js';
import fos from '@forge/object-store';

const { pack, errors } = loadPack(fireImpairment);
if (!pack) throw new Error(`The fire impairment pack is not valid: ${errors.join('; ')}`);

// Demo mode is an app variable set by the developer, never something a request can ask for.
const demoMode = process.env.CATENA_DEMO_MODE === 'true';
const handlers = createPackHandlers({
  api, route, pack, store, connector, demoMode,
  readGraph: (query) => readLinkedDesigns({
    requestGraph: (q, variables) => api.asUser().requestTeamworkGraph(q, variables), ...query,
  }),
});
const review = createReviewHandlers({ api, route, fos, pack, store, demoMode, openRecord });

const resolver = new Resolver();
for (const name of ['load', 'saveDetails', 'swapDrawing', 'relinkProcedure', 'override', 'graph']) {
  resolver.define(name, handlers[name]);
}

for (const [name, handler] of Object.entries(review)) resolver.define(name, handler);

export const packResolver = resolver.getDefinitions();
export const validateRelease = handlers.validate;
