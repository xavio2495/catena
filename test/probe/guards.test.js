import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPayload, hasPermission, isIssueKey, Refused, validatorVerdict } from '../../src/probe/guards.js';

test('payload: unknown, missing and malformed values are refused', () => {
  const fields = { issueKey: isIssueKey };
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

test('validator passes only on a readable snapshot that allows', async () => {
  assert.equal((await validatorVerdict(async () => ({ allow: true }))).result, true);
  for (const read of [async () => undefined, async () => ({ allow: false }), async () => { throw new Error(); }]) {
    assert.equal((await validatorVerdict(read)).result, false);
  }
});
