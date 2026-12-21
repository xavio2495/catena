// Needs the portal's packages: npm install in static/portal first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { decodeQr, tagNonce } from '../../static/portal/src/decode.js';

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

test('only the tag format yields a nonce', () => {
  for (const bad of ['javascript:alert(1)//?tag=K7M2QX9RTA', 'https://x.example/?tag=short', 'K7M2QX9RTA']) {
    assert.equal(tagNonce(bad), null);
  }
});
