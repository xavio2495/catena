// Colour contrast of the panel's own stylesheet, with Atlassian's light and dark themes and with the fallbacks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const need = createRequire(new URL('../../static/portal/package.json', import.meta.url));
const css = readFileSync(new URL('../../static/portal/src/style.css', import.meta.url), 'utf8');
const theme = (name) => Object.fromEntries([...need(`@atlaskit/tokens/dist/cjs/artifacts/themes/${name}.js`).default.matchAll(/--ds-([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const fallbacks = Object.fromEntries([...css.matchAll(/var\(--ds-([\w-]+), (#[0-9a-f]+)\)/gi)].map((m) => [m[1], m[2]]));
const themes = { light: theme('atlassian-light'), dark: theme('atlassian-dark'), fallback: fallbacks };

const rgba = (hex) => {
  const h = hex.slice(1).replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3');
  return [0, 2, 4, 6].map((i) => (i < h.length ? parseInt(h.slice(i, i + 2), 16) / (i === 6 ? 255 : 1) : 1));
};
const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
const light = (c) => [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => {
  const v = c[i] / 255;
  return sum + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
}, 0);
const ratio = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

// Text needs 4.5 to 1; edges of inputs and the focus ring need 3 to 1.
const PAIRS = [
  ['text', 'surface', 4.5], ['text-subtle', 'surface', 4.5], ['text-danger', 'surface', 4.5], ['text-success', 'surface', 4.5], ['link', 'surface', 4.5],
  ['text', 'background-input', 4.5], ['text', 'background-neutral', 4.5], ['text', 'background-neutral-hovered', 4.5],
  ['background-brand-bold', 'surface', 3], ['text-inverse', 'background-brand-bold', 4.5], ['text-inverse', 'background-brand-bold-hovered', 4.5],
  ['border-input', 'surface', 3], ['border-focused', 'surface', 3],
];

for (const [name, tokens] of Object.entries(themes)) {
  test(`contrast in the ${name} colours`, () => {
    const surface = rgba(tokens.surface);
    for (const [front, back, least] of PAIRS) {
      assert.ok(tokens[front] && tokens[back], `${front} on ${back} is defined`);
      const under = over(rgba(tokens[back]), surface);
      const found = ratio(over(rgba(tokens[front]), under), under);
      assert.ok(found >= least, `${front} on ${back}: ${found.toFixed(2)}, needs ${least}`);
    }
  });
}

test('every colour the stylesheet uses is checked, and text sizes follow the reader\'s setting', () => {
  const EXEMPT = ['text-disabled', 'background-disabled', 'border']; // inactive controls and decoration
  const checked = new Set(PAIRS.flat());
  assert.deepEqual(Object.keys(fallbacks).filter((t) => !checked.has(t) && !EXEMPT.includes(t)), []);
  for (const [, size] of css.matchAll(/font-size:\s*([^;]+);/g)) assert.match(size, /rem/);
});
