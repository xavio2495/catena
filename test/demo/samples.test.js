// The three demo sample images give their documented results through the real checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HISTORIC_PHOTO } from '../../src/demo/historicPhoto.js';
import { sha256 } from '../../src/portal/checks.js';
import { readPhoto } from '../../src/portal/image.js';
import { loadPack } from '../../src/rules/pack.js';
import { checkProof } from '../../src/rules/proof.js';
import { scene, toJpeg } from '../portal/images.js';

const { pack } = loadPack(JSON.parse(readFileSync(new URL('../../src/packs/fire-impairment.json', import.meta.url))));
const reused = readFileSync(new URL('../../static/portal/src/sample-reused.jpg', import.meta.url));
const hex = (bytes) => Buffer.from(sha256(bytes), 'base64').toString('hex');

function photoChecks(bytes) {
  const at = '2026-12-22T11:00:00Z';
  const result = checkProof({
    recordId: 'ABC-1', assetKey: 'CV-3', outcome: 'restored', timeZone: 'Europe/London',
    window: { start: '2026-12-22T10:00:00Z', end: '2026-12-22T16:00:00Z' },
    tag: { nonce: 'K7M2QX9RTA', printedAt: '2026-12-22T09:00:00Z', retired: [] },
    submitterId: 'ana',
    people: [{ id: 'ana', name: 'Ana', role: 'technician', certificates: [{ type: 'sprinkler-fitter', number: 'SF-1', issuer: 'B', expires: '2027-06-30' }] }],
    items: [{ itemId: 'valve-photo', sha256: hex(bytes), receivedAt: at, ...readPhoto(bytes) }],
    seen: { photos: [HISTORIC_PHOTO], certificates: [] },
  }, pack);
  return result.checks.filter((c) => c.itemId === 'valve-photo').map((c) => `${c.code} ${c.level}: ${c.text}`);
}

test('the stored hashes are those of the shipped reused sample', () => {
  assert.equal(HISTORIC_PHOTO.sha256, hex(reused));
  assert.equal(HISTORIC_PHOTO.dhash, readPhoto(reused).dhash);
});

test('good passes, reused is rejected as reused, wrong tag is rejected for the tag', () => {
  for (const seed of [1, 2, 3, 99, 123456]) assert.deepEqual(photoChecks(toJpeg(scene(seed, 1600, 1200, 'K7M2QX9RTA'), 90)), [], `good ${seed}`);
  const again = photoChecks(reused);
  assert.ok(again.some((c) => c.startsWith('C2 reject: File reused on WO-12 (sample history)')), again.join('; '));
  assert.ok(again.some((c) => c.startsWith('C4 reject')));
  const wrong = photoChecks(toJpeg(scene(5, 1600, 1200, '0000000000'), 90));
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /^C4 reject: The photo shows the tag of another record/);
});
