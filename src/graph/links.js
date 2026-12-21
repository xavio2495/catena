import { needsConsent } from '../errors.js';

export const LINKED_DESIGNS_QUERY = `
query CatenaLinkedDesigns($id: ID!, $after: String) {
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

// Source states match the rule engine: found, none, not-connected. A missing scope returns an empty
// result rather than an error, so fewer items than were linked is never a pass.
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
    if (body?.errors?.length || !Array.isArray(result?.edges)) return blocked('Graph returned an error', items, body);
    items.push(...result.edges.map((edge) => edge.node));
    if (!result.pageInfo?.hasNextPage) {
      if (items.length < expected) {
        return blocked(`Expected ${expected} linked drawing(s), the graph returned ${items.length} (scope off or not indexed yet)`, items, body);
      }
      return answer(items.length ? 'found' : 'none', items, { raw: body });
    }
    after = result.pageInfo.endCursor;
    if (!after) break;
  }
  return blocked(`Incomplete list: more than the ${items.length} drawings read`, items);
}
