export const LINKED_DESIGNS_QUERY = `
query CatenaLinkedDesigns($id: ID!) {
  jiraWorkItemLinkedExternalDesigns(id: $id, first: 25) {
    edges {
      node {
        __typename
        ... on ExternalDesign {
          id externalId displayName description url status type lastUpdatedAt
          provider { name }
        }
      }
    }
    pageInfo { hasNextPage }
  }
}`;

// Source states: found, none_found, not_connected. A missing scope returns an empty result
// rather than an error, so an empty result where links are expected is never "none found".
export async function readLinkedDesigns({ requestGraph, cloudId, issueId, expected }) {
  const blocked = (error, raw) => ({ state: 'not_connected', items: [], error, raw });
  let body;
  try {
    const response = await requestGraph(LINKED_DESIGNS_QUERY, {
      id: `ari:cloud:jira:${cloudId}:issue/${issueId}`,
    });
    if (!response.ok) return blocked(`Graph request failed with status ${response.status}`);
    body = await response.json();
  } catch (error) {
    console.error('Graph read failed', { name: error.name });
    return blocked('Graph request failed');
  }
  const result = body?.data?.jiraWorkItemLinkedExternalDesigns;
  if (body?.errors?.length || !Array.isArray(result?.edges)) return blocked('Graph returned an error', body);
  const items = result.edges.map((edge) => edge.node);
  if (!items.length && expected > 0) {
    return blocked(`Expected ${expected} linked drawing(s), the graph returned none (scope off or not indexed yet)`, body);
  }
  // shortcut: first page of 25 only, page with the cursor when a work order can carry more
  return {
    state: items.length ? 'found' : 'none_found',
    items,
    hasMore: Boolean(result.pageInfo?.hasNextPage),
    raw: body,
  };
}
