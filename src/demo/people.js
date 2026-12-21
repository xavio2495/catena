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

// Returns without writing when people are already stored, so real records are never replaced.
export async function loadDemoPeople(store) {
  const found = await store.get('people', 'main');
  if (found?.body.people?.length) return false;
  await store.save('people', 'main', { ...found?.body, people: DEMO_PEOPLE }, found?.version ?? 0);
  return true;
}
