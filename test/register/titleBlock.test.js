import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PDF_BYTES, readTitleBlock } from '../../src/register/titleBlock.js';
import { pdf } from './pdf.js';

const meta = { url: 'https://example.com/d/FP-201-E', assetKeys: 'CV-3' };
const block = [
  [300, 100, 'DRAWING NO:'], [400, 100, 'FP-201'],
  [300, 80, 'TITLE: Level 2 sprinkler plan, "zone 3"'],
  [300, 60, 'REV'], [300, 46, 'E'],
  [420, 60, 'ISSUED:'], [480, 60, '4 Mar 2026'],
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

// The layout CAD systems plot: small labels, larger values under them and to the right, and a revision table on top.
const cad = (turned) => [
  [300, 400, 'REV.', 6], [330, 400, 'DATE', 6], [400, 400, 'DCN #', 6],
  [300, 386, 'A', 8], [330, 386, '02 FEB 2026', 8], [400, 386, 'E-1', 8],
  [300, 372, 'B', 8], [330, 372, '05 MAR 2026', 8], [400, 372, 'E-2', 8],
  [290, 90, 'PART NAME', 6], [330, 76, 'RISER BRACKET', 12],
  [280, 60, 'SIZE', 6], [280, 47, 'D', 10], [296, 60, 'DWG. NO.', 6], [330, 46, 'FP-310', 14], [420, 60, 'REV.', 6], [420, 47, 'B', 12],
  [296, 30, 'SCALE: 1:2', 6], [420, 30, 'SHEET 1 OF 2', 6],
].map((line) => [...line, turned]);

test('reads a plotted CAD title block, upright or sideways, and takes the date from the revision table', async () => {
  for (const turned of [false, true]) {
    const { drawings: [d], errors } = await read(pdf([cad(turned), cad(turned)]));
    assert.deepEqual(errors, []);
    assert.deepEqual([d.number, d.title, d.revision, d.issuedDate], ['FP-310', 'RISER BRACKET', 'B', '2026-03-05']);
  }
});

test('a date that may not be the issue date is left for a person', async () => {
  const drawn = [[200, 90, 'DATE', 6], [200, 80, '03 JAN 2020', 6]];
  const row = (from, to) => cad(false).map((l) => (l[1] === 372 && l[2] === from ? [l[0], l[1], to, l[3]] : l));
  const layouts = {
    'no row for this revision': cad(false).filter((l) => l[1] !== 372),
    'a short date in its row': row('05 MAR 2026', '05/03/26'),
    'the row is written REV B': row('B', 'REV B'),
    'two dates in its row': [...cad(false), [470, 372, '6 MAR 2026', 8]],
    'no table, beside who drew it': [...cad(false).filter((l) => l[1] < 300), [150, 90, 'DRAWN: JS', 6]],
    'no table, and nothing beside it': cad(false).filter((l) => l[1] < 300),
  };
  for (const [name, lines] of Object.entries(layouts)) {
    const { found, csv } = await read(pdf([[...lines, ...drawn]]));
    assert.deepEqual([csv, found.revision, found.date], [null, 'B', undefined], name);
  }
});

test('a revision is not taken from a widely spaced table, a neighbouring label or one of two sheets', async () => {
  const wide = [[300, 400, 'REV', 6], [300, 386, 'A', 8], [300, 356, 'B', 8], ...cad(false).filter((l) => l[1] < 300 && l[0] !== 420)];
  const empty = [...cad(false).filter((l) => l[1] < 300 && l[2] !== 'B'), [450, 60, 'SHT', 6]];
  const other = cad(false).map((l) => (l[0] === 420 && l[1] === 47 ? [420, 47, 'C', 12] : l));
  for (const pages of [[wide], [empty], [cad(false), other]]) {
    const { found, csv } = await read(pdf(pages));
    assert.deepEqual([csv, found.number, found.revision], [null, 'FP-310', undefined]);
  }
});

test('a grid letter on the row of another date is not the revision', async () => {
  const lines = [...cad(false).filter((l) => l[1] !== 372), [5, 500, 'B', 10], [100, 500, '1 JAN 2020', 10]];
  const { found, csv } = await read(pdf([lines]));
  assert.equal(csv, null);
  assert.notEqual(found.date, '2020-01-01');
  assert.notEqual(found.date, '2026-02-02');
});

test('a revision missing from the revision table gives no date, and keeps what was read', async () => {
  const next = cad(false).map((l) => (l[0] === 420 && l[1] === 47 ? [420, 47, 'C', 12] : l));
  const { drawings, found, csv } = await read(pdf([next]));
  assert.deepEqual([drawings, csv], [[], null]);
  assert.deepEqual(found, { number: 'FP-310', title: 'RISER BRACKET', revision: 'C' });
});

const without = (label) => block.filter((l) => !l[2].startsWith(label));
const refusals = [
  ['no text layer', pdf([[]]), /no text layer/],
  ['two drawings in one file', pdf([block, block.map(([x, y, s]) => [x, y, s.replace('FP-201', 'FP-202')])]), /2 pages.*same drawing number/],
  ['a second page without a number', pdf([block, [[50, 50, 'Notes']]]), /same drawing number/],
  ['too many pages', pdf(Array(31).fill(block)), /31 pages/],
  ['not a PDF', Buffer.from('<html>'), /not a PDF/],
  ['damaged', Buffer.from('%PDF-1.4\ngarbage'), /could not be read/],
  ['too large', Buffer.alloc(MAX_PDF_BYTES + 1), /too large/],
  ['missing number', pdf([without('DRAWING')]), /more than one|No drawing number/],
  ['two revisions', pdf([[...block, [50, 700, 'REVISION: D']]]), /more than one revision/],
  ['revision history table', pdf([[...without('REV').filter((l) => l[2] !== 'E'), [50, 300, 'REV'], [50, 286, 'A'], [50, 272, 'B']]]), /more than one revision/],
  ['ambiguous date', pdf([[...without('ISSUED').filter((l) => l[2] !== '4 Mar 2026'), [420, 60, 'ISSUED: 03/04/2026']]]), /issue date must be/],
  ['future date', pdf([[...without('ISSUED').filter((l) => l[2] !== '4 Mar 2026'), [420, 60, 'ISSUED: 2027-01-01']]]), /in the future/],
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
