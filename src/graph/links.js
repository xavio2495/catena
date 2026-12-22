import { needsConsent } from '../errors.js';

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

const MAX_PAGES = 20;

// expected holds the drawing ids as they were sent to the graph.
// Source states match the rule engine: found, none, not-connected. A missing scope returns an empty
// result rather than an error, and designs of other apps are in the same list. So it only passes when every
// expected drawing id came back.
export async function readLinkedDesigns({ requestGraph, cloudId, issueId, expected, now = new Date() }) {
  const answer = (state, items, extra) => ({ state, source: 'Catena register', at: now.toISOString(), items, ...extra });
  const blocked = (error, items = [], raw) => answer('not-connected', items, { error, raw });
  const items = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    let body;
    try {
      const response = await requestGraph(LINKED_DESIGNS_QUERY, {
        id: `ari:cloud:jira:${cloudId}:issue/${issueId}`,
        after,
      });
      if (!response.ok) return blocked(`Graph request failed with status ${response.status}`, items);
      body = await response.json();
    } catch (error) {
      if (needsConsent(error)) throw error;
      console.error('Graph read failed', { name: error.name });
      return blocked('Graph request failed', items);
    }
    const result = body?.data?.jiraWorkItemLinkedExternalDesigns;
    if (body?.errors?.length || !Array.isArray(result?.edges)) {
      const reasons = (body?.errors ?? []).slice(0, 3).map((e) => [e?.extensions?.classification ?? e?.extensions?.errorType, String(e?.message).slice(0, 300)]);
      console.error('Graph read refused', { reasons });
      return blocked('Graph returned an error', items, body);
    }
    items.push(...result.edges.map((edge) => edge.node));
    if (!result.pageInfo?.hasNextPage) {
      const returned = new Set(items.map((item) => item?.externalId));
      const matched = expected.filter((id) => returned.has(id)).length;
      if (matched < expected.length) {
        console.error('Linked drawings missing from the graph', { expected: expected.length, matched, returned: items.length });
        return blocked(items.length && !matched
          ? `The graph returned ${items.length} design(s), but their ids did not match the ${expected.length} linked drawing(s)`
          : `Expected ${expected.length} linked drawing(s), the graph returned ${matched} (scope off or not indexed yet)`, items, body);
      }
      return answer(items.length ? 'found' : 'none', items, { raw: body });
    }
    after = result.pageInfo.endCursor;
    if (!after) break;
  }
  return blocked(`Incomplete list: more than the ${items.length} drawings read`, items);
}
