// Reuse detector corpus on 50 generated scenes (not camera photos). Run on its own:
//   node --test --test-concurrency=1 test/portal/reuse.corpus.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dhash, pixels, readPhoto } from '../../src/portal/image.js';
import { sha256 } from '../../src/portal/checks.js';
import { DHASH_MAX_DISTANCE, hammingDistance } from '../../src/rules/proof.js';
import { scene, toJpeg } from './images.js';

function crop({ data, width, height }, share) {
  const w = Math.round(width * (1 - share)), h = Math.round(height * (1 - share));
  const left = (width - w) >> 1, top = (height - h) >> 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) data.copy(out, y * w * 4, ((y + top) * width + left) * 4, ((y + top) * width + left + w) * 4);
  return { data: out, width: w, height: h };
}
function half({ data, width, height }) {
  const out = Buffer.alloc((width / 2) * (height / 2) * 4);
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) data.copy(out, (y * (width / 2) + x) * 4, (y * 2 * width + x * 2) * 4, (y * 2 * width + x * 2) * 4 + 4);
  }
  return { data: out, width: width / 2, height: height / 2 };
}
const brighter = (image) => ({ ...image, data: Buffer.from(image.data.map((v, i) => (i % 4 === 3 ? v : Math.min(255, v * 1.15)))) });
const hash = (bytes) => dhash(pixels(bytes));

test('reuse detector on generated scenes', (t) => {
  const variants = {
    're-encoded at 80': (image) => toJpeg(image, 80),
    'cropped 10%': (image) => toJpeg(crop(image, 0.1)),
    'resized 50%': (image) => toJpeg(half(image)),
    'brightness +15%': (image) => toJpeg(brighter(image)),
  };
  const found = Object.fromEntries(Object.keys(variants).map((k) => [k, 0]));
  const originals = [];
  for (let seed = 1; seed <= 50; seed++) {
    const image = scene(seed);
    const bytes = toJpeg(image);
    assert.equal(sha256(Buffer.from(bytes)), sha256(bytes), 'an exact copy has the same SHA-256');
    const original = hash(bytes);
    originals.push(original);
    for (const [name, change] of Object.entries(variants)) {
      if (hammingDistance(original, hash(change(image))) <= DHASH_MAX_DISTANCE) found[name]++;
    }
  }
  let near = 0, pairs = 0;
  for (let a = 0; a < originals.length; a++) {
    for (let b = a + 1; b < originals.length; b++, pairs++) {
      if (hammingDistance(originals[a], originals[b]) <= DHASH_MAX_DISTANCE) near++;
    }
  }
  const total = Object.values(found).reduce((sum, n) => sum + n, 0);
  for (const [name, n] of Object.entries(found)) t.diagnostic(`${name}: ${n}/50 flagged`);
  t.diagnostic(`variants flagged: ${total}/200; unrelated pairs flagged: ${near}/${pairs}`);
  assert.ok(total >= 180, 'at least 90% of changed copies');
  assert.ok(near / pairs < 0.02, 'under 2% of unrelated pairs');
});

test('timing for one 12 MP photo on this machine', (t) => {
  const bytes = toJpeg(scene(9, 4032, 3024, 'K7M2QX9RTA'));
  const start = performance.now();
  assert.equal(readPhoto(bytes).tagNonce, 'K7M2QX9RTA');
  t.diagnostic(`desktop Node, not Forge: ${Math.round(performance.now() - start)} ms, peak RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MB including the test image`);
});
