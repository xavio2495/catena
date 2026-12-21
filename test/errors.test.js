import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UserError, safely } from '../src/errors.js';
import { ConflictError, StorageError } from '../src/storage/documents.js';
import { readLinkedDesigns } from '../src/graph/links.js';
import { readProcedure } from '../src/pack/sources.js';

const consent = () => Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
const failing = (error) => safely('x', async () => { throw error; })();

test('a resolver shows only messages written for users', async () => {
  for (const error of [new UserError('Print the tag first.'), new ConflictError(), new StorageError(), consent()]) {
    await assert.rejects(failing(error), (e) => e === error);
  }
  for (const error of [new TypeError("Cannot read properties of undefined (reading 'body')"), new Error('connect 10.0.0.1:443')]) {
    await assert.rejects(failing(error), (e) => /^Something went wrong/.test(e.message) && !e.cause);
  }
});

test('a request for consent reaches Forge instead of reading as a failed source', async () => {
  const api = { asUser: () => ({ requestConfluence: async () => { throw consent(); } }) };
  await assert.rejects(readProcedure({ api, route: () => '', asApp: false, match: 'x' }), { name: 'NEEDS_AUTHENTICATION_ERR' });
  const requestGraph = async () => { throw consent(); };
  await assert.rejects(readLinkedDesigns({ requestGraph, cloudId: 'c', issueId: '1', expected: 0 }), { name: 'NEEDS_AUTHENTICATION_ERR' });
});
