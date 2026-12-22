// Work orders on another revision of a drawing in the pack. In the graph each revision is a design of its own, so the
// graph cannot join them; the links Catena keeps for itself can.
import { designId } from '../graph/design.js';
import { currentIssues } from '../workOrder.js';

const MAX_REVISIONS = 50;
const MAX_ORDERS = 200;
const upper = (s) => String(s ?? '').trim().toUpperCase();

// inPack is the pack's revision by drawing number. linksOf gives the work order keys Catena stored, by drawing id.
// client is the person's own, so a work order they cannot open is never named. partial means a limit was reached.
export async function readOtherRevisions({ client, route, linksOf, issueId, inPack, register }) {
  const others = register
    .filter((d) => Object.hasOwn(inPack, upper(d.number)) && upper(d.revision) !== upper(inPack[upper(d.number)]))
    .sort((a, b) => String(b.issuedDate).localeCompare(String(a.issuedDate)));
  const read = others.slice(0, MAX_REVISIONS);
  const links = await linksOf(read.map(designId));
  const byKey = new Map();
  for (const d of read) {
    const drawing = { number: d.number, revision: d.revision, superseded: d.status === 'superseded' };
    for (const key of links.get(designId(d)) ?? []) byKey.set(key, [...(byKey.get(key) ?? []), drawing]);
  }
  const keys = [...byKey.keys()];
  const issues = await currentIssues(client, route, keys.slice(0, MAX_ORDERS), ['summary', 'status']);
  const items = [];
  const finished = [];
  for (const [id, { key, fields }] of issues) {
    if (id === issueId) continue;
    if (fields.status?.statusCategory?.key === 'done') finished.push(key);
    // Jira answers for an old key with the new one, and then the drawing is not known. The work order still counts.
    else items.push({ key, summary: String(fields.summary ?? '').slice(0, 255), others: byKey.get(key) ?? [] });
  }
  return { items, finished, partial: others.length > MAX_REVISIONS || keys.length > MAX_ORDERS };
}

// One list from both reads. What Jira says about finished work is newer than what the graph says.
export function joinShared(graph, other) {
  const orders = new Map(graph.items.filter((o) => !other.finished.includes(o.key)).map((o) => [o.key, { ...o, others: [] }]));
  for (const { key, summary, others } of other.items) {
    const known = orders.get(key);
    const same = (a) => (b) => upper(a.number) === upper(b.number) && upper(a.revision) === upper(b.revision);
    orders.set(key, { key, summary, drawings: known?.drawings ?? [], others: others.filter((d) => !known?.drawings.some(same(d))) });
  }
  const items = [...orders.values()];
  const finished = new Set([...graph.finished, ...other.finished].filter((key) => !orders.has(key))).size;
  const failed = graph.error || other.error;
  return {
    state: items.length ? 'found' : failed ? 'not-connected' : 'none',
    items, finished, partial: other.partial, graphError: graph.error ?? null, otherError: other.error ?? null,
    ...(!graph.error && { source: graph.source, at: graph.at }),
  };
}
