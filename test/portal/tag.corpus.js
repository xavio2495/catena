// Where the tag decoder stops working, on simulated photos. Run on its own:
//   node test/portal/tag.corpus.js conditions   (or: size, light, both on 12 MP frames)
import { readPhoto } from '../../src/portal/image.js';
import { MODULES, NONCE, tagPhoto } from './tagPhoto.js';

const CONDITIONS = {
  tilt: [45, 55, 65, 70], roll: [45, 90, 180], blur: [0.3, 0.4, 0.5, 0.6, 0.8], shake: [0.5, 1, 1.5, 2, 3],
  light: [0.5, 0.25, 0.1, 0.05], glare: [0.05, 0.1, 0.15, 0.2, 0.3], cover: [0.05, 0.1, 0.15, 0.2, 0.3], corner: [0.15, 0.3, 0.6], quality: [50, 30, 15, 8, 4],
};
const SIZES = { share: [0.15, 0.1, 0.07, 0.05, 0.04, 0.03] };
const LIGHT = { light: [0.5, 0.25, 0.1, 0.05] };
const part = process.argv[2];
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
