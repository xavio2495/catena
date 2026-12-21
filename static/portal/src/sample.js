import QRCode from 'qrcode';

// A generated stand-in for a site photo: a gradient with blocks placed by the seed, and optionally
// a tag. The browser uses it for the demo samples and the tests use the same pixels.
export function samplePixels(seed, width = 640, height = 480, nonce = null) {
  let state = seed * 2654435761 >>> 0 || 1;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const rect = (x0, y0, w, h, rgb) => {
    for (let y = y0; y < Math.min(height, y0 + h); y++) {
      for (let x = x0; x < Math.min(width, x0 + w); x++) data.set(rgb, (y * width + x) * 4);
    }
  };
  const tilt = random() * 2 - 1;
  for (let y = 0; y < height; y++) rect(0, y, width, 1, [0, 1, 2].map(() => 128 + tilt * 100 * (y / height - 0.5)));
  for (let i = 0; i < 14; i++) {
    rect(Math.floor(random() * width), Math.floor(random() * height), Math.floor((0.1 + random() * 0.4) * width),
      Math.floor((0.1 + random() * 0.4) * height), [random() * 255, random() * 255, random() * 255]);
  }
  if (nonce) {
    const { modules } = QRCode.create(`https://x.atlassian.net/servicedesk/customer/portal/1/ABC-1?tag=${nonce}`, { errorCorrectionLevel: 'H' });
    const cell = Math.floor((height * 0.45) / (modules.size + 8));
    const left = Math.floor(width * 0.5), top = Math.floor(height * 0.4);
    rect(left, top, (modules.size + 8) * cell, (modules.size + 8) * cell, [255, 255, 255]);
    for (let y = 0; y < modules.size; y++) {
      for (let x = 0; x < modules.size; x++) {
        if (modules.get(y, x)) rect(left + (x + 4) * cell, top + (y + 4) * cell, cell, cell, [0, 0, 0]);
      }
    }
  }
  return { data, width, height };
}
