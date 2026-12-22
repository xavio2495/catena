// Where the tag decoder stops working, on simulated photos. Run on its own:
//   node test/portal/tag.corpus.js conditions   (or: size, light, both on 12 MP frames)
//   node test/portal/tag.corpus.js printed      (or: printed 1, for the first of the five tags only)
import { readPhoto } from '../../src/portal/image.js';
import { MODULES, NONCE, shareAt, tagPhoto } from './tagPhoto.js';

const CONDITIONS = {
  tilt: [45, 55, 65, 70], roll: [45, 90, 180], blur: [0.3, 0.4, 0.5, 0.6, 0.8], shake: [0.5, 1, 1.5, 2, 3],
  light: [0.5, 0.25, 0.1, 0.05], glare: [0.05, 0.1, 0.15, 0.2, 0.3], cover: [0.05, 0.1, 0.15, 0.2, 0.3], corner: [0.15, 0.3, 0.6], quality: [50, 30, 15, 8, 4],
};
const SIZES = { share: [0.15, 0.1, 0.07, 0.05, 0.04, 0.03] };
const LIGHT = { light: [0.5, 0.25, 0.1, 0.05] };
const part = process.argv[2];
if (part === 'printed') {
  printed(process.argv.slice(3).map(Number));
} else {
  const big = part === 'size' || part === 'light';
  const seeds = big ? [1, 2, 3] : [1, 2, 3, 4];
  const frame = big ? { width: 4032, height: 3024 } : {};
  const score = {};
  let wrong = 0;
  const start = performance.now();
  // Seeds are the outer loop so each background is drawn once.
  for (const seed of seeds) {
    for (const [name, levels] of Object.entries({ size: SIZES, light: LIGHT }[part] ?? CONDITIONS)) {
      for (const level of levels) {
        const { tagNonce } = readPhoto(tagPhoto(seed, { ...frame, [name]: level }));
        if (tagNonce && tagNonce !== NONCE) wrong++;
        const row = (score[name] ??= {});
        row[level] = (row[level] ?? 0) + (tagNonce === NONCE ? 1 : 0);
      }
    }
  }
  console.log(`simulated; code of ${MODULES} modules; read out of ${seeds.length}; ${Math.round((performance.now() - start) / 1000)} s`);
  for (const [name, row] of Object.entries(score)) console.log(name.padEnd(8), Object.entries(row).sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}: ${n}`).join('   '));
  console.log(`wrong tags read: ${wrong}`);
  process.exitCode = wrong ? 1 : 0;
}

// Five A6 tags, 20 photos each on 12 MP frames: three distances, three angles, two lights, and two partly covered.
function printed(tags) {
  const photos = [30, 60, 100].flatMap((cm) => [0, 30, 60].flatMap((tilt) => [1, 0.5].map((light) => ({ cm, tilt, light }))));
  photos.push({ cm: 30, tilt: 0, light: 1, cover: 0.1 }, { cm: 60, tilt: 0, light: 1, cover: 0.1 });
  const nonces = ['K7M2QX9RTA', '0000000000', 'ZZZZZZZZZZ', 'K7M2QX9RTB', '3F8WJ5N1CE'];
  let near = 0, nearRead = 0, all = 0, wrong = 0;
  const missed = [];
  for (const tag of tags.length ? tags : [1, 2, 3, 4, 5]) {
    for (const { cm, ...photo } of photos) {
      const nonce = nonces[tag - 1];
      const { tagNonce } = readPhoto(tagPhoto(tag, { width: 4032, height: 3024, share: shareAt(cm), nonce, ...photo }));
      const read = tagNonce === nonce;
      if (tagNonce && !read) wrong++;
      if (read) all++;
      else missed.push(JSON.stringify({ tag, cm, ...photo }));
      if (cm <= 60 && photo.tilt <= 30) { near++; nearRead += read ? 1 : 0; }
    }
  }
  console.log(`simulated; up to 60 cm and 30 degrees: ${nearRead}/${near} read; all: ${all}; wrong tags read: ${wrong}`);
  if (missed.length) console.log(`missed: ${missed.join(' ')}`);
  process.exitCode = wrong || nearRead < near * 0.95 ? 1 : 0;
}
