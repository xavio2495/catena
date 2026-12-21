import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import jsQR from 'jsqr';
import { SIZES, tagPdf } from '../../static/portal/src/tagPdf.js';

const URL_TEXT = 'https://x.atlassian.net/servicedesk/customer/portal/1/ABC-1?tag=K7M2QX9RTA';

for (const [size, [w, h]] of Object.entries(SIZES)) {
  test(`${size} tag: the drawn QR reads back and the file is well formed`, () => {
    const pdf = Buffer.from(tagPdf(URL_TEXT, ['Valve (CV-3)', 'Coordinator: Zoë ) Łukasz \\'], size)).toString('latin1');
    // Paint the squares onto a bitmap, at 2 px per point.
    const width = w * 2, height = h * 2, data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const [, x, y, side] of pdf.matchAll(/^([\d.]+) ([\d.]+) ([\d.]+) [\d.]+ re$/gm)) {
      for (let j = Math.round((h - y - side) * 2); j < Math.round((h - y) * 2); j++) {
        for (let i = Math.round(x * 2); i < Math.round((+x + +side) * 2); i++) data.set([0, 0, 0], (j * width + i) * 4);
      }
    }
    assert.equal(jsQR(data, width, height)?.data, URL_TEXT);
    assert.match(pdf, /Zo\xeb \\\) \?ukasz \\\\\) Tj/);
    const xref = Number(/startxref\n(\d+)/.exec(pdf)[1]);
    assert.equal(pdf.slice(xref, xref + 4), 'xref');
    for (const [i, [, at]] of [...pdf.matchAll(/(\d{10}) 00000 n/g)].entries()) assert.ok(pdf.startsWith(`${i + 1} 0 obj`, Number(at)));
  });
}
