// What the pack is built from. Each reader returns { state, source, at, items }.
import { needsConsent } from '../errors.js';
import { belongs, keysOf } from '../workOrder.js';

export const PROCEDURE_SPACE = 'CATENA';
const MAX_LISTS = 4; // of 250 pages each

const unread = (source, reason) => ({ state: 'not-connected', source, at: null, items: [], reason });
const listed = (source, at, items) => ({ state: items.length ? 'found' : 'none', source, at, items });
const upper = (s) => String(s).toUpperCase();

// Register, people and gaps live in app storage and are read again every time a release is checked.
export async function readStored(store) {
  const [register, people, gaps] = await Promise.all([
    store.get('register', 'main'), store.get('people', 'main'), store.list('gap'),
  ]);
  return { register: register?.body ?? null, people: people?.body.people ?? null, gaps };
}

// The issued revision of each drawing number.
export const issuedFor = (drawings) => new Map(drawings.filter((d) => d.status === 'issued').map((d) => [upper(d.number), d]));

// Drawings that show the asset, at the revision the pack linked.
export function drawingsSource(register, assetKey, links) {
  const source = 'Catena register';
  if (!Array.isArray(register?.drawings)) return unread(source);
  const current = issuedFor(register.drawings);
  const items = Object.entries(links).map(([number, revision]) => {
    const linked = register.drawings.find((d) => upper(d.number) === number && upper(d.revision) === upper(revision));
    const now = current.get(number);
    return {
      ...(linked ?? { number, revision }),
      currentRevision: now?.revision ?? null, currentIssuedDate: now?.issuedDate ?? null, currentUrl: now?.url ?? null,
    };
  });
  const result = listed(source, register.loadedOn ?? null, items);
  const unlinked = [...current.values()].some((d) => d.assetKeys.includes(assetKey) && !Object.hasOwn(links, upper(d.number)));
  return unlinked ? { ...result, state: 'stale' } : result;
}

// Adds drawings the register now shows for the asset. A revision already linked is never moved here.
export function linkDrawings(register, assetKey, links) {
  const added = { ...links };
  for (const [number, d] of issuedFor(register?.drawings ?? [])) {
    if (d.assetKeys.includes(assetKey) && !Object.hasOwn(added, number)) added[number] = d.revision;
  }
  return added;
}

export function peopleSource(catalogue, ids) {
  const source = 'Catena contractor records';
  if (!Array.isArray(catalogue)) return unread(source);
  // A chosen person with no record stays in the list, holding nothing, so release blocks on them.
  const items = ids.map((id) => catalogue.find((p) => p.id === id)
    ?? { id, name: `${id} (record missing)`, role: 'unknown', certificates: [] });
  return listed(source, null, items);
}

export const certificateRegister = (catalogue) =>
  (catalogue ?? []).flatMap((p) => (p.certificates ?? []).map((c) => ({ number: c.number, personId: p.id })));

// The work order's own gaps carry its current key, so the release rule never takes them for another's.
export function gapsSource(gaps, assetKey, issueId, doc) {
  const source = 'Catena gap records';
  if (gaps.truncated) return unread(source);
  const keys = keysOf(doc);
  const open = gaps.items.map((g) => ({
    ...g.body, id: g.id, workOrderKey: belongs(g.body, issueId, keys) ? doc.snapshot.workOrder.key : g.body.workOrderKey,
  }))
    .filter((g) => g.status !== 'closed' && upper(g.assetKey) === assetKey);
  return listed(source, null, open);
}

// The Confluence fallback: pages in one named space whose title matches the pack's procedure rule.
// request(path parts) is bound to the caller's Confluence client.
export async function readProcedure({ api, route, asApp, match }) {
  const source = 'Confluence (fallback)';
  const failed = (why) => unread(source, `${why}, so the procedure could not be checked.`);
  const refused = (res) => failed([401, 403].includes(res.status)
    ? `Access to the Confluence space ${PROCEDURE_SPACE} was refused (Catena must be installed in Confluence as well as Jira)`
    : `Confluence did not answer (status ${res.status ?? 'unknown'})`);
  try {
    const client = asApp ? api.asApp() : api.asUser();
    const spaces = await client.requestConfluence(route`/wiki/api/v2/spaces?keys=${PROCEDURE_SPACE}`);
    if (!spaces.ok) return refused(spaces);
    const space = (await spaces.json()).results?.[0];
    if (!space) return failed(`The Confluence space ${PROCEDURE_SPACE} was not found or you cannot see it`);
    const pages = [];
    let next = null;
    for (let i = 0; i < MAX_LISTS; i += 1) {
      const res = await client.requestConfluence(next
        ? route`/wiki/api/v2/spaces/${space.id}/pages?status=current&limit=250&cursor=${next}`
        : route`/wiki/api/v2/spaces/${space.id}/pages?status=current&limit=250`);
      if (!res.ok) return refused(res);
      const body = await res.json();
      pages.push(...body.results);
      // Only the cursor is taken from the link, never its address.
      next = body._links?.next ? new URL(body._links.next, 'https://confluence.invalid').searchParams.get('cursor') ?? 'unreadable' : null;
      if (!next) break;
    }
    const wanted = upper(match ?? '');
    const items = pages.filter((p) => upper(p.title).includes(wanted)).map((p) => ({
      id: String(p.id), name: p.title, currentVersion: p.version?.number ?? null,
      url: p._links?.webui ? `/wiki${p._links.webui}` : null,
    }));
    // shortcut: 1,000 pages. A larger space is reported stale, not "none found"; raise MAX_LISTS when that happens.
    const result = listed(source, null, items);
    return next ? { ...result, state: 'stale' } : result;
  } catch (error) {
    if (needsConsent(error)) throw error;
    console.error('Procedure read failed', { name: error.name });
    return failed('Confluence could not be read');
  }
}

// Marks each page with the version the pack linked. A linked page that is gone stays, with no current version.
export function procedureSource(read, links) {
  if (read.state === 'not-connected') return read;
  const items = read.items.map((p) => ({ ...p, linkedVersion: links[p.id]?.version ?? null }));
  for (const [id, link] of Object.entries(links)) {
    if (!items.some((p) => p.id === id)) items.push({ id, name: link.name, linkedVersion: link.version, currentVersion: null, url: null });
  }
  return { ...read, state: read.state === 'stale' ? 'stale' : items.length ? 'found' : 'none', items };
}
