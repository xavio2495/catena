// Pure trust-boundary checks for the portal panel. No Forge imports, so they run under node --test.
import { createHash } from 'node:crypto';

export const MAX_BYTES = 15 * 1024 * 1024; // a 12 MP phone JPEG is well under this
const REQUEST_KEY = /^[A-Z][A-Z0-9_]{1,30}-\d{1,9}$/;

export const isRequestKey = (key) => typeof key === 'string' && REQUEST_KEY.test(key);

// The type comes from the leading bytes, never from a file name or a claimed MIME type.
export function imageType(bytes) {
  const starts = (sig) => bytes.length >= sig.length && sig.every((b, i) => bytes[i] === b);
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  return null;
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('base64');

// Returns the one upload the browser may ask for, or throws.
export function uploadRequest(payload) {
  const list = payload?.allObjectMetadata;
  if (!Array.isArray(list) || list.length !== 1) throw new Error('send exactly one file');
  const { length, checksum, checksumType } = list[0] ?? {};
  if (!Number.isInteger(length) || length <= 0 || length > MAX_BYTES) throw new Error('file is empty or too large');
  if (checksumType !== 'SHA256' || !/^[A-Za-z0-9+/]{43}=$/.test(checksum ?? '')) throw new Error('bad checksum');
  return { length, checksum, checksumType };
}

const isPdf = (b) => b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-';

// What each recipe item kind may upload, judged by the leading bytes.
export const FILE_KINDS = {
  'photo-with-tag': (b) => imageType(b),
  certificate: (b) => (isPdf(b) ? 'application/pdf' : null),
  'marked-up-drawing': (b) => (isPdf(b) ? 'application/pdf' : imageType(b)),
};
