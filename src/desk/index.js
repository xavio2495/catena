import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { store } from '../storage/app.js';
import { createDeskHandlers } from './handlers.js';

const handlers = createDeskHandlers({ api, route, store });
const resolver = new Resolver();
for (const [name, handler] of Object.entries(handlers)) resolver.define(name, handler);

export const deskResolver = resolver.getDefinitions();
