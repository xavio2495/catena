import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';
import { createClearJob } from '../demo/clear.js';
import { store } from '../storage/app.js';
import { createConnector } from './connector.js';

export const connector = createConnector({
  kvs,
  store,
  graph,
  clearing: async () => (await createClearJob({ kvs }).status()).state === 'running',
  register: async () => (await store.get('register', 'main'))?.body.drawings ?? [],
});
