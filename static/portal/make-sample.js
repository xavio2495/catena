// Writes the fixed "reused photo" sample and prints its hashes for src/demo/historicPhoto.js.
// The file is committed: its bytes are what the reuse check matches.
import { writeFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { samplePixels } from './src/sample.js';
import { dhash } from '../../src/portal/image.js';
import { sha256 } from '../../src/portal/checks.js';

const image = samplePixels(12, 960, 720, 'W012SAMP1E');
const bytes = jpeg.encode({ ...image, data: Buffer.from(image.data.buffer) }, 85).data;
writeFileSync(new URL('src/sample-reused.jpg', import.meta.url), bytes);
console.log({ sha256: Buffer.from(sha256(bytes), 'base64').toString('hex'), dhash: dhash(jpeg.decode(bytes)) });
