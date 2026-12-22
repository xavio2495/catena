import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import fos from '@forge/object-store';
import { connector } from '../graph/app.js';
import { clock, demoMode } from '../demo/app.js';
import { createClear, createClearJob } from '../demo/clear.js';
import { readProcedure } from '../pack/sources.js';
import fireImpairment from '../packs/fire-impairment.json';
import { store } from '../storage/app.js';
import { enqueueMigration } from '../storage/migration.js';
import { adminDefine, readServiceProject, serviceProjects, siteUrl } from './define.js';
import { createAdmin } from './handlers.js';
import { createDrawingFiles } from './drawingFiles.js';
import { createPeople } from './people.js';
import { createSetupState } from './setupState.js';
import { readStillOn } from './stillOn.js';

// The bridge limits a request to 500 KB.
const isCsv = (value) => typeof value === 'string' && value.length > 0 && value.length <= 400_000;

// Only files put there by grantDrawing: this must never reach a contractor's evidence.
const isDrawingFile = (value) => typeof value === 'string' && /^drawing-pdf\/[0-9a-f-]{36}$/.test(value);
const isList = (value) => Array.isArray(value) && value.length === 1;
const isText = (value) => typeof value === 'string' && value.length > 0 && value.length <= 2000;

const { match } = fireImpairment.documents.find((d) => d.kind === 'procedure');
const { clear, preview: clearPreview } = createClear({ store, connector, fos, kvs, resetClock: () => clock.move(0) });
const clearJob = createClearJob({ kvs, queue: new Queue({ key: 'demo-clear' }), clear });
// The queue only holds what clearDemo put there, after its administrator check.
export const clearDemoData = (event) => (demoMode ? clearJob.run(event) : undefined);

const drawingFiles = createDrawingFiles({ fos, fetch });
const admin = createAdmin({
  store, connector, setupState: createSetupState({ kvs }), siteUrl, readServiceProject, demoMode, clearJob, clearPreview, setUpDatabase: enqueueMigration, now: clock.now,
  readFile: drawingFiles.take,
  readStillOn: (replaced) => readStillOn({ client: api.asUser(), route, store, replaced }),
  readPages: () => readProcedure({ api, route, asApp: false, match }),
});
const people = createPeople({ store, pack: fireImpairment, now: clock.now });
const resolver = new Resolver();
const define = adminDefine(clock.resolver(resolver));

// 0 puts the clock back to real time; adminDefine has already checked that the caller is an administrator.
define('setClock', { hours: Number.isInteger }, ({ hours }) => clock.move(hours));

const overview = async (context, options) => ({
  ...await admin.overview(options),
  demo: clock.status(),
  connectUrl: `https://admin.atlassian.com/s/${context.cloudId}/user-connected-apps`,
});
// An action answers with the new overview, so the page does not have to ask again.
const act = (name, fields, run) => define(name, fields, async (payload, context) => ({
  result: await run(payload, context), overview: await overview(context, { withProcedure: false }),
}));

define('overview', {}, (payload, context) => overview(context));
define('drawings', {}, () => admin.listDrawings());
act('chooseStep', { step: (value) => value === 'graph' || value === 'rule', done: (value) => typeof value === 'boolean' },
  (payload, context) => admin.chooseStep(payload, context.accountId));
const isProjectId = (value) => typeof value === 'string' && /^\d{1,18}$/.test(value);
define('serviceProjects', {}, () => serviceProjects());
act('turnOnProject', { id: isProjectId }, (payload, context) => admin.turnOnProject(payload, context.accountId));
act('turnOffProject', { id: isProjectId }, (payload) => admin.turnOffProject(payload));
act('loadDemo', {}, () => admin.loadDemo());
define('previewClear', {}, () => admin.previewClear());
// The list previewClear gave. It can only narrow what is cleared: the run works out for itself what is demo data.
const isOrders = (value) => Array.isArray(value) && value.length <= 5000 && value.every((key) => typeof key === 'string' && key.length <= 128);
define('clearDemo', { workOrders: isOrders }, (payload) => admin.clearDemo(payload));
define('clearStatus', {}, () => admin.clearStatus());
act('issueDemo', { revision: (value) => value === 'D' || value === 'E' }, (payload) => admin.issueDemo(payload));
act('upload', { csv: isCsv }, ({ csv }) => admin.upload(csv));
define('grantDrawing', { allObjectMetadata: isList, cdn: (value) => !value }, (payload) => drawingFiles.grant(payload), { raw: true });
define('previewPdf', { file: isDrawingFile, url: isText, assetKeys: isText }, (payload) => admin.previewPdf(payload));
define('previewTyped', { number: isText, title: isText, revision: isText, date: isText, url: isText, assetKeys: isText },
  ({ number, title, revision, date, url, assetKeys }) => admin.previewTyped({ number, title, revision, date, url, assetKeys }));
act('publish', {}, () => admin.publish());
// people.js checks each value and says which one is wrong; here only the shape matters.
const isId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 100;
const present = (value) => value !== undefined;
define('people', {}, () => people.list());
define('savePerson', {
  id: (value) => value === null || isId(value), version: Number.isInteger, name: present, role: () => true, certificates: Array.isArray,
}, (payload, context) => people.save(payload, context.accountId));
define('removePerson', { id: isId, version: Number.isInteger }, (payload) => people.remove(payload));
export const handler = resolver.getDefinitions();
