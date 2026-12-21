import { readFileSync } from 'node:fs';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
export const fire = load('../../src/packs/fire-impairment.json');
export const lifting = load('./lifting.json');

export const NOW = '2026-12-22T09:00:00Z';
export const cert = (type, number, expires = '2027-06-30') => ({ type, number, issuer: 'Body', expires });

// A snapshot that passes every rule; each case breaks one thing.
export const snapshot = () => ({
  takenAt: '2026-12-22T08:30:00Z',
  timeZone: 'Europe/London',
  workOrder: {
    key: 'WO-31', assetKey: 'CV-3', requester: 'sam', approval: { by: 'priya', at: NOW },
    window: { start: '2026-12-22T10:00:00Z', end: '2026-12-22T16:00:00Z' },
  },
  drawings: { state: 'found', source: 'register', items: [
    { number: 'FP-201', revision: 'D', status: 'issued', currentRevision: 'D' },
    { number: 'FP-202', revision: 'B', status: 'issued', currentRevision: 'B' },
  ] },
  procedure: { state: 'found', source: 'SharePoint', items: [{ name: 'Impairment procedure', linkedVersion: '4', currentVersion: '4' }] },
  people: { state: 'found', items: [
    { id: 'sam', name: 'Sam', role: 'technician', certificates: [cert('sprinkler-fitter', 'SF-1')] },
    { id: 'lee', name: 'Lee', role: 'fire-watch', certificates: [cert('fire-watch', 'FW-9')] },
  ] },
  certificateRegister: [],
  gaps: { state: 'none', items: [] },
});
