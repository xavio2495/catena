import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';
import { store } from '../storage/app.js';
import { createConnector } from './connector.js';

export const connector = createConnector({
  kvs,
  graph,
  register: async () => (await store.get('register', 'main'))?.body.drawings ?? [],
});
