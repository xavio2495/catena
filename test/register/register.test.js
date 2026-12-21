import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRegister, applyRegister } from '../../src/register/register.js';
import { DEMO_REGISTER, DEMO_REV_D, demoRevE } from '../../src/demo/register.js';

const TODAY = '2026-12-21';
const HEADER = 'number,title,revision,status,issued date,url,asset keys';
const GOOD = ['FP-1', 'Plan', 'A', 'issued', '2025-01-01', 'https://example.com/a', 'CV-1'];
const file = (...rows) => [HEADER, ...rows.map((r) => r.join(','))].join('\n');
const withCell = (index, value) => file(GOOD.map((c, i) => (i === index ? value : c)));
const load = (stored, text, today = TODAY) => {
  const parsed = parseRegister(text, today);
  assert.deepEqual(parsed.errors, []);
  return applyRegister(stored, parsed.drawings);
};
const status = (drawings, revision) => drawings.find((d) => d.number === 'FP-201' && d.revision === revision)?.status;

test('demo register loads 12 drawings, two of them on CV-3', () => {
  const { drawings, errors } = parseRegister(DEMO_REGISTER, TODAY);
  assert.deepEqual(errors, []);
  assert.equal(drawings.length, 12);
  assert.deepEqual(drawings.filter((d) => d.assetKeys.includes('CV-3')).map((d) => d.number), ['FP-105', 'FP-201']);
});

test('Rev D supersedes Rev C, then Rev E supersedes Rev D', () => {
  const base = load([], DEMO_REGISTER);
  const d = load(base.drawings, DEMO_REV_D);
  assert.deepEqual(d.superseded, [{ number: 'FP-201', revision: 'C', by: 'D' }]);
  assert.equal(status(base.drawings, 'C'), 'issued');
  const e = load(d.drawings, demoRevE('2026-12-21'));
  assert.deepEqual(['C', 'D', 'E'].map((r) => status(e.drawings, r)), ['superseded', 'superseded', 'issued']);
});

test('loading an old register again does not bring back a superseded revision', () => {
  const current = load(load([], DEMO_REGISTER).drawings, DEMO_REV_D);
  const again = load(current.drawings, DEMO_REGISTER);
  assert.equal(status(again.drawings, 'C'), 'superseded');
  assert.equal(status(again.drawings, 'D'), 'issued');
});

test('two revisions issued on one date are refused and the stored register is kept', () => {
  const stored = parseRegister(file(GOOD), TODAY).drawings;
  const result = applyRegister(stored, parseRegister(withCell(2, 'B'), TODAY).drawings);
  assert.equal(result.errors.length, 1);
  assert.equal(result.drawings, stored);
});

test('quotes, commas, CRLF, BOM and blank lines are read correctly', () => {
  const text = `\ufeff${HEADER}\r\nFP-1,"Plan, ""north""",A,Issued,2025-01-01,https://example.com/a,cv-1; CV-1;CV-2\r\n\r\n`;
  const { drawings, errors } = parseRegister(text, TODAY);
  assert.deepEqual(errors, []);
  assert.equal(drawings[0].title, 'Plan, "north"');
  assert.deepEqual(drawings[0].assetKeys, ['CV-1', 'CV-2']);
});

const refused = {
  'not text': null,
  'empty file': '  ',
  'header only': HEADER,
  'missing column': 'number,title\nFP-1,Plan',
  'repeated column': `${HEADER},url\n${GOOD.join(',')},https://example.com/b`,
  'too few cells': file(['FP-1', 'Plan']),
  'open quote': withCell(1, '"Plan'),
  'misplaced quote': withCell(1, 'Pl"an'),
  'script URL': withCell(5, 'javascript:alert(1)'),
  'http URL': withCell(5, 'http://example.com'),
  'URL with credentials': withCell(5, 'https://user:pass@example.com'),
  'impossible date': withCell(4, '2025-02-30'),
  'local date format': withCell(4, '01/02/2025'),
  'future date': withCell(4, '2026-12-22'),
  'unknown status': withCell(3, 'draft'),
  'markup in number': withCell(0, '<b>1</b>'),
  'no asset': withCell(6, ''),
  'newline in title': withCell(1, '"a\nb"'),
  'same revision twice': file(GOOD, GOOD),
  'oversized file': 'x'.repeat(1_000_001),
  'one bad row among good ones': file(GOOD, ['FP-2', 'Plan', 'A', 'draft', '2025-01-01', 'https://example.com/a', 'CV-1']),
};
for (const [name, text] of Object.entries(refused)) {
  test(`refuses: ${name}`, () => {
    const { drawings, errors } = parseRegister(text, TODAY);
    assert.deepEqual(drawings, []);
    assert.ok(errors.length > 0);
  });
}

test('refuses to run without a valid current date', () => {
  assert.ok(parseRegister(file(GOOD), undefined).errors.length);
});
