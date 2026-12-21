import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PDF_BYTES, readTitleBlock } from '../../src/register/titleBlock.js';

// A small PDF with text placed where a test wants it.
function pdf(pages, extra = '') {
  const streams = pages.map((lines) => lines.map(([x, y, s]) => `BT /F1 10 Tf ${x} ${y} Td (${s}) Tj ET`).join('\n'));
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${extra}>>`,
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...streams.flatMap((s, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${s.length} >>\nstream\n${s}\nendstream`,
    ]),
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

const meta = { url: 'https://example.com/d/FP-201-E', assetKeys: 'CV-3' };
const block = [
  [300, 100, 'DRAWING NO:'], [400, 100, 'FP-201'],
  [300, 80, 'TITLE: Level 2 sprinkler plan, "zone 3"'],
  [300, 60, 'REV'], [300, 46, 'E'],
  [420, 60, 'DATE:'], [460, 60, '4 Mar 2026'],
];
const read = (bytes, options) => readTitleBlock(bytes, meta, '2026-12-22', options);

test('reads a title block with values beside, after and below the labels', async () => {
  const { drawings, errors, csv } = await read(pdf([block]));
  assert.deepEqual(errors, []);
  assert.deepEqual(drawings[0], {
    number: 'FP-201', title: 'Level 2 sprinkler plan, "zone 3"', revision: 'E', status: 'issued',
    issuedDate: '2026-03-04', url: meta.url, assetKeys: ['CV-3'],
  });
  assert.ok(csv);
});

const without = (label) => block.filter((l) => !l[2].startsWith(label));
const refusals = [
  ['no text layer', pdf([[]]), /no text layer/],
  ['two pages', pdf([block, block]), /2 pages/],
  ['not a PDF', Buffer.from('<html>'), /not a PDF/],
  ['damaged', Buffer.from('%PDF-1.4\ngarbage'), /could not be read/],
  ['too large', Buffer.alloc(MAX_PDF_BYTES + 1), /too large/],
  ['missing number', pdf([without('DRAWING')]), /more than one|No drawing number/],
  ['two revisions', pdf([[...block, [50, 700, 'REVISION: D']]]), /more than one revision/],
  ['revision history table', pdf([[...without('REV').filter((l) => l[2] !== 'E'), [50, 300, 'REV'], [50, 286, 'A'], [50, 272, 'B']]]), /more than one revision/],
  ['ambiguous date', pdf([[...without('DATE').filter((l) => l[2] !== '4 Mar 2026'), [420, 60, 'DATE: 03/04/2026']]]), /issue date must be/],
  ['future date', pdf([[...without('DATE').filter((l) => l[2] !== '4 Mar 2026'), [420, 60, 'DATE: 2027-01-01']]]), /in the future/],
];
for (const [name, bytes, message] of refusals) {
  test(`refuses a PDF: ${name}`, async () => {
    const out = await read(bytes);
    assert.match(out.errors.join(' '), message);
    assert.deepEqual(out.drawings, []);
    assert.equal(out.csv, null);
  });
}

test('the register checks apply to the URL and assets typed beside the file', async () => {
  const out = await readTitleBlock(pdf([block]), { url: 'javascript:alert(1)', assetKeys: '' }, '2026-12-22');
  assert.match(out.errors.join(' '), /https/);
  assert.match(out.errors.join(' '), /asset keys/);
});

test('a script in the document is not run, and nothing is fetched', async () => {
  const original = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (...args) => { fetched.push(args); throw new Error('no network'); };
  globalThis.catenaPdfRan = false;
  try {
    const out = await read(pdf([block], '/OpenAction << /S /JavaScript /JS (globalThis.catenaPdfRan = true) >> '));
    assert.deepEqual(out.errors, []);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(globalThis.catenaPdfRan, false);
  assert.deepEqual(fetched, []);
});

test('reading is given up after the time limit', async () => {
  assert.match((await read(pdf([block]), { timeLimit: 0 })).errors[0], /too long/);
});
