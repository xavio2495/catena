// What the panel decides about a photo before sending it. No browser calls, so it runs under node --test.

// The type comes from the leading bytes, never from a file name or a claimed MIME type.
export function imageType(bytes) {
  const starts = (sig) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  return null;
}

const KEEP_PIXELS = 16_000_000; // the server refuses more than 17 MP
const SCALED_PIXELS = 12_000_000; // also below the 16.7 MP canvas limit on iPhones
const KEEP_BYTES = 14 * 1024 * 1024; // the server refuses more than 15 MB

// The size to redraw the photo at, and whether the original file can be sent as it is.
export function planPhoto({ head, bytes, width, height }) {
  const scale = width * height > KEEP_PIXELS ? Math.sqrt(SCALED_PIXELS / (width * height)) : 1;
  return {
    width: Math.floor(width * scale),
    height: Math.floor(height * scale),
    keep: scale === 1 && bytes <= KEEP_BYTES && imageType(head) !== null,
  };
}
