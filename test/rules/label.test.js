import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOSURES, GAP_TYPES } from '../../src/gaps/gaps.js';
import { labelOf, words } from '../../src/rules/label.js';

test('stored ids read as plain labels', () => {
  assert.deepEqual([...CLOSURES, ...GAP_TYPES].map(labelOf), [
    'Restored', 'Replaced', 'Made permanent', 'Accepted as is', 'Impairment', 'Bypass', 'Temporary repair', 'Temporary change',
  ]);
  assert.equal(words('temporary-repair'), 'temporary repair');
  assert.equal(labelOf(undefined), '');
});
