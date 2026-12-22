// Loads the files the manifest points at, as Forge would, so a missing import or name fails here and not on a site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './bundled.js';

test('every function in the manifest exists', async () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const handlers = [...manifest.matchAll(/handler: (\S+)\.(\w+)/g)];
  assert.ok(handlers.length > 5);
  for (const [, file, name] of handlers) {
    assert.equal(typeof (await import(`../src/${file}.js`))[name], 'function', `${file}.${name}`);
  }
});

test('no screen imports server-only code', () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const screens = [...manifest.matchAll(/path: (src\/\S+\.jsx)/g)].map(([, p]) => new URL(`../${p}`, import.meta.url).href);
  assert.ok(screens.length > 2);
  const seen = new Set(screens);
  // Files added while looping are visited too.
  for (const file of seen) {
    for (const [, name] of readFileSync(new URL(file), 'utf8').matchAll(/^(?:import|export)[^'"]*?['"]([^'"]+)['"]/gm)) {
      assert.doesNotMatch(name, /^node:|^@forge\/(api|kvs|sql|object-store|events)/, `${file} imports ${name}`);
      if (name.startsWith('.')) seen.add(new URL(name, file).href);
    }
  }
  assert.ok(seen.size > screens.length);
});
