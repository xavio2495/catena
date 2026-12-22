import { DEMO_REGISTER } from '../../src/demo/register.js';
import { loadDemoPeople } from '../../src/demo/people.js';
import { createPackHandlers } from '../../src/pack/handlers.js';
import { loadRegister } from '../../src/register/loadRegister.js';
import { createRovoHandlers } from '../../src/rovo/handlers.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { OTHER, PROJECT, enable } from '../project.js';
import { fire } from '../rules/fixtures.js';

export const route = (parts, ...values) => parts.reduce((s, p, i) => s + values[i - 1] + p);
export const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
export const NOW = '2026-12-22T08:45:00Z';
export const caller = { principal: { accountId: 'acc-priya' } };
export const details = { assetKey: 'CV-3', start: '2026-12-22 10:00', end: '2026-12-22 16:00', timeZone: 'Europe/London', people: ['P-SAM', 'P-LEE'] };

// WO-31 is on CV-3 in a project that is on. MINE-9 is in one that is off. HID-1 exists, but this person may not see it.
export async function site({ demoMode = false } = {}) {
  const issues = { 'WO-31': ['10031', PROJECT], 'WO-32': ['10032', PROJECT], 'MINE-9': ['10009', OTHER], 'HID-1': ['10001', { id: '30000', key: 'HID' }] };
  const jira = { may: ['BROWSE_PROJECTS', 'EDIT_ISSUES'], seen: ['WO-31', 'WO-32', 'MINE-9'], projects: [PROJECT, OTHER], issueStatus: null, confluence: 200, comments: [], done: [], page: 4 };
  const byRef = (ref) => Object.entries(issues).find(([key, [id]]) => key === ref || id === String(ref));
  const client = (who) => ({
    requestJira: async (path, options) => {
      const visible = ([key]) => who === 'app' || jira.seen.includes(key);
      if (path.endsWith('/permissions/project')) return reply({ projects: jira.projects.map(({ id, key }) => ({ id: Number(id), key })) });
      if (path.endsWith('/bulkfetch')) {
        const found = JSON.parse(options.body).issueIdsOrKeys.map(byRef).filter((x) => x && visible(x));
        return reply({ issues: found.map(([key, [id, project]]) => ({ id, key, fields: { project, summary: `Title of ${key}`, status: { statusCategory: { key: jira.done.includes(key) ? 'done' : 'new' } } } })) });
      }
      if (path.includes('mypermissions')) {
        const issueId = /issueId=(\d+)/.exec(path)?.[1];
        if (issueId && !visible(byRef(issueId))) return reply({}, 404);
        return reply({ permissions: Object.fromEntries(jira.may.map((p) => [p, { havePermission: true }])) });
      }
      if (path.endsWith('/comment')) { jira.comments.push(JSON.parse(options.body)); return reply({}, 201); }
      if (path.includes('/approval')) {
        return reply({ values: [{ finalDecision: 'approved', completedDate: { iso8601: '2026-12-22T08:45:00+0000' }, approvers: [{ approverDecision: 'approved', approver: { accountId: 'acc-boss' } }] }] });
      }
      if (jira.issueStatus) return reply({}, jira.issueStatus);
      const found = byRef(/\/issue\/([^?]+)/.exec(path)[1]);
      return found && visible(found) ? reply({ id: found[1][0], key: found[0], fields: { project: found[1][1], reporter: { accountId: 'acc-sam' } } }) : reply({}, 404);
    },
    requestConfluence: async (path) => (jira.confluence !== 200 ? reply({}, jira.confluence)
      : path.includes('/pages') ? reply({ results: [{ id: '77', title: 'Sprinkler impairment procedure', version: { number: jira.page }, _links: { webui: '/x' } }] })
        : reply({ results: [{ id: '5' }] })),
  });
  const api = { asUser: () => client('user'), asApp: () => client('app') };
  const sql = sqliteSql();
  const writes = [];
  const store = createStore({ prepare: (query) => { if (!query.startsWith('SELECT')) writes.push(query); return sql.prepare(query); } }, () => 1);
  await enable(store);
  await loadRegister(store, DEMO_REGISTER, '2026-12-22');
  await loadDemoPeople(store);
  const deps = { api, route, store, pack: fire, demoMode, now: () => new Date(NOW), checkEvidence: async (key) => { checks.push(key); } };
  const checks = [];
  const panel = createPackHandlers(deps);
  const context = { accountId: 'acc-priya', extension: { issue: { id: '10031', key: 'WO-31' } } };
  await panel.saveDetails({ payload: details, context });
  writes.length = 0;
  const rovo = createRovoHandlers(deps);
  const release = () => panel.validate({ issue: { id: '10031', key: 'WO-31' } });
  return { jira, store, writes, checks, rovo, panel, context, release, open: () => panel.load({ context }), ask: (payload = { workOrderKey: 'WO-31' }) => rovo.getWorkPack(payload, caller) };
}

export const edit = async (store, kind, id, change) => {
  const { version, body } = await store.get(kind, id);
  change(body);
  await store.save(kind, id, body, version);
};
