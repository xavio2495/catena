// Loads the files the manifest points at, as Forge would, so a missing import or name fails here and not on a site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// Two things the Forge bundler does and Node does not: JSON imports without an attribute, and the
// default export of a CommonJS package.
registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    return specifier.startsWith('@forge/') && context.parentURL?.includes('/src/') && !context.parentURL.includes('node_modules')
      ? { url: `bundled:${found.url}`, shortCircuit: true } : found;
  },
  load(url, context, next) {
    const module = (source) => ({ format: 'module', shortCircuit: true, source });
    if (url.startsWith('bundled:')) {
      const real = JSON.stringify(url.slice('bundled:'.length));
      return module(`import m from ${real}; export * from ${real}; export default m.default ?? m;`);
    }
    if (url.endsWith('.json') && url.includes('/src/')) return module(`export default ${readFileSync(new URL(url), 'utf8')}`);
    return next(url, context);
  },
});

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
