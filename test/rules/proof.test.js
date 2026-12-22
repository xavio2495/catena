import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkProof, hammingDistance } from '../../src/rules/proof.js';
import { cert, fire, snapshot } from './fixtures.js';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const submission = () => {
  const s = snapshot();
  return {
    recordId: 'WO-31', assetKey: 'CV-3', outcome: 'restored', window: s.workOrder.window, timeZone: s.timeZone,
    tag: { nonce: 'N1', printedAt: '2026-12-22T09:00:00Z', retired: ['OLD'] },
    submitterId: 'sam', people: s.people.items,
    items: [
      { itemId: 'valve-photo', sha256: A, dhash: '0000000000000000', tagNonce: 'N1', receivedAt: '2026-12-22T11:00:00Z' },
      { itemId: 'drain-pressure', value: 62, unit: 'psi', receivedAt: '2026-12-22T11:00:00Z' },
      { itemId: 'attest', text: 'Sam Lee', by: 'sam', at: '2026-12-22T11:00:00Z', receivedAt: '2026-12-22T11:00:00Z' },
    ],
    seen: { photos: [], certificates: [] },
  };
};
const photo = (s) => s.items[0];
const old = (o) => ({ recordId: 'WO-12', sha256: B, dhash: 'ffffffffffffffff', ...o });
const certItem = (s, o, seen = []) => {
  s.outcome = 'replaced';
  s.seen.certificates = seen;
  s.items.push({ itemId: 'valve-certificate', sha256: B, receivedAt: '2026-12-22T11:00:00Z', certificate: { ...cert('sprinkler-fitter', 'SF-1'), personId: 'sam', ...o } });
};

// [name, change, verdict, check code]
const cases = [
  ['complete and clean', () => {}, 'ok'],
  ['C1 missing item', (s) => s.items.pop(), 'reject', 'C1'],
  ['C1 unknown outcome', (s) => { s.outcome = 'x'; }, 'reject', 'C1'],
  ['C2 reused file', (s) => { s.seen.photos = [old({ sha256: A.toUpperCase() })]; }, 'reject', 'C2'],
  ['C2 same record is not reuse', (s) => { s.seen.photos = [old({ recordId: 'WO-31', sha256: A, dhash: '0000000000000000' })]; }, 'ok'],
  ['C2 history missing', (s) => { delete s.seen; }, 'reject', 'C2'],
  ['C3 distance 8 flags', (s) => { s.seen.photos = [old({ dhash: '00000000000000ff' })]; }, 'flag', 'C3'],
  ['C3 distance 9 passes', (s) => { s.seen.photos = [old({ dhash: '00000000000001ff' })]; }, 'ok'],
  ['C3 no dhash', (s) => { delete photo(s).dhash; }, 'flag', 'C3'],
  ['C4 no tag', (s) => { delete photo(s).tagNonce; }, 'reject', 'C4'],
  ['C4 wrong tag', (s) => { photo(s).tagNonce = 'N2'; }, 'reject', 'C4'],
  ['C4 retired tag', (s) => { photo(s).tagNonce = 'OLD'; }, 'reject', 'C4'],
  ['C5 after window', (s) => { photo(s).receivedAt = '2026-12-22T16:00:01Z'; }, 'flag', 'C5'],
  ['C5 end of window', (s) => { photo(s).receivedAt = '2026-12-22T16:00:00Z'; }, 'ok'],
  ['C6 camera time before print', (s) => { photo(s).exifTime = '2026:12:01 10:00:00'; }, 'flag', 'C6'],
  ['C6 local camera time inside', (s) => { s.timeZone = 'Asia/Kolkata'; photo(s).exifTime = '2026:12:22 15:00:00'; }, 'ok'],
  ['C6 phone on another offset than the site', (s) => { s.timeZone = 'UTC'; photo(s).exifTime = '2026-12-22T15:30:00+05:30'; }, 'ok'],
  ['C6 unreadable camera time', (s) => { photo(s).exifTime = 'yesterday'; }, 'flag', 'C6'],
  ['C6 good EXIF does not rescue a late upload', (s) => { photo(s).exifTime = '2026-12-22T11:00:00Z'; photo(s).receivedAt = '2026-12-23T11:00:00Z'; }, 'flag', 'C5'],
  ['C7 below range', (s) => { s.items[1].value = 45; }, 'reject', 'C7'],
  ['C7 on the limit', (s) => { s.items[1].value = '50'; }, 'ok'],
  ['C7 not a number', (s) => { s.items[1].value = 'high'; }, 'reject', 'C7'],
  ['C7 wrong unit', (s) => { s.items[1].unit = 'bar'; }, 'reject', 'C7'],
  ['C8 valid certificate', (s) => certItem(s), 'ok'],
  ['C8 expired', (s) => certItem(s, { expires: '2026-12-21' }), 'reject', 'C8'],
  ['C8 number of another person', (s) => certItem(s, {}, [{ number: 'SF-1', personId: 'joe' }]), 'reject', 'C8'],
  ['C8 pending use by another person only flags', (s) => certItem(s, {}, [{ number: 'SF-1', personId: 'joe', accepted: false }]), 'flag', 'C8'],
  ['C8 number on another asset', (s) => certItem(s, {}, [{ number: 'SF-1', personId: 'sam', assetKey: 'CV-9' }]), 'flag', 'C8'],
  ['C8 another person on another asset', (s) => certItem(s, {}, [{ number: 'SF-1', personId: 'joe', assetKey: 'CV-9' }]), 'reject', 'C8'],
  ['C9 submitter not named', (s) => { s.submitterId = 'joe'; s.items[2].by = 'joe'; }, 'reject', 'C9'],
  ['C9 competence lapsed', (s) => { s.people[0].certificates[0].expires = '2026-01-01'; }, 'reject', 'C9'],
  ['C9 attestation by someone else', (s) => { s.items[2].by = 'lee'; }, 'reject', 'C9'],
  ['C10 accepted item replaced', (s) => { s.previous = [{ itemId: 'valve-photo', decision: 'accept', sha256: B }]; }, 'reject', 'C10'],
  ['C10 accepted items need not return', (s) => { s.previous = [{ itemId: 'valve-photo', decision: 'accept', sha256: B }, { itemId: 'attest', decision: 'accept' }]; s.items = [s.items[1]]; }, 'ok'],
  ['C10 accepted reading carried over unchanged', (s) => { s.previous = [{ itemId: 'drain-pressure', decision: 'accept', value: 62, unit: 'psi' }]; }, 'ok'],
  ['C10 accepted reading changed', (s) => { s.previous = [{ itemId: 'drain-pressure', decision: 'accept', value: 60, unit: 'psi' }]; }, 'reject', 'C10'],
  ['C10 rejected file sent again', (s) => { s.previous = [{ itemId: 'valve-photo', decision: 'reject', sha256: A }]; }, 'reject', 'C10'],
  ['C10 rejected item not resent', (s) => { s.previous = [{ itemId: 'valve-photo', decision: 'reject', sha256: B }]; s.items.shift(); }, 'reject', 'C1'],
];

for (const [name, change, verdict, code] of cases) {
  test(`proof: ${name}`, () => {
    const s = submission();
    change(s);
    const r = checkProof(s, fire);
    assert.equal(r.verdict, verdict, JSON.stringify(r.checks));
    if (code) assert.ok(r.checks.some((c) => c.code === code), JSON.stringify(r.checks));
    assert.equal(r.canSubmit, !r.missing.length && s.outcome !== 'x');
  });
}

test('proof: hamming distance rejects unusable hashes', () => {
  assert.equal(hammingDistance('00', '0000000000000000'), null);
});
