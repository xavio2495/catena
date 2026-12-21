import { certKey } from '../rules/certificates.js';

// Demo contractors. These records stay in the app's own storage and are never written to the graph.
const cert = (type, number, issuer) => ({ type, number, issuer, expires: '2027-12-31' });

export const DEMO_PEOPLE = [
  { id: 'P-SAM', name: 'Sam Okafor', organisation: 'Northside Sprinkler Services', role: 'technician',
    certificates: [cert('sprinkler-fitter', 'SF-20418', 'Demo Fitters Board')] },
  { id: 'P-LEE', name: 'Lee Martin', organisation: 'Harbour Fire Watch', role: 'fire-watch',
    certificates: [cert('fire-watch', 'FW-7731', 'Demo Safety Council')] },
];

// What the portal's "Use sample certificate" fills in: Sam's own certificate.
export const SAMPLE_CERTIFICATE = { ...DEMO_PEOPLE[0].certificates[0], holder: DEMO_PEOPLE[0].name };

const numbers = (person) => (person.certificates ?? []).map((c) => certKey(c.number));

// Adds the demo people that are missing. A stored person is never replaced, and a certificate number already in use
// is not added twice, because release refuses a number held by two people.
export async function loadDemoPeople(store) {
  const found = await store.get('people', 'main');
  const people = found?.body.people ?? [];
  const taken = new Set(people.flatMap(numbers));
  const missing = DEMO_PEOPLE.filter((p) => !people.some((x) => x.id === p.id) && !numbers(p).some((n) => taken.has(n)));
  if (!missing.length) return false;
  await store.save('people', 'main', { ...found?.body, people: [...people, ...missing] }, found?.version ?? 0);
  return true;
}

// Still the person the demo loaded, with or without a portal account. One an administrator edited is the site's own.
export const isDemoPerson = (person) => DEMO_PEOPLE.some((p) => p.id === person.id && p.name === person.name && p.role === person.role
  && JSON.stringify(p.certificates) === JSON.stringify(person.certificates));
