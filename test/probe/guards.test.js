import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validatorVerdict } from '../../src/probe/guards.js';

test('validator passes only on a readable snapshot that allows', async () => {
  assert.equal((await validatorVerdict(async () => ({ allow: true }))).result, true);
  for (const read of [async () => undefined, async () => ({ allow: false }), async () => { throw new Error(); }]) {
    assert.equal((await validatorVerdict(read)).result, false);
  }
});
