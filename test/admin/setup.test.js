import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alongside, createSetupState } from '../../src/admin/setupState.js';
import { currentStep, finished, merged, visible } from '../../src/admin/steps.js';

console.error = () => {};

test('the release check running once is stored once', async () => {
  const data = new Map();
  let writes = 0;
  let day = 1;
  const kvs = { get: async (k) => data.get(k), set: async (k, v) => { writes += 1; data.set(k, v); } };
  const state = createSetupState({ kvs, now: () => new Date(Date.UTC(2027, 0, day++)) });
  assert.equal((await state.read()).ruleRanAt, null);
  await state.ruleRan();
  await state.ruleRan();
  assert.deepEqual([writes, (await state.read()).ruleRanAt], [1, '2027-01-01T00:00:00.000Z']);
});

test('the note never changes, fails or holds up the release check', async () => {
  const check = async () => ({ result: false });
  assert.deepEqual(await alongside(check, async () => { throw new Error('storage down'); }), { result: false });
  assert.deepEqual(await alongside(check, () => { throw new Error('at once'); }), { result: false });
  const started = Date.now();
  assert.deepEqual(await alongside(check, () => new Promise(() => {}), 20), { result: false });
  assert.ok(Date.now() - started < 400);
  let noted = false;
  await alongside(check, async () => { noted = true; });
  assert.equal(noted, true);
});

test('the first unfinished step is the current one; marked and skipped count as finished', () => {
  const steps = { drawings: 'done', graph: 'skipped', procedure: 'todo', rule: 'marked', order: 'todo' };
  assert.deepEqual([currentStep(steps), finished(steps)], ['procedure', 3]);
  assert.equal(currentStep({ ...steps, procedure: 'done', order: 'done' }), null);
  assert.equal(currentStep({ drawings: 'done' }), 'graph', 'a step nothing is known about is not finished');
});

test('an overview without the procedure keeps what was known about it', () => {
  const old = { people: 1, procedure: { state: 'found' }, steps: { drawings: 'todo', procedure: 'done' } };
  const next = merged(old, { people: 2, steps: { drawings: 'done' } });
  assert.deepEqual(next, { people: 2, procedure: { state: 'found' }, steps: { drawings: 'done', procedure: 'done' } });
});

test('the drawing table is searched, issued first, and says what it leaves out', () => {
  const drawing = (number, status = 'issued') => ({ number, status, title: 'Plan', issuedDate: '2026-01-01' });
  const many = [drawing('OLD-1', 'superseded'), ...Array.from({ length: 150 }, (_, i) => drawing(`A-${1000 - i}`))];
  const all = visible(many, '');
  assert.deepEqual([all.items.length, all.items[0].number, all.note], [100, 'A-851', 'Showing 100 of 151. Search to find the others.']);
  assert.deepEqual(visible(many, ' old ').items.map((d) => d.number), ['OLD-1']);
  assert.equal(visible(many, 'zzz').note, 'No drawing matches.');
  assert.equal(visible([], '').note, null);
});
