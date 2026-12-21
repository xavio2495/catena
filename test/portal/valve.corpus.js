// Similarity hash on drawn photos of valves: changed copies against honest new photos. Run on its own:
//   node test/portal/valve.corpus.js
// Every photo is simulated; none came from a camera.
import { dhash, pixels } from '../../src/portal/image.js';
import { DHASH_MAX_DISTANCE, hammingDistance } from '../../src/rules/proof.js';
import { toJpeg } from './images.js';

const W = 480, H = 360, SITES = 40;

function generator(seed) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

// A valve on a pipe in front of a wall, with some fittings. The site seed fixes everything but the camera,
// the light and the tag. Coordinates run from -1 to 1 across the photo.
function valve(site, { dx = 0, dy = 0, zoom = 1, roll = 0, light = 1, side = 0, tag = 1 } = {}) {
  const random = generator(site);
  const colour = () => [40 + random() * 180, 40 + random() * 180, 40 + random() * 180];
  const wall = colour(), pipe = colour(), wheel = colour(), panel = colour();
  const pipeX = random() * 0.6 - 0.3, wheelY = random() * 0.4 - 0.2, radius = 0.2 + random() * 0.15;
  const things = Array.from({ length: 6 }, () => ({ x: random() * 2.4 - 1.2, y: random() * 2 - 1, w: 0.1 + random() * 0.4, h: 0.1 + random() * 0.4, c: colour() }));
  const mark = generator(tag * 977 + 5);
  const cells = Array.from({ length: 144 }, () => (mark() < 0.5 ? 25 : 230));
  const data = Buffer.alloc(W * H * 4, 255);
  const cos = Math.cos((roll * Math.PI) / 180), sin = Math.sin((roll * Math.PI) / 180);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const a = (px / W) * 2 - 1, b = ((py / H) * 2 - 1) * (H / W);
      const x = (a * cos - b * sin) / zoom + dx, y = (a * sin + b * cos) / zoom + dy;
      let c = wall;
      for (const t of things) if (Math.abs(x - t.x) < t.w / 2 && Math.abs(y - t.y) < t.h / 2) c = t.c;
      if (Math.abs(x - pipeX) < 0.12) c = pipe.map((v) => v * (1 - 4 * Math.abs(x - pipeX)));
      const d = Math.hypot(x - pipeX, y - wheelY);
      if (d < radius && d > radius * 0.75) c = wheel;
      if (Math.abs(x - pipeX) < 0.03 && d < radius) c = wheel;
      if (Math.abs(x - pipeX - 0.5) < 0.12 && Math.abs(y - wheelY + 0.3) < 0.1) c = panel;
      const u = Math.floor(((x - pipeX) / 0.3 + 0.5) * 12), v = Math.floor(((y - wheelY - 0.28) / 0.3 + 0.5) * 12);
      if (tag && u >= 0 && v >= 0 && u < 12 && v < 12) c = Array(3).fill(cells[v * 12 + u]);
      const shade = light * (1 + side * a);
      const i = (py * W + px) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = Math.max(0, Math.min(255, c[k] * shade));
    }
  }
  return { data, width: W, height: H };
}

// Redraws the photo into a new frame; from(x, y) gives the source point, or null for the fill colour.
function redraw(image, width, height, from, fill = 0) {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = from(x, y);
      const inside = p && p[0] >= 0 && p[1] >= 0 && p[0] < image.width && p[1] < image.height;
      const o = inside ? (Math.floor(p[1]) * image.width + Math.floor(p[0])) * 4 : 0;
      for (let k = 0; k < 3; k++) data[(y * width + x) * 4 + k] = inside ? image.data[o + k] : fill;
    }
  }
  return { data, width, height };
}
const crop = (share) => (im) => redraw(im, Math.round(W * (1 - share)), Math.round(H * (1 - share)), (x, y) => [x + (W * share) / 2, y + (H * share) / 2]);
const cropSide = (share) => (im) => redraw(im, Math.round(W * (1 - share)), H, (x, y) => [x, y]);
const resize = (k) => (im) => redraw(im, Math.round(W * k), Math.round(H * k), (x, y) => [x / k, y / k]);
const tone = (f) => (im) => ({ ...im, data: Buffer.from(im.data.map((v, i) => (i % 4 === 3 ? v : Math.max(0, Math.min(255, f(v)))))) });
const same = (im) => im;

