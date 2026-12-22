// Needs the portal's packages: npm install in static/portal first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { decodeQr, tagNonce } from '../../static/portal/src/decode.js';
import { readPhoto } from '../../src/portal/image.js';
import { NONCE, shareAt, tagPhoto } from './tagPhoto.js';

const QRCode = createRequire(new URL('../../static/portal/package.json', import.meta.url))('qrcode');
const URL_TEXT = 'https://catena.example/tag?tag=K7M2QX9RTA';

// A 4032x3024 (12.2 MP) frame: noisy grey background, tag about 1000 px wide, off centre.
function photo() {
  const width = 4032, height = 3024, data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([90 + ((i * 7919) % 97), 100, 110, 255], i);
  const { modules } = QRCode.create(URL_TEXT, { errorCorrectionLevel: 'H' });
  const scale = 24, quiet = 4, side = (modules.size + quiet * 2) * scale;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const row = Math.floor(y / scale) - quiet, col = Math.floor(x / scale) - quiet;
      const dark = row >= 0 && col >= 0 && row < modules.size && col < modules.size && modules.get(row, col);
      data.set(dark ? [0, 0, 0, 255] : [255, 255, 255, 255], ((y + 900) * width + x + 1800) * 4);
    }
  }
  return { data, width, height };
}

function scaled(src, edge) {
  const k = src.width / edge;
  const width = edge, height = Math.round(src.height / k), data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (Math.floor(y * k) * src.width + Math.floor(x * k)) * 4;
      data.set(src.data.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

test('decodes the nonce from a 12 MP frame', (t) => {
  const src = photo();
  const start = performance.now();
  const hit = decodeQr(src.width, (edge) => (edge === src.width ? src : scaled(src, edge)));
  t.diagnostic(`desktop Node, not a phone: ${Math.round(performance.now() - start)} ms, read at ${hit?.width}x${hit?.height}`);
  assert.equal(tagNonce(hit.text), 'K7M2QX9RTA');
});

test('a photo without a tag is tried up to 2000 px, and a smaller one at its own size last', () => {
  const tried = (longEdge) => {
    const sizes = [];
    assert.equal(decodeQr(longEdge, (edge) => (sizes.push(edge), { data: new Uint8ClampedArray(40 * 40 * 4).fill(255), width: 40, height: 40 })), null);
    return sizes;
  };
  assert.deepEqual(tried(4032), [1000, 1200, 1400, 2000]);
  assert.deepEqual(tried(2000), [1000, 1200, 1400, 2000]);
  assert.deepEqual(tried(1600), [1000, 1200, 1400, 1600]);
  assert.deepEqual(tried(800), [800]);
});

test('only the tag format yields a nonce', () => {
  for (const bad of ['javascript:alert(1)//?tag=K7M2QX9RTA', 'https://x.example/?tag=short', 'K7M2QX9RTA']) {
    assert.equal(tagNonce(bad), null);
  }
});

// Inside the limits measured by tag.corpus.js, so a failure here means the reading got worse.
test('simulated photos: the server still reads a tilted, blurred, dim, shiny or partly covered tag', () => {
  for (const photo of [
    { tilt: 45 }, { roll: 90, quality: 15 }, { blur: 0.25 }, { shake: 1 }, { light: 0.5 }, { glare: 0.1 }, { cover: 0.1 },
    { tilt: 30, blur: 0.2, light: 0.6, glare: 0.05 },
  ]) assert.equal(readPhoto(tagPhoto(1, photo)).tagNonce, NONCE, JSON.stringify(photo));
  // The far corner of what a phone photo has to manage, with a tag one character away from another.
  const far = { width: 4032, height: 3024, share: shareAt(60), tilt: 30, light: 0.5, nonce: 'K7M2QX9RTB' };
  assert.equal(readPhoto(tagPhoto(1, far)).tagNonce, 'K7M2QX9RTB');
  assert.equal(readPhoto(tagPhoto(1, { corner: 0.6 })).tagNonce, null, 'a hidden corner square cannot be read');
});
