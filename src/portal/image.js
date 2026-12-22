// Server-side reading of a photo: tag, similarity hash and camera time, all from the stored bytes.
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { imageType } from './checks.js';
import { decodeQr, tagNonce } from '../../static/portal/src/decode.js';

// Decoding and reading a 12 MP JPEG peaks near 650 MB, and a function has at most 1024 MB.
// Bigger photos are refused before any memory is spent; the panel scales them down first.
export const MAX_PIXELS = 17_000_000;

// The decoder obeys the last header it meets, so a PNG may only have the one that was checked.
function oneHeader(bytes) {
  for (let i = 8; i + 8 <= bytes.length; i += 12 + bytes.readUInt32BE(i)) {
    const type = bytes.toString('latin1', i + 4, i + 8);
    if (type === 'IHDR' && i !== 8) return false;
    if (type === 'IEND') break;
  }
  return true;
}

// Width and height from the header alone, so a tiny file cannot expand to fill memory.
export function dimensions(bytes) {
  const type = imageType(bytes);
  if (type === 'image/png') {
    if (bytes.length < 33 || bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
    // Interlaced PNGs are inflated without a size bound by the decoder, and no camera writes them.
    if (bytes[28] !== 0 || !oneHeader(bytes)) return null;
    return { type, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (type !== 'image/jpeg') return null;
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { type, width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
    }
    i += 2 + bytes.readUInt16BE(i + 2);
  }
  return null;
}

// Orientation and DateTimeOriginal from a JPEG's EXIF block. Anything unreadable is left out.
export function exif(bytes) {
  const out = { orientation: 1, time: null };
  try {
    let i = 2;
    while (bytes[i] === 0xff && !(bytes[i + 1] === 0xe1 && bytes.toString('latin1', i + 4, i + 8) === 'Exif')) {
      if (bytes[i + 1] === 0xda) return out;
      i += 2 + bytes.readUInt16BE(i + 2);
    }
    if (bytes[i] !== 0xff) return out;
    const tiff = bytes.subarray(i + 10, i + 2 + bytes.readUInt16BE(i + 2));
    const le = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
    const entry = (ifd, tag) => {
      for (let n = 0; n < u16(ifd); n++) if (u16(ifd + 2 + n * 12) === tag) return ifd + 2 + n * 12;
      return null;
    };
    const ifd0 = u32(4);
    const turn = entry(ifd0, 0x0112);
    if (turn !== null && u16(turn + 8) >= 1 && u16(turn + 8) <= 8) out.orientation = u16(turn + 8);
    const sub = entry(ifd0, 0x8769);
    const taken = sub === null ? null : entry(u32(sub + 8), 0x9003);
    if (taken !== null) {
      const at = u32(taken + 8);
      out.time = tiff.toString('latin1', at, at + 19);
      // Phones write their own UTC offset next to the time, and it can differ from the site's.
      const zone = entry(u32(sub + 8), 0x9011);
      const offset = zone === null ? '' : tiff.toString('latin1', u32(zone + 8), u32(zone + 8) + 6);
      if (/^\d{4}(:\d\d){2} \d\d(:\d\d){2}$/.test(out.time) && /^[+-]\d\d:\d\d$/.test(offset)) {
        out.time = `${out.time.slice(0, 10).replaceAll(':', '-')}T${out.time.slice(11)}${offset}`;
      }
    }
  } catch { /* truncated or malformed EXIF */ }
  return out;
}

export function pixels(bytes) {
  const size = dimensions(bytes);
  if (!size || !size.width || !size.height) throw new Error('unreadable image');
  if (size.width * size.height > MAX_PIXELS) throw new Error('image has too many pixels');
  if (size.type === 'image/png') return PNG.sync.read(bytes);
  return jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 800 });
}

// Average colour of each cell of a w x h grid: a box filter, used for both scaling and hashing.
function shrink({ data, width, height }, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0, g = 0, b = 0;
      for (let j = y0; j < y1; j++) {
        for (let k = (j * width + x0) * 4, end = (j * width + x1) * 4; k < end; k += 4) {
          r += data[k]; g += data[k + 1]; b += data[k + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      out.set([r / n, g / n, b / n, 255], (y * w + x) * 4);
    }
  }
  return { data: out, width: w, height: h };
}

// 64-bit difference hash. The EXIF orientation is applied, so a copy with the turn baked in still matches.
export function dhash(image, orientation = 1) {
  const sideways = orientation >= 5;
  const w = sideways ? 8 : 9, h = sideways ? 9 : 8;
  const small = shrink(image, w, h).data;
  const grey = (x, y) => {
    const u = [2, 3, 6, 7].includes(orientation) ? 8 - x : x;
    const v = [3, 4, 7, 8].includes(orientation) ? 7 - y : y;
    const i = (sideways ? u * w + v : v * w + u) * 4;
    return 299 * small[i] + 587 * small[i + 1] + 114 * small[i + 2];
  };
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (grey(x, y) > grey(x + 1, y) ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}

export function readPhoto(bytes) {
  const image = pixels(bytes);
  const meta = exif(bytes);
  const longEdge = Math.max(image.width, image.height);
  const hit = decodeQr(longEdge, (edge) => (edge === longEdge
    ? { data: new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.length), width: image.width, height: image.height }
    : shrink(image, Math.round((image.width * edge) / longEdge), Math.round((image.height * edge) / longEdge))));
  return { dhash: dhash(image, meta.orientation), tagNonce: hit ? tagNonce(hit.text) : null, exifTime: meta.time };
}
