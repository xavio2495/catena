// Writes the demo drawing files. Run after changing draw.js: node src/demo/drawings/make.mjs
import { writeFileSync } from 'node:fs';
import { DRAWINGS, toPdf, toSvg } from './draw.js';

for (const d of DRAWINGS) writeFileSync(new URL(`${d.number}-${d.revision}.svg`, import.meta.url), toSvg(d));
const sample = DRAWINGS.find((d) => d.number === 'FP-201' && d.revision === 'D');
writeFileSync(new URL('../../../test/fixtures/FP-201-D.pdf', import.meta.url), toPdf(sample));
