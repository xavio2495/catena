import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { store } from '../storage/app.js';
import { clock } from '../demo/app.js';
import { safely } from '../errors.js';
import { createDeskHandlers } from './handlers.js';

const handlers = createDeskHandlers({ api, route, store, now: clock.now, demoStatus: clock.status });
const base = new Resolver();
const resolver = clock.resolver(base);
resolver.define('demoStatus', () => clock.status());
for (const [name, handler] of Object.entries(handlers)) resolver.define(name, safely(name, handler));

export const deskResolver = base.getDefinitions();
