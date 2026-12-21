// Throwaway M0 probe: an admin-only page showing raw platform results.
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import Resolver from '@forge/resolver';
import { graph } from '@forge/teamwork-graph';
import { adminDefine, canEdit, readIssue, requestGraph } from '../admin/define.js';
import { isIssueKey, Refused } from '../admin/guards.js';
import { connector } from '../graph/app.js';
import { designId } from '../graph/design.js';
import { readLinkedDesigns } from '../graph/links.js';
import { sampleDrawings } from './sample.js';

export const VALIDATOR_SNAPSHOT = 'probe:validator-snapshot';
const resolver = new Resolver();
const define = adminDefine(resolver);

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

const sampleNumber = (value) => sampleDrawings().some((d) => d.number === value);

define('status', {}, () => connector.status());

define('publish', {}, () => connector.publish(sampleDrawings()));

define('link', { issueKey: isIssueKey, number: sampleNumber }, async ({ issueKey, number }) => {
  if (!(await canEdit(issueKey))) throw new Refused('You cannot edit this work item');
  return connector.link([sampleDrawings().find((d) => d.number === number)], issueKey);
});

define('read', { issueKey: isIssueKey }, async ({ issueKey }, context) => {
  const issue = await readIssue(issueKey);
  const expected = (await connector.linkedTo(issueKey)).length;
  return readLinkedDesigns({ requestGraph, cloudId: context.cloudId, issueId: issue.id, expected });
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
