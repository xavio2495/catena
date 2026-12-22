// The other work orders on the drawings of a pack. The graph finds those on the same revision; the links Catena keeps
// for itself find those on any revision, and still hold a link whose graph write failed.
import { designId } from '../graph/design.js';
import { currentIssues } from '../workOrder.js';

const MAX_REVISIONS = 50;
const MAX_ORDERS = 1000; // what one Jira call takes
const upper = (s) => String(s ?? '').trim().toUpperCase();

// inPack is the pack's revision by drawing number. linksOf gives the work order keys Catena stored, by drawing id.
// byKey has the newest links first, read holds the ids that were looked up, and partial means a limit was reached.
export async function readStoredLinks({ linksOf, inPack, register }) {
  const own = (d) => upper(d.revision) === upper(inPack[upper(d.number)]);
  // The pack's own revisions first, then the newest.
  const all = register.filter((d) => Object.hasOwn(inPack, upper(d.number)))
    .sort((a, b) => own(b) - own(a) || String(b.issuedDate).localeCompare(String(a.issuedDate)));
  const read = all.slice(0, MAX_REVISIONS);
  const links = await linksOf(read.map(designId));
  const byKey = new Map();
  const age = new Map(); // places from the end of a list, where the newest link is
  for (const d of read) {
    const drawing = { number: d.number, revision: d.revision, superseded: d.status === 'superseded' };
    const keys = links.get(designId(d)) ?? [];
    keys.forEach((key, i) => {
      byKey.set(key, [...(byKey.get(key) ?? []), drawing]);
      age.set(key, Math.min(age.get(key) ?? Infinity, keys.length - i));
    });
  }
  return { byKey: new Map([...byKey].sort(([a], [b]) => age.get(a) - age.get(b))), read: new Set(read.map(designId)), partial: all.length > MAX_REVISIONS };
}

// The graph can keep a link long after Catena took it away. Drops what is on no drawing number of this pack, and what
// Catena's own links, where they were read, no longer hold. Anything they could not answer for stays.
export function stillLinked(orders, stored, inPack) {
  const holds = (key, d) => (stored.byKey.get(key) ?? []).some((x) => designId(x) === designId(d));
  return orders.map(({ key, drawings }) => ({
    key, drawings: drawings.filter((d) => Object.hasOwn(inPack, upper(d.number)) && (!stored.read.has(designId(d)) || holds(key, d))),
  })).filter((o) => o.drawings.length);
}

// Jira has the last word on every work order, whichever read found it: whether this person may see it, whether Catena
// is on in its space (enabled holds the project ids), and whether it is finished. client is the person's own.
// The stored links may also be kept by issue id.
export async function nameOrders({ client, route, issueId, enabled, graph, stored }) {
  const inGraph = new Map(graph.items.map((o) => [o.key, o.drawings]));
  const keys = [...new Set([...stored.byKey.keys(), ...inGraph.keys()])];
  const issues = await currentIssues(client, route, keys.slice(0, MAX_ORDERS), ['summary', 'status']);
  const items = [];
  let finished = 0;
  for (const [id, { key, projectId, fields }] of issues) {
    if (id === issueId || !enabled.has(projectId)) continue;
    if (fields.status?.statusCategory?.key === 'done') {
      finished += 1;
      continue;
    }
    const drawings = inGraph.get(key) ?? [];
    const known = new Set(drawings.map(designId));
    // Jira answers for an old key with the new one, and then the drawing is not known. The work order still counts.
    items.push({
      key, summary: String(fields.summary ?? '').slice(0, 255), drawings,
      stored: (stored.byKey.get(key) ?? stored.byKey.get(id) ?? []).filter((d) => !known.has(designId(d))),
    });
  }
  return { items, finished, partial: stored.partial || keys.length > MAX_ORDERS };
}
