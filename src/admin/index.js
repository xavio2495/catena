import Resolver from '@forge/resolver';
import { isAssetKey } from '../assets/index.js';
import { connector } from '../graph/app.js';
import { store } from '../storage/app.js';
import { enqueueMigration } from '../storage/migration.js';
import { adminDefine, canEdit, readIssue, requestGraph } from './define.js';
import { isIssueKey } from './guards.js';
import { createAdmin } from './handlers.js';

// The bridge limits a request to 500 KB.
const isCsv = (value) => typeof value === 'string' && value.length > 0 && value.length <= 400_000;

const admin = createAdmin({ store, connector, requestGraph, readIssue, canEdit, setUpDatabase: enqueueMigration });
const resolver = new Resolver();
const define = adminDefine(resolver);

define('overview', {}, () => admin.overview());
define('loadDemo', {}, () => admin.loadDemo());
define('upload', { csv: isCsv }, ({ csv }) => admin.upload(csv));
define('publish', {}, () => admin.publish());
define('linkWorkOrder', { issueKey: isIssueKey, assetKey: isAssetKey }, (payload) => admin.linkWorkOrder(payload));
define('readWorkOrder', { issueKey: isIssueKey }, async (payload, context) => {
  const { raw, ...result } = await admin.readWorkOrder(payload, context.cloudId);
  return result;
});

export const handler = resolver.getDefinitions();
