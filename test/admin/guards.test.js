import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPayload, hasPermission, Refused } from '../../src/admin/guards.js';

test('payload: unknown, missing and malformed values are refused', () => {
  const fields = { issueKey: (value) => value === 'WO-31' };
  assert.ok(checkPayload({ issueKey: 'WO-31' }, fields));
  for (const bad of [undefined, 'x', [], {}, { issueKey: 'WO-31/../x' }, { issueKey: 'WO-31', accountId: 'a' }]) {
    assert.throws(() => checkPayload(bad, fields), Refused);
  }
});

test('permission needs an explicit yes from a successful call', async () => {
  const reply = (ok, have) => ({ ok, json: async () => ({ permissions: { ADMINISTER: { havePermission: have } } }) });
  assert.equal(await hasPermission(reply(true, true), 'ADMINISTER'), true);
  assert.equal(await hasPermission(reply(false, true), 'ADMINISTER'), false);
  assert.equal(await hasPermission(reply(true, 'true'), 'ADMINISTER'), false);
});
