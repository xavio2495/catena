import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoDetails } from '../../src/demo/details.js';
import { DEMO_ASSETS } from '../../src/demo/assets.js';
import { DEMO_PEOPLE } from '../../src/demo/people.js';

test('demo details name a demo asset, one person per role and a window that holds the present', () => {
  const now = Date.parse('2026-12-31T23:59:59Z');
  const details = demoDetails([{ id: 'P-2', role: 'other' }, ...DEMO_PEOPLE, { id: 'P-3', role: 'technician' }], now);
  assert.deepEqual(details, {
    assetKey: 'CV-3', timeZone: 'UTC', start: '2026-12-31 23:00', end: '2027-01-01 23:00', people: ['P-SAM', 'P-LEE'],
  });
  assert.ok(DEMO_ASSETS.some((a) => a.key === details.assetKey));
  assert.deepEqual(demoDetails([], now).people, []);
});
