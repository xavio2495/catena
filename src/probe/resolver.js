// Throwaway M0 probe: an admin-only page showing raw platform results.
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import Resolver from '@forge/resolver';
import { graph } from '@forge/teamwork-graph';
import { createConnector } from '../graph/connector.js';
import { designId } from '../graph/design.js';
import { readLinkedDesigns } from '../graph/links.js';
import { checkPayload, hasPermission, isIssueKey, Refused } from './guards.js';
import { sampleDrawings } from './sample.js';

export const VALIDATOR_SNAPSHOT = 'probe:validator-snapshot';
export const connector = createConnector({ kvs, graph });
const resolver = new Resolver();

function define(name, fields, run) {
  resolver.define(name, async ({ payload, context }) => {
    const started = Date.now();
    try {
      const admin = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
      if (!(await hasPermission(admin, 'ADMINISTER'))) throw new Refused('Jira administrators only');
      const result = await run(checkPayload(payload, fields), context);
      return { ok: true, ms: Date.now() - started, result };
    } catch (error) {
      if (error instanceof Refused) return { ok: false, error: error.message };
      console.error('Probe failed', { name, error: error.name });
      return { ok: false, error: `${error.name}: the call failed (missing scope or not installed)` };
    }
  });
}

// Status and a short, hand-picked view only: product payloads can carry account ids.
async function summarise(response, pick) {
  if (!response.ok) return { status: response.status, body: (await response.text()).slice(0, 300) };
  return { status: response.status, ...pick(await response.json()) };
}

const attempt = async (call) => {
  try {
    return await call();
  } catch (error) {
    return { threw: error.name };
  }
};

async function readIssue(issueKey) {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`);
  if (!response.ok) throw new Refused(`Work item not readable (status ${response.status})`);
  return response.json();
}

const sampleNumber = (value) => sampleDrawings().some((d) => d.number === value);

define('status', {}, () => connector.status());

define('publish', {}, () => connector.publish(sampleDrawings()));

define('link', { issueKey: isIssueKey, number: sampleNumber }, async ({ issueKey, number }) => {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?permissions=EDIT_ISSUES&issueKey=${issueKey}`);
  if (!(await hasPermission(response, 'EDIT_ISSUES'))) throw new Refused('You cannot edit this work item');
  return connector.link(sampleDrawings().find((d) => d.number === number), issueKey);
});

define('read', { issueKey: isIssueKey }, async ({ issueKey }, context) => {
  const issue = await readIssue(issueKey);
  let expected = 0;
  for (const drawing of sampleDrawings()) {
    const keys = (await kvs.get(`graph:links:${designId(drawing)}`)) ?? [];
    if (keys.includes(issueKey)) expected++;
  }
  return readLinkedDesigns({
    requestGraph: (query, variables) => api.asUser().requestTeamworkGraph(query, variables),
    cloudId: context.cloudId,
    issueId: issue.id,
    expected,
  });
});

define('stored', {}, async () => {
  const connection = await connector.status();
  if (!connection) throw new Refused('Not connected');
  const results = [];
  for (const drawing of sampleDrawings()) {
    results.push(
      await graph.getObjectByExternalId({
        connectionId: connection.connectionId,
        objectType: 'atlassian:design',
        externalId: designId(drawing),
      }),
    );
  }
  return results.map(({ success, object, error }) => ({ success, object, error }));
});

define('assets', {}, async () => {
  const results = {};
  for (const [name, client] of [['asUser', () => api.asUser()], ['asApp', () => api.asApp()]]) {
    results[name] = await attempt(async () => {
      const lookup = await client().requestJira(route`/rest/servicedeskapi/assets/workspace`);
      if (!lookup.ok) return { step: 'workspace', status: lookup.status };
      const workspaceId = (await lookup.json()).values?.[0]?.workspaceId;
      if (!workspaceId) return { step: 'workspace', note: 'no Assets workspace on this site' };
      const schemas = await client().requestJira(route`/jsm/assets/workspace/${workspaceId}/v1/objectschema/list`);
      return summarise(schemas, (body) => ({ step: 'schemas', names: body.values?.map((s) => s.name) }));
    });
  }
  return results;
});

define('confluence', {}, async () => {
  const results = {};
  for (const [name, client] of [['asUser', () => api.asUser()], ['asApp', () => api.asApp()]]) {
    results[name] = await attempt(async () => {
      const response = await client().requestConfluence(route`/wiki/api/v2/pages?limit=3&body-format=storage`);
      return summarise(response, (body) => ({
        pages: body.results?.map((p) => ({ id: p.id, title: p.title, bodyChars: p.body?.storage?.value?.length })),
      }));
    });
  }
  return results;
});

define('validator', { allow: (v) => typeof v === 'boolean' }, async ({ allow }) => {
  await kvs.set(VALIDATOR_SNAPSHOT, { allow });
  return { allow };
});

export const handler = resolver.getDefinitions();
