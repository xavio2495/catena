// One site for the portal tests: real image bytes and a real SQL store; only the Forge clients are fakes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEvidence, openRecord } from '../../src/portal/evidence.js';
import { createStore } from '../../src/storage/documents.js';
import { loadPack } from '../../src/rules/pack.js';
import { sqliteSql } from '../storage/sqlite.js';
import { PROJECT, enable } from '../project.js';

export const { pack } = loadPack(JSON.parse(readFileSync(new URL('../../src/packs/fire-impairment.json', import.meta.url))));
const route = (s, ...v) => s.reduce((out, part, i) => out + part + (v[i] === undefined ? '' : encodeURIComponent(v[i])), '');
export const OWNERS = { 'ABC-1': 'ana', 'ABC-2': 'ben', 'WO-12': 'ben', 'NEW-1': 'ana' };
export const cert = { type: 'sprinkler-fitter', number: 'SF-1', issuer: 'Body', expires: '2027-06-30' };
export const person = (id) => ({ id, personId: `P-${id}`, name: id, role: 'technician', certificates: [cert] });

export async function world({ issueIds = {}, ...extra } = {}) {
  const store = createStore(sqliteSql());
  await enable(store);
  const project = { current: PROJECT };
  const files = new Map();
  const queued = [];
  const clock = { at: '2026-12-22T11:00:00Z' };
  let user;
  const drafts = new Map();
  const asked = [];
  const kvs = {
    get: async (key) => drafts.get(key), set: async (key, value, options) => { assert.ok(options.ttl); drafts.set(key, value); },
    delete: async (key) => { drafts.delete(key); },
  };
  const queue = { push: async (e) => queued.push(e.body.requestKey) };
  const fos = {
    createUploadUrl: async ({ key }) => ({ url: `https://upload/${key}` }),
    get: async (key) => (files.has(key) ? { size: files.get(key).length } : undefined),
    createDownloadUrl: async (key) => ({ url: key }),
    delete: async (key) => files.delete(key),
  };
  const evidence = createEvidence({
    store,
    kvs,
    pack,
    route,
    now: () => clock.at,
    ...extra,
    queue,
    api: {
      // As the product would: a customer sees only the requests they own, or that are shared with them.
      asUser: () => ({
        requestJira: async (path) => {
          asked.push(path);
          const key = decodeURIComponent(path.split('/').pop());
          const mine = [OWNERS[key]].flat().includes(user);
          return { ok: mine, status: mine ? 200 : 404, json: async () => ({ serviceDeskId: '1', issueId: issueIds[key] ?? '10' }) };
        },
      }),
      asApp: () => ({
        requestJira: async (path) => {
          assert.match(path, /^\/rest\/api\/3\/issue\/\d+\?fields=project,reporter$/, 'app rights are only for the project');
          return { ok: Boolean(project.current), status: 503, json: async () => ({ fields: { project: project.current } }) };
        },
      }),
    },
    fos,
    fetch: async (key) => ({ ok: true, arrayBuffer: async () => files.get(key) }),
  });
  const context = (who, key) => ({ accountId: who, extension: { request: { key } } });
  const call = (name, who, key, payload) => {
    user = who;
    return evidence.handlers[name]({ context: context(who, key), payload });
  };
  // Everyone put on a record is in the contractor records too, as when a coordinator opens one.
  const contractors = async (change) => {
    const found = await store.get('people', 'main');
    await store.save('people', 'main', { people: change(found?.body.people ?? []) }, found?.version ?? 0);
  };
  const open = async (key, who, extra) => {
    const people = extra?.people ?? [person(who)];
    await contractors((all) => [...all, ...people.filter((p) => !all.some((c) => c.accountId === p.id))
      .map(({ id, personId, ...p }) => ({ ...p, id: personId ?? `P-${id}`, accountId: id }))]);
    return openRecord(store, {
      requestKey: key, assetKey: `CV-${key}`, outcome: 'restored', timeZone: 'Europe/London', coordinator: 'Priya',
      window: { start: '2026-12-22T10:00:00Z', end: '2026-12-22T16:00:00Z' },
      ...extra, people,
    });
  };
  let n = 0;
  const put = (key, bytes) => {
    const objectKey = `evidence/${key}/00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`;
    files.set(objectKey, bytes);
    return objectKey;
  };
  const submit = async (who, key, items) => {
    await call('submit', who, key, { items });
    await evidence.check(queued.shift());
    return call('load', who, key);
  };
  return { kvs, fos, queue, asked, project, contractors, store, drafts, files, clock, evidence, call, open, put, submit, queued };
}
