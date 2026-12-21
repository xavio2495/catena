import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import fos from '@forge/object-store';
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';
import fire from '../packs/fire-impairment.json';
import { loadPack } from '../rules/pack.js';
import { store } from '../storage/app.js';
import { safely } from '../errors.js';
import { createHandlers } from './handlers.js';
import { createEvidence } from './evidence.js';
import { clock, demoMode } from '../demo/app.js';
import { historyFor } from '../demo/historicPhoto.js';

const download = (url) => fetch(url);
const { pack, errors } = loadPack(fire);
if (!pack) throw new Error(`invalid pack: ${errors.join('; ')}`);

const evidence = createEvidence({
  api, route, fos, kvs, pack, fetch: download, store, queue: new Queue({ key: 'evidence-checks' }),
  now: () => clock.now().toISOString(), clockMoved: () => clock.offset() > 0,
  history: historyFor(demoMode),
});
const probe = createHandlers({ api, route, store, fos, kvs, fetch: download });

function resolverFor(handlers) {
  const resolver = new Resolver();
  for (const [name, handler] of Object.entries(handlers)) resolver.define(name, handler);
  return resolver.getDefinitions();
}

// One call opens the panel: the record and the demo clock together.
const load = async (request) => ({ ...(await evidence.handlers.load(request)), demo: await clock.status() });
const timed = Object.fromEntries(Object.entries({ ...evidence.handlers, load })
  .map(([name, handler]) => [name, safely(name, clock.wrap(handler))]));
export const portalResolver = resolverFor(timed);
export const evidenceConsumer = clock.wrap((event) => evidence.check(event?.body?.requestKey));

export const probeResolver = resolverFor({
  load: probe.load, grantUpload: probe.grantUpload, verifyUpload: probe.verifyUpload, attachmentResult: probe.attachmentResult,
});
export const onAttachment = probe.onAttachment;
