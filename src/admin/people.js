// Contractor records kept by a Jira administrator. They stay in the app's own storage: never in the graph, never in a log.
import { randomUUID } from 'node:crypto';
import { certKey } from '../rules/certificates.js';
import { isDate } from '../rules/time.js';
import { ConflictError } from '../storage/documents.js';
import { belongs, keysOf } from '../workOrder.js';
import { Refused } from './guards.js';

const MAX_PEOPLE = 500;
const MAX_CERTIFICATES = 20;
const CONTROL = /[\u0000-\u001f\u007f]/;

function text(value, max, what) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean || clean.length > max || CONTROL.test(clean)) throw new Refused(`${what} is missing or longer than ${max} characters`);
  return clean;
}

export function createPeople({ store, pack, now = () => new Date() }) {
  const roles = pack.roles.map((r) => r.role);
  const types = [...new Set(pack.roles.flatMap((r) => r.certificates ?? []))];

  async function read() {
    const found = await store.get('people', 'main');
    return { people: found?.body.people ?? [], version: found?.version ?? 0, body: found?.body ?? {} };
  }

  async function list() {
    const { people, version } = await read();
    return {
      version, roles, types,
      people: people.map(({ id, name, role, certificates }) => ({ id, name, role, certificates: certificates ?? [] })),
    };
  }

  // The client says which version it was looking at, so nobody's change is overwritten unseen.
  async function current(version) {
    const found = await read();
    if (found.version !== version) throw new ConflictError();
    return found;
  }

  function certificate(given, n) {
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Refused('Invalid request');
    if (!types.includes(given.type)) throw new Refused(`Certificate ${n}: choose the type from the list`);
    const number = text(given.number, 64, `Certificate ${n}: the number`);
    if (!certKey(number)) throw new Refused(`Certificate ${n}: the number needs letters or digits`);
    if (!isDate(given.expires)) throw new Refused(`Certificate ${n}: enter a real expiry date, YYYY-MM-DD`);
    return { type: given.type, number, issuer: text(given.issuer, 100, `Certificate ${n}: the issuer`), expires: given.expires };
  }

  async function save({ id, name, role, certificates, version }, accountId) {
    const { people, body } = await current(version);
    const existing = id === null ? null : people.find((p) => p.id === id);
    if (existing === undefined) throw new Refused('That person is no longer in the records');
    if (!existing && people.length >= MAX_PEOPLE) throw new Refused(`There is room for ${MAX_PEOPLE} people`);
    if (!roles.includes(role)) throw new Refused('Choose the role from the list');
    if (!Array.isArray(certificates) || certificates.length > MAX_CERTIFICATES) {
      throw new Refused(`A person can have up to ${MAX_CERTIFICATES} certificates`);
    }
    const person = {
      // Keeps what this form does not show, such as the linked portal account.
      ...existing,
      id: existing?.id ?? `P-${randomUUID()}`,
      name: text(name, 100, 'The name'),
      role,
      certificates: certificates.map((c, i) => certificate(c, i + 1)),
      changedBy: accountId,
      changedAt: now().toISOString(),
    };
    const others = new Set(people.filter((p) => p !== existing).flatMap((p) => (p.certificates ?? []).map((c) => certKey(c.number))));
    for (const c of existing?.certificates ?? []) if (c.reused) others.add(certKey(c.number));
    const own = new Set();
    for (const { type, number } of person.certificates) {
      if (others.has(certKey(number))) throw new Refused(`Certificate ${number} is already recorded for another person`);
      const key = `${type}/${certKey(number)}`;
      if (own.has(key)) throw new Refused(`Certificate ${number} is listed twice`);
      own.add(key);
    }
    const next = existing ? people.map((p) => (p === existing ? person : p)) : [...people, person];
    await store.save('people', 'main', { ...body, people: next }, version);
    return list();
  }

  // Work orders that still rely on this person: their record is open, or no record of theirs has been accepted yet.
  async function openWork(person) {
    const [packs, records] = await Promise.all([store.list('pack'), store.list('evidence')]);
    if (packs.truncated || records.truncated) throw new Refused('There are too many work orders to check, so nobody can be removed');
    // A work order that moved project keeps its record under the old key, so the two are matched by issue id first.
    const sameWork = (record, p) => belongs({ issueId: record.body.issueId, workOrderKey: record.id }, p.id, keysOf(p.body));
    const accepted = records.items.filter((r) => r.body.status === 'accepted');
    const onPack = packs.items
      .filter((p) => p.body.details?.people?.includes(person.id) && !accepted.some((r) => sameWork(r, p)))
      .map((p) => p.body.issueKey);
    const onRecord = records.items
      .filter((r) => r.body.status !== 'accepted'
        && r.body.people?.some((p) => p.personId === person.id || (person.accountId && p.id === person.accountId)))
      .map((r) => packs.items.find((p) => sameWork(r, p))?.body.issueKey ?? r.id);
    return [...new Set([...onPack, ...onRecord])];
  }

  async function remove({ id, version }) {
    const { people, body } = await current(version);
    const person = people.find((p) => p.id === id);
    if (!person) throw new Refused('That person is no longer in the records');
    const open = await openWork(person);
    if (open.length) {
      const more = open.length > 5 ? ` and ${open.length - 5} more` : '';
      throw new Refused(`${person.name} is named on open work: ${open.slice(0, 5).join(', ')}${more}. Take them off the work order, or close its field record, first`);
    }
    await store.save('people', 'main', { ...body, people: people.filter((p) => p !== person) }, version);
    return list();
  }

  return { list, save, remove };
}
