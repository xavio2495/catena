// Finds account ids in what Catena stores, and takes a closed account out of it. Pure: nothing here reads or writes.
import { certKey } from '../rules/certificates.js';

const CLOSED_NAME = 'A closed account';

// The fields that hold an account id, each with the field beside it that says since when.
const FIELDS = {
  accountId: 'accountSetAt', accountSetBy: 'accountSetAt', changedBy: 'changedAt', openedBy: 'openedAt', by: 'at', assembledBy: 'assembledAt',
  submittedBy: 'receivedAt', reviewedBy: 'reviewedAt', acceptedBy: 'acceptedAt', submitterId: null, requester: null, coordinatorId: null,
};
// Jira's own "unknown", and what Catena writes where no person acted.
const NOBODY = ['unknown', 'transition', 'demo-second-person'];
const isAccount = (v) => typeof v === 'string' && /^[\w:-]{1,128}$/.test(v) && !NOBODY.includes(v) && !v.startsWith('closed:');

const approvalIds = (key) => (key.startsWith('approval|') ? [...key.matchAll(/"([^"]+)"/g)].slice(1).map((m) => m[1]) : []);

// Every [account id, time] in a document. The time is missing where an older version of the app did not store one.
export function* accountsIn(kind, node, since) {
  if (!node || typeof node !== 'object') return;
  const from = node.openedAt ?? node.takenAt ?? node.changedDate ?? since;
  for (const [key, value] of Object.entries(node)) {
    // The problem "approved by the requester" is named by both their ids.
    if (key === 'covers') for (const id of value.flatMap(approvalIds).filter(isAccount)) yield [id, node.at ?? from];
    // The people on an evidence record are listed by account id.
    const holds = Object.hasOwn(FIELDS, key) || (kind === 'evidence' && key === 'id');
    if (holds && isAccount(value)) yield [value, node[FIELDS[key]] ?? from];
    else yield* accountsIn(kind, value, from);
  }
}

function swap(node, closed) {
  if (typeof node === 'string') {
    if (approvalIds(node).some((id) => closed.has(id))) return node.replace(/"([^"]+)"/g, (whole, id) => (closed.has(id) ? `"${closed.get(id)}"` : whole));
    return closed.get(node) ?? node;
  }
  if (Array.isArray(node)) return node.map((x) => swap(x, closed));
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, swap(value, closed)]));
}

// The certificate claims of a closed account, by item.
const certificatesOf = (record, closed) => Object.entries(record.claims ?? {}).filter(([, c]) => c.certificate && closed.has(c.submittedBy));

const personOf = (record, id) => record.people.find((p) => p.id === id)?.personId ?? id;

// The certificate numbers that go when these accounts are erased. In evidence only an accepted use refuses another.
export function numbersIn(kind, id, body, closed) {
  if (kind === 'people') {
    return body.people.filter((p) => closed.has(p.accountId)).flatMap((p) => (p.certificates ?? []).map((c) => ({ key: certKey(c.number), personId: p.id })));
  }
  return certificatesOf(body, closed).filter(([item]) => body.decisions?.some((d) => d.itemId === item && d.decision === 'accept'))
    .map(([, c]) => ({ key: certKey(c.certificate.number), personId: personOf(body, c.certificate.personId), record: id }));
}

// Marks the same number where another person holds it, so that what was refused as reuse stays refused without the number.
export function markReused(kind, id, body, numbers) {
  const mark = (certificate, personId) => (numbers.some((n) => n.key && n.key === certKey(certificate.number) && n.personId !== personId && (!n.record || n.record !== id))
    ? { ...certificate, reused: true } : certificate);
  if (kind === 'people') return { ...body, people: body.people.map((p) => (p.certificates ? { ...p, certificates: p.certificates.map((c) => mark(c, p.id)) } : p)) };
  // One damaged record must not stop the erasure of everything else.
  if (!body.claims) return body;
  return { ...body, claims: Object.fromEntries(Object.entries(body.claims).map(([item, c]) => (
    [item, c.certificate ? { ...c, certificate: mark(c.certificate, personOf(body, c.certificate.personId)) } : c]))) };
}

function eraseEvidence(record, next, { closed, names }) {
  const out = { ...next };
  if (closed.has(record.coordinatorId)) out.coordinator = CLOSED_NAME;
  else if (names.has(record.coordinatorId)) out.coordinator = names.get(record.coordinatorId) ?? 'Site coordinator';
  const gone = record.people.filter((p) => closed.has(p.id));
  out.people = next.people.map((p, i) => (gone.includes(record.people[i]) ? { ...p, name: CLOSED_NAME, certificates: [] } : p));
  // By who sent them: the person may be gone from the record already.
  const mine = certificatesOf(record, closed);
  if (!gone.length && !mine.length) return out;
  const numbers = [...gone.flatMap((p) => p.certificates ?? []), ...mine.map(([, c]) => c.certificate)].map((c) => c.number).filter(Boolean);
  out.claims = { ...next.claims };
  for (const [id] of mine) out.claims[id] = { ...next.claims[id], objectKey: null, certificate: { personId: next.claims[id].certificate.personId } };
  // Deleted once this is saved, and named here until then. Uploads that no item names could be anybody's, so they stay.
  const files = mine.map(([, c]) => c.objectKey).filter(Boolean);
  if (files.length) out.toDelete = [...(record.toDelete ?? []), ...files];
  const tells = (text) => gone.some((p) => text.startsWith(`${p.name}:`)) || numbers.some((n) => text.includes(n));
  if (record.result?.checks) {
    out.result = { ...next.result, checks: next.result.checks.map((c) => (tells(c.text) ? { ...c, text: `${CLOSED_NAME}: a problem with this person or a certificate.` } : c)) };
  }
  return out;
}

// closed holds a random label for each closed account id. Two people never share one, or evidence by one could pass for
// the other's. names holds the present name of each changed account, or null. personIds are the closed contractors.
export function erase(kind, body, { closed, names, personIds }) {
  const next = swap(body, closed);
  if (kind === 'evidence') return eraseEvidence(body, next, { closed, names });
  if (kind === 'pack' && body.overrides) {
    // An override names the exact problems it covers, with certificate details.
    const about = (key) => personIds.some((id) => key.startsWith(`people|["${id}-`));
    next.overrides = next.overrides.map((o) => (o.covers?.some(about) ? { ...o, covers: o.covers.filter((key) => !about(key)) } : o));
  }
  if (kind === 'people') {
    next.people = body.people.map((p, i) => {
      if (closed.has(p.accountId)) {
        const { id, role, changedBy, changedAt } = next.people[i];
        return { id, role, changedBy, changedAt, name: CLOSED_NAME, certificates: [] };
      }
      return names.has(p.accountId) ? { ...next.people[i], accountName: names.get(p.accountId) ?? undefined } : next.people[i];
    });
  }
  return next;
}
