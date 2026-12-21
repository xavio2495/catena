import { test } from 'node:test';
import assert from 'node:assert/strict';
import { releaseCheck } from '../../src/rules/release.js';
import { NOW, fire, snapshot } from './fixtures.js';
import { cases } from './release.cases.js';

for (const [name, change, verdict, text, now = NOW] of cases) {
  test(`release: ${name}`, () => {
    const s = snapshot();
    change(s);
    const r = releaseCheck(s, fire, now);
    const texts = [...r.blocks, ...r.warnings].map((x) => x.text);
    assert.equal(r.verdict, verdict, texts.join(' | '));
    assert.equal(r.ok, verdict !== 'blocked');
    if (text) assert.ok(texts.some((x) => x.includes(text)), texts.join(' | '));
    assert.deepEqual(releaseCheck(structuredClone(s), fire, now), r);
  });
}

test('release: no snapshot blocks', () => {
  assert.equal(releaseCheck(null, fire, NOW).verdict, 'blocked');
  assert.equal(releaseCheck(snapshot(), fire, undefined).verdict, 'blocked');
});

test('release: every source reports its state', () => {
  assert.deepEqual(releaseCheck(snapshot(), fire, NOW).sources.map((s) => s.state), ['found', 'found', 'found', 'none']);
});

test('times inside a text are shown on the site clock with the zone named', async () => {
  const { siteTimes } = await import('../../src/rules/time.js');
  assert.equal(siteTimes('Taken 2026-12-21T20:28:52.134Z, loaded 2026-12-21.', 'Asia/Kolkata'),
    'Taken 2026-12-22 01:58 (Asia/Kolkata), loaded 2026-12-21.');
  assert.equal(siteTimes('2026-07-01T12:00:00Z', 'Europe/London'), '2026-07-01 13:00 (Europe/London)');
  assert.equal(siteTimes('2026-12-21T20:28:00Z', undefined), '2026-12-21 20:28 (UTC)');
});
