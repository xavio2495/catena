import jsQR from 'jsqr';

// The tag holds a portal URL with a 10-character nonce. Anything else is reported, never followed.
const TAG = /^https:\/\/[^/\s]+\/\S*[?&]tag=([0-9A-HJKMNP-TV-Z]{10})$/;
export const tagNonce = (text) => TAG.exec(text)?.[1] ?? null;

// Long-edge sizes to try, smallest first. jsQR time grows with the pixel count, and a tag that
// fills a fair part of the frame reads at 1000 px. In poor light only 1200 or 1400 may read: smaller is too
// coarse for a tilted tag, larger keeps the noise. Nothing above 2000 is tried: without a tag
// in the photo that can take 15 s or more. A smaller photo ends at its own size.
export const EDGES = [1000, 1200, 1400, 2000];

// pixels(edge) returns { data, width, height } for the photo scaled to that long edge.
export function decodeQr(longEdge, pixels) {
  for (const edge of EDGES) {
    const img = pixels(Math.min(edge, longEdge));
    const found = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
    if (found) return { text: found.data, width: img.width, height: img.height };
    if (edge >= longEdge) break;
  }
  return null;
}