const COPIES = {
  'recompressed, quality 80': [same, 80], 'recompressed, quality 30': [same, 30], 'recompressed, quality 10': [same, 10],
  'resized to 50%': [resize(0.5)], 'resized to 25%': [resize(0.25)],
  'cropped 5% all round': [crop(0.05)], 'cropped 10%': [crop(0.1)], 'cropped 20%': [crop(0.2)], 'cropped 10% on one side': [cropSide(0.1)],
  'brighter 15%': [tone((v) => v * 1.15)], 'brighter 40%': [tone((v) => v * 1.4)], 'darker 40%': [tone((v) => v * 0.6)],
  'screenshot, photo fills the screen': [resize(0.8), 90],
  'screenshot with bars above and below': [(im) => redraw(im, W, Math.round(H * 1.3), (x, y) => [x, y - H * 0.15])],
  'photo of a screen, 4 degrees off, 6% border': [(im) => redraw(im, W, H, (x, y) => {
    const a = (x - W / 2) * 1.12, b = (y - H / 2) * 1.12;
    return [a * 0.9976 - b * 0.0698 + W / 2, a * 0.0698 + b * 0.9976 + H / 2];
  }, 20)],
};
// New tag pasted over the old one: the only copy that would also get past the tag check.
const PASTED = 'old photo with a new tag pasted in';
const HONEST = {
  'same spot, new tag, same light': { tag: 2 },
  'moved 3%, new tag': { tag: 2, dx: 0.06, dy: 0.03 },
  'moved 8%, turned 3 degrees, new tag': { tag: 2, dx: 0.16, dy: 0.05, roll: 3 },
  '20% closer, light from one side, new tag': { tag: 2, zoom: 1.25, dx: 0.05, side: 0.3 },
  'moved 20%, turned 6 degrees, darker, new tag': { tag: 2, dx: 0.4, dy: -0.1, roll: -6, light: 0.7 },
};

const LIMITS = [4, 6, 8, 10, 12, 14];
const hash = (image, quality = 92) => dhash(pixels(toJpeg(image, quality)));
const distances = {};
const add = (name, d) => (distances[name] ??= []).push(d);
const originals = [];
for (let site = 1; site <= SITES; site++) {
  const image = valve(site);
  const original = hash(image);
  originals.push(original);
  for (const [name, [change, quality]] of Object.entries(COPIES)) add(name, hammingDistance(original, hash(change(image), quality)));
  add(PASTED, hammingDistance(original, hash(valve(site, { tag: 3 }), 80)));
  for (const [name, camera] of Object.entries(HONEST)) add(name, hammingDistance(original, hash(valve(site, camera))));
}
for (let a = 0; a < SITES; a++) for (let b = a + 1; b < SITES; b++) add('different valves', hammingDistance(originals[a], originals[b]));

console.log(`simulated; ${SITES} valves; share flagged at each limit (current limit ${DHASH_MAX_DISTANCE})`);
console.log(''.padEnd(48), LIMITS.map((l) => String(l).padStart(5)).join(''), ' median');
for (const [name, list] of Object.entries(distances)) {
  const median = list.toSorted((a, b) => a - b)[list.length >> 1];
  console.log(name.padEnd(48), LIMITS.map((l) => `${Math.round((100 * list.filter((d) => d <= l).length) / list.length)}%`.padStart(5)).join(''), String(median).padStart(6));
}
