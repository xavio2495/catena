import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../../src/demo/clock.js';

const HOUR = 3_600_000;
const memory = (value) => {
  const data = new Map(value === undefined ? [] : [['demo-clock', value]]);
  return { data, get: async (k) => data.get(k), set: async (k, v) => data.set(k, v) };
};
const read = (clock) => clock.wrap(() => clock.now().getTime())();

test('with demo mode off it is the real clock, whatever is stored', async () => {
  const clock = createClock({ kvs: memory({ offsetMs: 500 * HOUR }), demoMode: false, real: () => 1000 });
  assert.equal(await read(clock), 1000);
  await assert.rejects(clock.move(8), /only be moved in demo mode/);
});

test('moves add up, reset returns to real time, and each invocation reads the stored value', async () => {
  const kvs = memory();
  const clock = createClock({ kvs, demoMode: true, real: () => 1000 });
  await clock.move(8);
  await clock.move(24);
  assert.equal(await read(clock), 1000 + 32 * HOUR);
  assert.deepEqual(await clock.wrap(() => clock.status())(), { demoMode: true, offsetMs: 32 * HOUR, demoTime: new Date(1000 + 32 * HOUR).toISOString() });
  assert.equal(clock.now().getTime(), 1000, 'outside an invocation it is the real clock');
  await clock.move(0);
  assert.equal(await read(clock), 1000);
});

test('refuses backwards, fractional or far moves and ignores a damaged stored value', async () => {
  const clock = createClock({ kvs: memory(), demoMode: true });
  for (const bad of [-1, 1.5, '8', undefined, 1e9]) await assert.rejects(clock.move(bad), RangeError);
  for (const offsetMs of [-HOUR, 'x', Infinity, 1e15]) {
    assert.equal(await read(createClock({ kvs: memory({ offsetMs }), demoMode: true, real: () => 5 })), 5);
  }
});

test('two invocations running together keep their own offset', async () => {
  const kvs = memory({ offsetMs: HOUR });
  const clock = createClock({ kvs, demoMode: true, real: () => 0 });
  let release;
  const first = clock.wrap(async () => { await new Promise((r) => { release = r; }); return clock.offset(); })();
  await new Promise((r) => setImmediate(r));
  await kvs.set('demo-clock', { offsetMs: 2 * HOUR });
  assert.equal(await clock.wrap(() => clock.offset())(), 2 * HOUR);
  release();
  assert.equal(await first, HOUR);
});
