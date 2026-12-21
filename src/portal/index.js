import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import fos from '@forge/object-store';
import { kvs } from '@forge/kvs';
import { createHandlers } from './handlers.js';

const handlers = createHandlers({ api, route, fos, kvs, fetch: (url) => fetch(url) });

const resolver = new Resolver();
for (const name of ['load', 'grantUpload', 'verifyUpload', 'attachmentResult']) {
  resolver.define(name, handlers[name]);
}

export const portalResolver = resolver.getDefinitions();
export const onAttachment = handlers.onAttachment;
