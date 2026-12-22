import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { MAX_PIXELS, dhash, dimensions, exif, pixels, readPhoto } from '../../src/portal/image.js';
import { hammingDistance } from '../../src/rules/proof.js';
import { scene, toJpeg } from './images.js';

test('reads the tag and a 64-bit hash from a stored JPEG and PNG', () => {
  const image = scene(1, 1600, 1200, 'K7M2QX9RTA');
  const png = new PNG({ width: 1600, height: 1200 });
  png.data = image.data;
  for (const bytes of [toJpeg(image), PNG.sync.write(png)]) {
    const read = readPhoto(bytes);
    assert.equal(read.tagNonce, 'K7M2QX9RTA');
    assert.match(read.dhash, /^[0-9a-f]{16}$/);
    assert.equal(read.exifTime, null);
  }
});

test('a small file that claims huge dimensions is refused before decoding', () => {
  const bomb = Buffer.from(toJpeg(scene(1, 64, 64)));
  const sof = bomb.indexOf(Buffer.from([0xff, 0xc0]));
  bomb.writeUInt16BE(60000, sof + 5);
  bomb.writeUInt16BE(60000, sof + 7);
  assert.ok(dimensions(bomb).width * dimensions(bomb).height > MAX_PIXELS);
  assert.throws(() => pixels(bomb), /too many pixels/);
  const interlaced = PNG.sync.write(new PNG({ width: 8, height: 8 }));
  interlaced[28] = 1;
  for (const bad of [interlaced, Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('<svg/>')]) assert.throws(() => pixels(bad), /unreadable/);
});

test('orientation and camera time are read from EXIF, and a turned copy hashes the same', () => {
  // A minimal big-endian EXIF block: orientation 6 and DateTimeOriginal.
  const tiff = Buffer.alloc(76);
  tiff.write('MM\0*', 0, 'latin1');
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(2, 8);
  tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(6, 18);
  tiff.writeUInt16BE(0x8769, 22); tiff.writeUInt16BE(4, 24); tiff.writeUInt32BE(1, 26); tiff.writeUInt32BE(38, 30);
  tiff.writeUInt16BE(1, 38);
  tiff.writeUInt16BE(0x9003, 40); tiff.writeUInt16BE(2, 42); tiff.writeUInt32BE(20, 44); tiff.writeUInt32BE(56, 48);
  tiff.write('2026:12:22 11:00:00\0', 56, 'latin1');
  const head = Buffer.from([0xff, 0xe1, 0, tiff.length + 8, ...Buffer.from('Exif\0\0', 'latin1')]);
  const jpg = toJpeg(scene(2));
  const bytes = Buffer.concat([jpg.subarray(0, 2), head, tiff, jpg.subarray(2)]);
  assert.deepEqual(exif(bytes), { orientation: 6, time: '2026:12:22 11:00:00' });
  assert.deepEqual(exif(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 9, 0x45])), { orientation: 1, time: null });

  // The same block with OffsetTimeOriginal, which phones add.
  const timed = (offset) => {
    const more = Buffer.alloc(95);
    tiff.copy(more, 0, 0, 38);
    more.writeUInt16BE(2, 38);
    tiff.copy(more, 40, 40, 52);
    more.writeUInt32BE(68, 48);
    more.writeUInt16BE(0x9011, 52); more.writeUInt16BE(2, 54); more.writeUInt32BE(7, 56); more.writeUInt32BE(88, 60);
    tiff.copy(more, 68, 56, 76);
    more.write(offset, 88, 'latin1');
    const header = Buffer.from([0xff, 0xe1, 0, more.length + 8, ...Buffer.from('Exif\0\0', 'latin1')]);
    return exif(Buffer.concat([jpg.subarray(0, 2), header, more, jpg.subarray(2)])).time;
  };
  assert.equal(timed('+05:30\0'), '2026-12-22T11:00:00+05:30');
  assert.equal(timed('   :  \0'), '2026:12:22 11:00:00', 'an empty offset is ignored');

  // The stored pixels turned a quarter counter-clockwise need orientation 6 to stand upright again.
  const upright = scene(3, 320, 240);
  const stored = { width: 240, height: 320, data: Buffer.alloc(upright.data.length) };
  for (let y = 0; y < 240; y++) {
    for (let x = 0; x < 320; x++) upright.data.copy(stored.data, ((319 - x) * 240 + y) * 4, (y * 320 + x) * 4, (y * 320 + x) * 4 + 4);
  }
  assert.ok(hammingDistance(dhash(stored, 6), dhash(upright)) <= 4);
  assert.ok(hammingDistance(dhash(stored), dhash(upright)) > 6, 'without the turn it would not match');
});

// The size check reads one header, so a PNG must not be able to hand the decoder a second one.
test('a second PNG header is refused before decoding', async () => {
  const { crc32, deflateSync } = await import('node:zlib');
  const { dimensions, pixels } = await import('../../src/portal/image.js');
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
    return out;
  };
  const header = (side) => {
    const data = Buffer.alloc(13);
    data.writeUInt32BE(side, 0);
    data.writeUInt32BE(side, 4);
    data.set([8, 6], 8);
    return chunk('IHDR', data);
  };
  // Deliberately tiny: it shows which header the decoder obeys without using any memory.
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), header(1), header(2),
    chunk('IDAT', deflateSync(Buffer.alloc(2 * 9))), chunk('IEND', Buffer.alloc(0)),
  ]);
  assert.equal(dimensions(png), null);
  assert.throws(() => pixels(png), /unreadable/);
});

test('every EXIF orientation hashes like the upright photo', () => {
  const W = 72, H = 64;
  const upright = scene(3, W, H);
  // Where the upright pixel (x, y) is stored, for each orientation.
  const stored = {
    1: (x, y) => [x, y], 2: (x, y) => [W - 1 - x, y], 3: (x, y) => [W - 1 - x, H - 1 - y], 4: (x, y) => [x, H - 1 - y],
    5: (x, y) => [y, x], 6: (x, y) => [y, W - 1 - x], 7: (x, y) => [H - 1 - y, W - 1 - x], 8: (x, y) => [H - 1 - y, x],
  };
  for (const [orientation, place] of Object.entries(stored)) {
    const [width, height] = orientation >= 5 ? [H, W] : [W, H];
    const data = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const [i, j] = place(x, y);
        upright.data.copy(data, (j * width + i) * 4, (y * W + x) * 4, (y * W + x) * 4 + 4);
      }
    }
    assert.equal(dhash({ data, width, height }, Number(orientation)), dhash(upright), `orientation ${orientation}`);
  }
});
