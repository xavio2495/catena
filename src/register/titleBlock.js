// Reads one drawing's number, title, revision and issue date from a PDF title block, then puts it through
// the same checks as a CSV row. The file is untrusted: no rendering, no scripts, nothing fetched.
// The engine entry: the package's main file refers to an optional package the Forge bundler cannot resolve.
import { getDocument } from 'unpdf/pdfjs';
import { parseRegister } from './register.js';

export const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_ITEMS = 20_000;
const MAX_PAGES = 30;
const TIME_LIMIT_MS = 10_000;

// Each field: its name, its label, and what its value has to look like.
const FIELDS = {
  number: ['drawing number', /^(?:drawing|dwg)\.?\s*(?:no|number)\.?\s*(?::\s*(.*))?$/i, /\d/],
  title: ['title', /^(?:(?:(?:drawing|sheet)\s+)?title|part\s+name)\s*(?::\s*(.*))?$/i, /[a-z]{2}/i],
  revision: ['revision', /^rev(?:ision)?\.?\s*(?::\s*(.*))?$/i, /^(?:(?=.*\d)[\w.-]{1,12}|[a-z]{1,2})$/i],
  // A plain "DATE" is often the day somebody drew it, so it is left for a person: this date decides which revision is current.
  date: ['issue date', /^(?:issue\s+date|date\s+of\s+issue|issued)\s*(?::\s*(.*))?$/i, /^\d.*\d$/],
};
// Other small print in a title block, which is never a value.
const OTHER = /^(?:date|revisions|zone|description|size|scale|sheet|of|dcn\s*#?|name|drawn(?:\s+by)?|checked(?:\s+by)?|checker|approved(?:\s+by)?|projection|project|drawing\s+tree\s*#?|next\s+assy)\s*:?$/i;
const isLabel = (s) => OTHER.test(s) || Object.values(FIELDS).some(([, pattern]) => pattern.test(s));
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

class Unreadable extends Error {}

// Only unambiguous forms: 03/04/2026 means different days in different places.
function isoDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const m = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ -](\d{4})$/.exec(value);
  const month = m ? MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1 : 0;
  return month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

// Text by page. A sheet drawn sideways has turned text, so each piece is placed along its own reading direction.
async function textPages(bytes) {
  // The engine takes ownership of its input, so it gets a copy.
  const loading = getDocument({
    data: new Uint8Array(bytes), useWasm: false,
    isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, stopAtErrors: true, verbosity: 0,
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > MAX_PAGES) throw new Unreadable(`This PDF has ${pdf.numPages} pages. Upload one drawing at a time.`);
    const pages = [];
    let count = 0;
    for (let n = 1; n <= pdf.numPages; n += 1) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      count += items.length;
      if (count > MAX_ITEMS) throw new Unreadable('This PDF has too much text to read as one drawing.');
      pages.push(items.filter((i) => i.str?.trim()).map(({ str, transform: [a, b, c, d, x, y] }) => {
        const angle = Math.atan2(b, a);
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        return { text: str.trim(), x: x * cos + y * sin, y: y * cos - x * sin, h: Math.hypot(c, d) || 10, angle: Math.round(angle * 60) };
      }));
    }
    return pages;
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
  // There is no file with lines here.
  const errors = parsed.errors.map((error) => error.replace(/^Line 2: /, ''));
  return { ...parsed, errors, csv: errors.length ? null : csv };
}

const sameRow = (a, b) => a.angle === b.angle && Math.abs(a.y - b.y) < Math.min(a.h, b.h) / 2;

// CAD title blocks print a small label with the value under it in larger text, often further to the right.
function largerBelow(label, items) {
  const reach = items.filter((i) => i.angle === label.angle && i.h > label.h * 1.2 && i.y < label.y
    && label.y - (i.y + i.h * 0.7) < label.h * 2.5 && i.x > label.x - label.h && i.x - label.x < label.h * 14);
  // A label further right on the same row owns what is under it.
  return reach.filter((i) => !items.some((o) => o !== label && sameRow(o, label) && o.x > label.x && o.x <= i.x + label.h));
}

// The revision table repeats the label. The one beside the drawing number is the drawing's own.
function revisionLabels(items) {
  const all = items.filter((i) => FIELDS.revision[1].test(i.text));
  const beside = all.filter((l) => items.some((i) => FIELDS.number[1].test(i.text) && sameRow(i, l)));
  return beside.length ? { own: beside, table: all.filter((l) => !beside.includes(l)) } : { own: all, table: all };
}

