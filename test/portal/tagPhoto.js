// Simulated photos of the printed tag: a drawn tag seen by a virtual camera. Not camera photos.
import { createRequire } from 'node:module';
import { scene, toJpeg } from './images.js';

const QRCode = createRequire(new URL('../../static/portal/package.json', import.meta.url))('qrcode');
const FOCAL = 0.755; // of the photo width: a phone's main camera sees about 67 degrees across
export const NONCE = 'K7M2QX9RTA';
// As long as a real portal link, which sets how many modules the code has.
const codeFor = (nonce) => QRCode.create(`https://catena-development.atlassian.net/servicedesk/customer/portal/12/WO-1234?tag=${nonce}`, { errorCorrectionLevel: 'H' }).modules;
export const MODULES = codeFor(NONCE).size;
// The code on an A6 tag is 73 mm wide: 80% of the page, less four quiet modules on each side.
export const shareAt = (cm) => (FOCAL * 105 * 0.8 * MODULES) / (MODULES + 8) / (cm * 10);

const scenes = new Map();
function background(seed, width, height) {
  const key = `${seed}/${width}`;
  if (!scenes.has(key)) {
    scenes.clear(); // one large image is kept at a time
    scenes.set(key, scene(seed, width, height));
  }
  const kept = scenes.get(key);
  return { ...kept, data: Buffer.from(kept.data) };
}

// share: code width / photo width. tilt, roll: degrees. blur: gaussian sigma, and shake: smear length,
// both in modules. light: 1 is normal, lower is darker and noisier. glare, cover: share of the code hidden.
// corner: share of the lower left corner square hidden.
export function tagPhoto(seed, { width = 1600, height = 1200, share = 0.25, tilt = 0, roll = 0, blur = 0, shake = 0,
  light = 1, glare = 0, cover = 0, corner = 0, quality = 85, nonce = NONCE } = {}) {
  const modules = codeFor(nonce);
  let state = (seed * 7919 + 17) >>> 0;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const image = background(seed, width, height);
  const { data } = image;
  const f = FOCAL * width;
  const D = f / (share * width);
  const cx = width * (0.45 + random() * 0.1), cy = height * (0.45 + random() * 0.1);
  const t = (tilt * Math.PI) / 180, r = ((roll + random() * 4 - 2) * Math.PI) / 180;
  const ex = [Math.cos(t) * Math.cos(r), Math.sin(r), -Math.sin(t) * Math.cos(r)];
  const ey = [-Math.cos(t) * Math.sin(r), Math.cos(r), Math.sin(t) * Math.sin(r)];
  const n = [Math.sin(t), 0, Math.cos(t)];
  const edge = (MODULES + 8) / 2 / MODULES; // paper edge, four quiet modules out
  const module = (share * width) / MODULES;
  const reach = Math.ceil(share * width * 1.1 + 4 * module);
  const x0 = Math.max(0, Math.floor(cx - reach)), x1 = Math.min(width, Math.ceil(cx + reach));
  const y0 = Math.max(0, Math.floor(cy - reach)), y1 = Math.min(height, Math.ceil(cy + reach));
  const w = x1 - x0, h = y1 - y0;
  let grey = new Float32Array(w * h);
  const spot = Math.sqrt(glare / Math.PI);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const under = data[((y + y0) * width + x + x0) * 4 + 1];
      let sum = 0;
      for (let s = 0; s < 9; s++) {
        const a = (x + x0 + ((s % 3) + 0.5) / 3 - cx) / f, b = (y + y0 + (Math.floor(s / 3) + 0.5) / 3 - cy) / f;
        const k = (D * n[2]) / (n[0] * a + n[2]);
        const p = [k * a, k * b, k - D];
        const u = p[0] * ex[0] + p[1] * ex[1] + p[2] * ex[2], v = p[0] * ey[0] + p[1] * ey[1] + p[2] * ey[2];
        if (Math.abs(u) > edge || Math.abs(v) > edge) { sum += under; continue; }
        const col = Math.floor((u + 0.5) * MODULES), row = Math.floor((v + 0.5) * MODULES);
        const ink = col >= 0 && row >= 0 && col < MODULES && row < MODULES && modules.get(row, col);
        let value = ink ? 30 : 225;
        if (glare) value += 400 * Math.max(0, Math.min(1, (spot * 1.25 - Math.hypot(u, v)) / (spot * 0.5)));
        if (cover && Math.abs(v) < cover / 2) value = 120; // a strap across the middle
        if (corner && u < corner * 7 / MODULES - 0.5 && v > 0.5 - 7 / MODULES) value = 120; // a thumb on a corner square
        sum += Math.min(255, value);
      }
      grey[y * w + x] = sum / 9;
    }
  }
  const smear = (length, dx, dy) => {
    const half = Math.round((length - 1) / 2);
    if (half < 1) return;
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let i = -half; i <= half; i++) sum += grey[Math.min(h - 1, Math.max(0, y + i * dy)) * w + Math.min(w - 1, Math.max(0, x + i * dx))];
        out[y * w + x] = sum / (2 * half + 1);
      }
    }
    grey = out;
  };
  // Three box blurs come close to a gaussian of the wanted sigma.
  const box = Math.sqrt(4 * (blur * module) ** 2 + 1);
  if (blur) for (let i = 0; i < 3; i++) { smear(box, 1, 0); smear(box, 0, 1); }
  if (shake) smear(shake * module, 1, 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) data.fill(grey[y * w + x], ((y + y0) * width + x + x0) * 4, ((y + y0) * width + x + x0) * 4 + 3);
  }
  // Sensor noise grows as the light falls. It is set per pixel of a 12 MP photo; a smaller frame stands for
  // the same photo scaled down, which averages it out.
  const noise = ((4 + 14 * (1 - light)) * width) / 4032;
  for (let i = 0; i < data.length; i += 4) {
    const off = (random() + random() + random() - 1.5) * 2 * noise;
    for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, data[i + c] * light + off));
  }
  return toJpeg(image, quality);
}
