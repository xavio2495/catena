import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import fos from '@forge/object-store';
import { isAssetKey } from '../assets/index.js';
import { connector } from '../graph/app.js';
import { clock, demoMode } from '../demo/app.js';
import { createClear, createClearJob } from '../demo/clear.js';
import { readProcedure } from '../pack/sources.js';
import fireImpairment from '../packs/fire-impairment.json';
import { store } from '../storage/app.js';
import { enqueueMigration } from '../storage/migration.js';
import { adminDefine, canEdit, readIssue, requestGraph, siteUrl } from './define.js';
import { isIssueKey } from './guards.js';
import { createAdmin } from './handlers.js';
import { createPeople } from './people.js';

// The bridge limits a request to 500 KB.
const isCsv = (value) => typeof value === 'string' && value.length > 0 && value.length <= 400_000;

// Base64 of the PDF; what is left of the 500 KB is for the URL and asset keys.
const isPdf = (value) => typeof value === 'string' && value.length <= 460_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
const isText = (value) => typeof value === 'string' && value.length > 0 && value.length <= 2000;

const { match } = fireImpairment.documents.find((d) => d.kind === 'procedure');
const { clear, preview: clearPreview } = createClear({ store, connector, fos, kvs, resetClock: () => clock.move(0) });
const clearJob = createClearJob({ kvs, queue: new Queue({ key: 'demo-clear' }), clear });
// The queue only holds what clearDemo put there, after its administrator check.
export const clearDemoData = (event) => (demoMode ? clearJob.run(event) : undefined);

const admin = createAdmin({
  store, connector, requestGraph, readIssue, canEdit, siteUrl, demoMode, clearJob, clearPreview, setUpDatabase: enqueueMigration, now: clock.now,
  readPages: () => readProcedure({ api, route, asApp: false, match }),
});
const people = createPeople({ store, pack: fireImpairment, now: clock.now });
const resolver = new Resolver();
const define = adminDefine(clock.resolver(resolver));

// Only the clock's state, so it is not limited to administrators and is returned as it is.
resolver.define('demoStatus', clock.wrap(() => clock.status()));
// 0 puts the clock back to real time; adminDefine has already checked that the caller is an administrator.
define('setClock', { hours: Number.isInteger }, ({ hours }) => clock.move(hours));

define('overview', {}, () => admin.overview());
define('loadDemo', {}, () => admin.loadDemo());
define('previewClear', {}, () => admin.previewClear());
// The list previewClear gave. It can only narrow what is cleared: the run works out for itself what is demo data.
const isOrders = (value) => Array.isArray(value) && value.length <= 5000 && value.every((key) => typeof key === 'string' && key.length <= 128);
define('clearDemo', { workOrders: isOrders }, (payload) => admin.clearDemo(payload));
define('clearStatus', {}, () => admin.clearStatus());
define('issueDemo', { revision: (value) => value === 'D' || value === 'E' }, (payload) => admin.issueDemo(payload));
define('upload', { csv: isCsv }, ({ csv }) => admin.upload(csv));
define('previewPdf', { pdf: isPdf, url: isText, assetKeys: isText }, (payload) => admin.previewPdf(payload));
define('publish', {}, () => admin.publish());
// people.js checks each value and says which one is wrong; here only the shape matters.
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 100;
const present = (value) => value !== undefined;
define('people', {}, () => people.list());
define('savePerson', {
  id: (value) => value === null || isId(value), version: Number.isInteger, name: present, role: () => true, certificates: Array.isArray,
}, (payload, context) => people.save(payload, context.accountId));
define('removePerson', { id: isId, version: Number.isInteger }, (payload) => people.remove(payload));
define('linkWorkOrder', { issueKey: isIssueKey, assetKey: isAssetKey }, (payload) => admin.linkWorkOrder(payload));
define('readWorkOrder', { issueKey: isIssueKey }, async (payload, context) => {
  const { raw, ...result } = await admin.readWorkOrder(payload, context.cloudId);
  return result;
});

export const handler = resolver.getDefinitions();
