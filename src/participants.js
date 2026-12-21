const PAGES = 20;

// Everyone a request is shared with, read to the last page. Throws when any part cannot be read, so that a short
// list is never taken for the whole one. shortcut: 1000 people; raise PAGES if a request has more.
export async function participants(client, route, requestKey) {
  const found = [];
  for (let page = 0; page < PAGES; page++) {
    const res = await client.requestJira(route`/rest/servicedeskapi/request/${requestKey}/participant?start=${found.length}&limit=50`);
    if (!res.ok) throw new Error(`Participants read failed with status ${res.status}`);
    const { values, isLastPage } = await res.json();
    if (!Array.isArray(values)) throw new Error('The participants have an unknown form');
    found.push(...values);
    if (isLastPage === true) return found;
    if (!values.length) break;
  }
  throw new Error('The participants could not be read to the end');
}