// The value beside or below a label. Anything that could be read two ways is refused, never guessed.
function valuesFor(key, items) {
  const [, pattern, shape] = FIELDS[key];
  const found = new Set();
  const { own, table } = revisionLabels(items);
  const hasTable = table.some((l) => !own.includes(l));
  const labels = key === 'revision' ? own : items.filter((i) => pattern.test(i.text));
  for (const label of labels) {
    const inline = pattern.exec(label.text)[1]?.trim();
    if (inline) {
      found.add(inline);
      continue;
    }
    const near = items.filter((i) => i.angle === label.angle);
    const right = near.filter((i) => Math.abs(i.y - label.y) < label.h / 2 && i.x > label.x && i.x - label.x < 250)
      .sort((a, b) => a.x - b.x)[0];
    const larger = largerBelow(label, near).filter((i) => !isLabel(i.text) && shape.test(i.text));
    const column = near.filter((i) => Math.abs(i.x - label.x) < 20 && label.y - i.y > label.h / 2).sort((a, b) => b.y - a.y);
    const below = column[0] && label.y - column[0].y < label.h * 3 ? column[0] : null;
    // A second entry of the same size under the first means a table, such as a revision history. Without a drawing number
    // beside it, a revision label may be a table's however far apart its rows are.
    const reach = key === 'revision' && !hasTable ? Infinity : label.h * 3;
    if (below && column.some((i) => Math.abs(i.h - below.h) < 1 && below.y - i.y > below.h / 2 && below.y - i.y < reach
      && !isLabel(i.text) && (reach !== Infinity || shape.test(i.text)))) return [null, null];
    for (const c of larger.length ? larger : [right, below]) if (c && !isLabel(c.text) && shape.test(c.text)) found.add(c.text);
  }
  return [...found];
}

// The revision table's row for this revision says when it was issued. A letter elsewhere, such as a grid mark, does not count.
function dateOf(revision, items) {
  const { table } = revisionLabels(items);
  const dates = items.filter((i) => i.text === revision
    && table.some((l) => l.angle === i.angle && Math.abs(l.x - i.x) < l.h * 3 && i.y < l.y))
    .flatMap((r) => items.filter((i) => sameRow(i, r) && isoDate(i.text)).map((i) => isoDate(i.text)));
  return new Set(dates).size === 1 ? dates[0] : null;
}

function readBlock(items) {
  const row = {};
  const errors = [];
  for (const [key, [name]] of Object.entries(FIELDS)) {
    const values = valuesFor(key, items);
    // The date in the title block is often the day it was drawn, so the revision's own date comes first.
    const dated = key === 'date' && row.revision ? dateOf(row.revision, items) : null;
    if (dated) row.date = dated;
    else if (values.length === 1) row[key] = values[0];
    else errors.push(values.length ? `The title block gives more than one ${name}.` : `No ${name} was found in the title block.`);
  }
  if (row.date && !isoDate(row.date)) errors.push('The issue date must be written like 2026-03-04 or 4 Mar 2026.');
  // A date belongs to its revision: without one it would be filled in beside whatever is typed.
  if (!row.revision) delete row.date;
  return { row, errors };
}

// found holds what could be read, so a person only types the rest.
export async function readTitleBlock(bytes, meta, today, { timeLimit = TIME_LIMIT_MS } = {}) {
  let row = {};
  const fail = (...errors) => ({ drawings: [], errors, csv: null, found: row });
  if (!(bytes instanceof Uint8Array) || bytes.length > MAX_PDF_BYTES) return fail('The PDF is too large.');
  if (Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-') return fail('This is not a PDF file.');

  let pages;
  let timer;
  const started = performance.now();
  try {
    // shortcut: this cannot interrupt a parser stuck in one synchronous step; the function's own timeout does.
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Unreadable('This PDF took too long to read.')), timeLimit);
    });
    pages = await Promise.race([textPages(bytes), late]);
    // A parse that never yields outruns the timer, so the time is checked as well.
    if (performance.now() - started > timeLimit) throw new Unreadable('This PDF took too long to read.');
  } catch (error) {
    if (error instanceof Unreadable) return fail(error.message);
    console.error('PDF read failed', { name: error.name });
    return fail('This PDF could not be read. It may be damaged or password protected.');
  } finally {
    clearTimeout(timer);
  }
  if (!pages[0].length) return fail('This PDF has no text layer: it may be a scan, or its text is drawn as lines. Type its details instead.');

  const [first, ...rest] = pages.map(readBlock);
  row = first.row;
  // Several sheets are one drawing only when each says so.
  if (rest.some((sheet) => !row.number || sheet.row.number !== row.number)) {
    return fail(`This PDF has ${pages.length} pages, and they do not all show the same drawing number. Upload one drawing at a time, or type its details.`);
  }
  if (rest.some((sheet) => sheet.row.revision && sheet.row.revision !== row.revision)) {
    row = { number: row.number, ...(row.title && { title: row.title }) };
    return fail('The sheets of this PDF carry different revisions. Type the one it was issued as.');
  }
  if (first.errors.length) return fail(...first.errors);
  return { ...oneDrawing(row, meta, today), found: row };
}
