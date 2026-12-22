// Reads one drawing's number, title, revision and issue date from a PDF title block, then puts it through
// the same checks as a CSV row. The file is untrusted: no rendering, no scripts, nothing fetched.
// The engine entry: the package's main file refers to an optional package the Forge bundler cannot resolve.
import { getDocument } from 'unpdf/pdfjs';
import { parseRegister } from './register.js';

// The panel sends the file through a 500 KB invocation, so this is above anything that can arrive.
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_ITEMS = 20_000;
const TIME_LIMIT_MS = 10_000;

const FIELDS = {
  number: ['drawing number', /^(?:drawing|dwg)\.?\s*(?:no|number)\.?\s*(?::\s*(.*))?$/i],
  title: ['title', /^(?:drawing\s+)?title\s*(?::\s*(.*))?$/i],
  revision: ['revision', /^rev(?:ision)?\.?\s*(?::\s*(.*))?$/i],
  date: ['issue date', /^(?:issue\s+date|date\s+of\s+issue|issued|date)\s*(?::\s*(.*))?$/i],
};
const isLabel = (s) => Object.values(FIELDS).some(([, pattern]) => pattern.test(s));
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

class Unreadable extends Error {}

// Only unambiguous forms: 03/04/2026 means different days in different places.
function isoDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const m = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ -](\d{4})$/.exec(value);
  const month = m ? MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1 : 0;
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

async function textItems(bytes) {
  // The engine takes ownership of its input, so it gets a copy.
  const loading = getDocument({
    data: new Uint8Array(bytes), useWasm: false,
    isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, stopAtErrors: true, verbosity: 0,
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages !== 1) throw new Unreadable(`This PDF has ${pdf.numPages} pages. Upload one drawing sheet at a time.`);
    const { items } = await (await pdf.getPage(1)).getTextContent();
    if (items.length > MAX_ITEMS) throw new Unreadable('This PDF has too much text to read as one drawing.');
    return items.filter((i) => i.str?.trim())
      .map((i) => ({ text: i.str.trim(), x: i.transform[4], y: i.transform[5], h: i.height || 10 }));
  } finally {
    await loading.destroy();
  }
}

// One drawing's values, read or typed, through the same checks as a CSV row.
export function oneDrawing(row, { url, assetKeys }, today) {
  const fail = (...errors) => ({ drawings: [], errors, csv: null });
  if (!isoDate(row.date)) return fail('The issue date must be written like 2026-03-04 or 4 Mar 2026.');
  const cell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const csv = [
    'number,title,revision,status,issued date,url,asset keys',
    [row.number, row.title, row.revision, 'issued', isoDate(row.date), url, assetKeys].map(cell).join(','),
  ].join('\n');
  const parsed = parseRegister(csv, today);
  return { ...parsed, csv: parsed.errors.length ? null : csv };
}

// The value beside or below a label. Anything that could be read two ways is refused, never guessed.
function valuesFor(pattern, items) {
  const found = new Set();
  for (const label of items) {
    const match = pattern.exec(label.text);
    if (!match) continue;
    if (match[1]?.trim()) {
      found.add(match[1].trim());
      continue;
    }
    const right = items.filter((i) => Math.abs(i.y - label.y) < label.h / 2 && i.x > label.x && i.x - label.x < 250)
      .sort((a, b) => a.x - b.x)[0];
    const column = items.filter((i) => Math.abs(i.x - label.x) < 20 && label.y - i.y > label.h / 2).sort((a, b) => b.y - a.y);
    const below = column[0] && label.y - column[0].y < label.h * 3 ? column[0] : null;
    // A second entry straight under the first means a table, such as a revision history.
    if (below && column[1] && below.y - column[1].y < label.h * 3 && !isLabel(column[1].text)) return [null, null];
    for (const candidate of [right, below]) if (candidate && !isLabel(candidate.text)) found.add(candidate.text);
  }
  return [...found];
}

// found holds what could be read, so a person only types the rest.
export async function readTitleBlock(bytes, meta, today, { timeLimit = TIME_LIMIT_MS } = {}) {
  const row = {};
  const fail = (...errors) => ({ drawings: [], errors, csv: null, found: row });
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_PDF_BYTES) return fail('The PDF is too large.');
  if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') return fail('This is not a PDF file.');

  let items;
  let timer;
  const started = performance.now();
  try {
    // shortcut: this cannot interrupt a parser stuck in one synchronous step; the function's own timeout does.
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Unreadable('This PDF took too long to read.')), timeLimit);
    });
    items = await Promise.race([textItems(bytes), late]);
    // A parse that never yields outruns the timer, so the time is checked as well.
    if (performance.now() - started > timeLimit) throw new Unreadable('This PDF took too long to read.');
  } catch (error) {
    if (error instanceof Unreadable) return fail(error.message);
    console.error('PDF read failed', { name: error.name });
    return fail('This PDF could not be read. It may be damaged or password protected.');
  } finally {
    clearTimeout(timer);
  }
  if (!items.length) return fail('This PDF has no text layer (it may be a scan). Type its details instead.');

  const errors = [];
  for (const [key, [name, pattern]] of Object.entries(FIELDS)) {
    const values = valuesFor(pattern, items);
    if (values.length === 1) row[key] = values[0];
    else errors.push(values.length ? `The title block gives more than one ${name}.` : `No ${name} was found in the title block.`);
  }
  if (row.date && !isoDate(row.date)) errors.push('The issue date must be written like 2026-03-04 or 4 Mar 2026.');
  if (errors.length) return fail(...errors);
  return { ...oneDrawing(row, meta, today), found: row };
}
