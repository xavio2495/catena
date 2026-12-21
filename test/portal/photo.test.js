import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PIXELS } from '../../src/portal/image.js';
import { MAX_BYTES } from '../../src/portal/checks.js';
import { planPhoto } from '../../static/portal/src/photo.js';

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const HEIC = [0, 0, 0, 24, ...Buffer.from('ftypheic')].slice(0, 8);
const plan = (over) => planPhoto({ head: JPEG, bytes: 4e6, width: 4032, height: 3024, ...over });

test('a normal 12 MP JPEG is sent untouched, so its bytes and camera time survive', () => {
  assert.deepEqual(plan(), { width: 4032, height: 3024, keep: true });
});

test('HEIC is redrawn as JPEG at full size, whatever type the phone claims', () => {
  assert.deepEqual(plan({ head: HEIC }), { width: 4032, height: 3024, keep: false });
});

test('24, 48 and 200 MP photos are scaled under the canvas and server limits', () => {
  for (const [width, height] of [[5712, 4284], [8064, 6048], [16320, 12240], [6048, 8064]]) {
    const p = plan({ width, height });
    assert.equal(p.keep, false);
    assert.ok(p.width * p.height <= 12_000_000 && p.width * p.height < MAX_PIXELS);
    assert.ok(Math.abs(p.width / p.height - width / height) < 0.001);
  }
});

test('whatever is sent untouched is inside the server limits', () => {
  assert.equal(plan({ bytes: MAX_BYTES }).keep, false);
  assert.equal(plan({ width: 4618, height: 3464 }).keep, true);
  assert.ok(4618 * 3464 < MAX_PIXELS);
});
