import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { connector } from '../graph/app.js';
import { readLinkedDesigns } from '../graph/links.js';
import { store } from '../storage/app.js';
import { loadPack } from '../rules/pack.js';
import fireImpairment from '../packs/fire-impairment.json';
import { createPackHandlers } from './handlers.js';

const { pack, errors } = loadPack(fireImpairment);
if (!pack) throw new Error(`The fire impairment pack is not valid: ${errors.join('; ')}`);

// Demo mode is an app variable set by the developer, never something a request can ask for.
const handlers = createPackHandlers({
  api, route, pack, store, connector,
  readGraph: (query) => readLinkedDesigns({
    requestGraph: (q, variables) => api.asUser().requestTeamworkGraph(q, variables), ...query,
  }),
  demoMode: process.env.CATENA_DEMO_MODE === 'true',
});

const resolver = new Resolver();
for (const name of ['load', 'saveDetails', 'swapDrawing', 'relinkProcedure', 'override', 'graph']) {
  resolver.define(name, handlers[name]);
}

export const packResolver = resolver.getDefinitions();
export const validateRelease = handlers.validate;
