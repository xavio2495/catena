import { needsConsent } from '../errors.js';
import { designId } from './design.js';

// The graph refuses an operation that is not named company_operation.
export const LINKED_DESIGNS_QUERY = `
query catena_linkedDesigns($id: ID!, $after: String) {
  jiraWorkItemLinkedExternalDesigns(id: $id, first: 25, after: $after) {
    edges {
      node {
        __typename
        ... on ExternalDesign {
          id externalId displayName description url status type lastUpdatedAt
          provider { name }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

// Registered once for this app. A query cannot be changed: new text gets a new key.
export const SHARED_DRAWINGS_KEY = '5dc6b087-0e82-48be-a32f-e8eabaa0cec0';

// The registered text goes work order -> design -> other work order. Each row is one design and one work order.
export const SHARED_DRAWINGS_QUERY = `
query catena_sharedDrawings($queryKey: String!, $queryParams: CypherRequestParams, $after: String) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25, after: $after) {
    edges {
      node {
        columns {
          key
          value {
            __typename
            ... on CypherQueryResultNode {
              id
              data {
                __typename
                ... on ExternalDesign { externalId displayName }
                ... on JiraWorkItem { key summary status { statusCategory { key } } }
              }
            }
          }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const MAX_PAGES = 20;
const issueAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

// Every row of a paged query. Rows the person may not see are left out after a page is cut, so a page can be short
// or empty with more to come. With an error, nodes holds what was read before it.
async function readPages(requestGraph, query, variables, field) {
  const nodes = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    let body;
    try {
      const response = await requestGraph(query, { ...variables, after });
      if (!response.ok) return { nodes, error: `Graph request failed with status ${response.status}` };
      body = await response.json();
    } catch (error) {
      if (needsConsent(error)) throw error;
      console.error('Graph read failed', { name: error.name });
      return { nodes, error: 'Graph request failed' };
    }
    const result = body?.data?.[field];
    if (body?.errors?.length || !Array.isArray(result?.edges)) {
      const reasons = (body?.errors ?? []).slice(0, 3).map((e) => [
        e?.extensions?.classification ?? e?.extensions?.errorType ?? e?.extensions?.code, String(e?.message).slice(0, 300),
      ]);
      console.error('Graph read refused', { reasons });
      return { nodes, error: 'Graph returned an error' };
    }
    nodes.push(...result.edges.map((edge) => edge?.node));
    if (!result.pageInfo?.hasNextPage) return { nodes, error: null };
    after = result.pageInfo.endCursor;
    if (!after) break;
  }
  return { nodes, error: `Incomplete list: more than the ${nodes.length} rows read` };
}

// expected holds the drawing ids as they were sent to the graph.
// Source states match the rule engine: found, none, not-connected. A missing scope returns an empty
// result rather than an error, and designs of other apps are in the same list. So it only passes when every
// expected drawing id came back.
export async function readLinkedDesigns({ requestGraph, cloudId, issueId, expected, now = new Date() }) {
  const answer = (state, items, extra) => ({ state, source: 'Catena register', at: now.toISOString(), items, ...extra });
  const { nodes: items, error } = await readPages(requestGraph, LINKED_DESIGNS_QUERY, { id: issueAri(cloudId, issueId) }, 'jiraWorkItemLinkedExternalDesigns');
  const blocked = (reason) => answer('not-connected', items, { error: reason });
  if (error) return blocked(error);
  const returned = new Set(items.map((item) => item?.externalId));
  const matched = expected.filter((id) => returned.has(id)).length;
  if (matched < expected.length) {
    console.error('Linked drawings missing from the graph', { expected: expected.length, matched, returned: items.length });
    return blocked(items.length && !matched
      ? `The graph returned ${items.length} design(s), but their ids did not match the ${expected.length} linked drawing(s)`
      : `Expected ${expected.length} linked drawing(s), the graph returned ${matched} (scope off or not indexed yet)`);
  }
  return answer(items.length ? 'found' : 'none', items);
}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,99}-\d{1,19}$/;

// Other work orders linked to the same drawings, one item each, as the person may see them.
// register is every drawing the register knows. Its number and revision are shown, never the graph's own text, and a
// design of another app is left out. finished holds the keys of finished work orders.
export async function readSharedDrawings({ requestGraph, queryKey = SHARED_DRAWINGS_KEY, cloudId, issueId, issueKey, register, now = new Date() }) {
  const self = issueAri(cloudId, issueId);
  const { nodes, error } = await readPages(requestGraph, SHARED_DRAWINGS_QUERY, { queryKey, queryParams: { id: self } }, 'customQuery');
  const drawings = new Map(register.map((d) => [designId(d), d]));
  const orders = new Map();
  const finished = new Set();
  for (const node of nodes) {
    const columns = Array.isArray(node?.columns) ? node.columns : [];
    const value = (name) => columns.find((c) => c?.key === name)?.value;
    const other = value('other');
    const { key, summary, status } = other?.data ?? {};
    const drawing = drawings.get(value('design')?.data?.externalId);
    if (!drawing || typeof key !== 'string' || !ISSUE_KEY.test(key) || other.id === self || key === issueKey) continue;
    if (status?.statusCategory?.key === 'done') {
      finished.add(key);
      continue;
    }
    if (!orders.has(key)) orders.set(key, { key, summary: typeof summary === 'string' ? summary.slice(0, 255) : '', drawings: new Map() });
    const { number, revision } = drawing;
    orders.get(key).drawings.set(designId(drawing), { number, revision, superseded: drawing.status === 'superseded' });
  }
  const items = [...orders.values()].map((order) => ({ ...order, drawings: [...order.drawings.values()] }));
  const state = error ? 'not-connected' : items.length ? 'found' : 'none';
  return { state, source: 'Teamwork Graph', at: now.toISOString(), items, finished: [...finished], ...(error && { error }) };
}
