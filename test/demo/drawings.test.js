import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DRAWINGS, toPdf, toSvg } from '../../src/demo/drawings/draw.js';
import { DEMO_REGISTER, DEMO_REV_D, demoId, demoRevE } from '../../src/demo/register.js';
import { parseRegister } from '../../src/register/register.js';
import { readTitleBlock } from '../../src/register/titleBlock.js';

const file = (path) => readFileSync(new URL(path, import.meta.url));
const TODAY = '2026-12-22';
const rows = [DEMO_REGISTER, DEMO_REV_D, demoRevE(TODAY)].flatMap((csv) => parseRegister(csv, TODAY).drawings);

test('the drawing files are the ones the code draws, and their title blocks match the register', () => {
  assert.equal(DRAWINGS.length, 4);
  for (const d of DRAWINGS) {
    const svg = toSvg(d);
    assert.equal(file(`../../src/demo/drawings/${d.number}-${d.revision}.svg`).toString(), svg);
    const row = rows.find((r) => demoId(r.url) === `${d.number}-${d.revision}`);
    for (const part of [`TITLE: ${row.title}`, `DRAWING NO: ${row.number}`, `REV: ${row.revision}`, 'Demo drawing, not for use']) assert.ok(svg.includes(part), part);
    assert.ok(svg.includes(d.revision === 'E' ? 'ISSUED: see register' : `ISSUED: ${row.issuedDate}`));
    // Nothing outside the file: the only address is the SVG namespace.
    assert.deepEqual(svg.match(/https?:[^"]+/g), ['http://www.w3.org/2000/svg']);
  }
});

test('the sample PDF reads back as FP-201 Rev D', async () => {
  const bytes = file('../fixtures/FP-201-D.pdf');
  const row = rows.find((r) => r.number === 'FP-201' && r.revision === 'D');
  assert.deepEqual(bytes, toPdf(DRAWINGS.find((d) => d.number === 'FP-201' && d.revision === 'D')));
  const { drawings, errors } = await readTitleBlock(new Uint8Array(bytes), { url: row.url, assetKeys: 'CV-3' }, TODAY);
  assert.deepEqual(errors, []);
  assert.deepEqual(drawings, [row]);
});

test('a real drawing address is never taken for a demo one', () => {
  for (const url of ['https://drawings.acme.test/FP-201-C', 'https://example.com/other', '', null, 'not a url']) assert.equal(demoId(url), null);
});
