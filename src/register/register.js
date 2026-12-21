const MAX_CHARS = 1_000_000;
const MAX_ROWS = 5000;
const MAX_ERRORS = 50;
const MAX_ASSETS = 50;
const COLUMNS = ['number', 'title', 'revision', 'status', 'issueddate', 'url', 'assetkeys'];
const NUMBER = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/;
const REVISION = /^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

function splitCsv(text) {
  const records = [];
  let record = [];
  let cell = '';
  let state = 'start';
  let line = 1;
  let startLine = 1;
  const endCell = () => {
    record.push(cell);
    cell = '';
    state = 'start';
  };
  const endRecord = () => {
    endCell();
    if (record.some((c) => c.trim() !== '')) records.push({ line: startLine, cells: record });
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (state === 'quoted') {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        state = 'closed';
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === ',') {
      endCell();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRecord();
      startLine = ++line;
    } else if (ch === '"' && state === 'start') {
      state = 'quoted';
    } else if (ch === '"' || state === 'closed') {
      return { error: `Line ${line}: misplaced quote` };
    } else {
      state = 'plain';
      cell += ch;
    }
  }
  if (state === 'quoted') return { error: `Line ${startLine}: quote is never closed` };
  endRecord();
  return { records };
}

export function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function isSafeUrl(value) {
  if (value.length > 2000 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}

const drawingKey = (d) => d.number.toUpperCase();
const revisionKey = (d) => JSON.stringify([drawingKey(d), d.revision.toUpperCase()]);

function readRow(row, today) {
  const problems = [];
  if (!NUMBER.test(row.number)) problems.push('drawing number is missing or invalid');
  if (!row.title || row.title.length > 200 || CONTROL.test(row.title)) problems.push('title is missing or invalid');
  if (!REVISION.test(row.revision)) problems.push('revision is missing or invalid');
  const status = row.status.toLowerCase();
  if (status !== 'issued' && status !== 'superseded') problems.push('status must be issued or superseded');
  if (!isDate(row.issueddate)) problems.push('issued date must be a real date, YYYY-MM-DD');
  else if (row.issueddate > today) problems.push('issued date is in the future');
  if (!isSafeUrl(row.url)) problems.push('URL must be a valid https address');
  const assetKeys = [...new Set(row.assetkeys.split(';').map((k) => k.trim().toUpperCase()).filter(Boolean))];
  if (!assetKeys.length || assetKeys.length > MAX_ASSETS || assetKeys.some((k) => !NUMBER.test(k))) {
    problems.push('asset keys are missing or invalid (separate them with ;)');
  }
  const drawing = {
    number: row.number,
    title: row.title,
    revision: row.revision,
    status,
    issuedDate: row.issueddate,
    url: row.url,
    assetKeys,
  };
  return { drawing, problems };
}

// All or nothing: any error returns no drawings, so a half-read register is never loaded.
export function parseRegister(text, today) {
  const fail = (...errors) => ({ drawings: [], errors });
  if (!isDate(today)) return fail('Today\'s date is missing or invalid');
  if (typeof text !== 'string' || !text.trim()) return fail('The register file is empty');
  if (text.length > MAX_CHARS) return fail('The register file is too large');
  const { records, error } = splitCsv(text.replace(/^\ufeff/, ''));
  if (error) return fail(error);

  const header = records[0].cells.map((c) => c.toLowerCase().replace(/[\s_]/g, ''));
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) return fail(`Missing columns: ${missing.join(', ')}`);
  if (new Set(header).size !== header.length) return fail('A column appears twice');
  if (records.length === 1) return fail('The register has no drawings');
  if (records.length - 1 > MAX_ROWS) return fail(`The register has more than ${MAX_ROWS} rows`);

  const drawings = [];
  const errors = [];
  const seen = new Set();
  for (const { line, cells } of records.slice(1)) {
    if (errors.length >= MAX_ERRORS) break;
    if (cells.length !== header.length) {
      errors.push(`Line ${line}: expected ${header.length} columns, found ${cells.length}`);
      continue;
    }
    const row = Object.fromEntries(COLUMNS.map((c) => [c, cells[header.indexOf(c)].trim()]));
    const { drawing, problems } = readRow(row, today);
    if (!problems.length && seen.has(revisionKey(drawing))) problems.push('this revision is listed twice');
    if (problems.length) {
      errors.push(...problems.map((p) => `Line ${line}: ${p}`));
      continue;
    }
    seen.add(revisionKey(drawing));
    drawings.push(drawing);
  }
  return errors.length ? fail(...errors.slice(0, MAX_ERRORS)) : { drawings, errors };
}

// The latest issue date decides which revision is current, because revision schemes differ (A, B, 0, 1, P01).
// Revisions absent from the new load are kept: a partial export must not erase history.
export function applyRegister(stored, incoming) {
  const merged = new Map(stored.map((d) => [revisionKey(d), d]));
  for (const d of incoming) merged.set(revisionKey(d), d);

  const latest = new Map();
  const errors = [];
  for (const d of merged.values()) {
    if (d.status !== 'issued') continue;
    const other = latest.get(drawingKey(d));
    if (other && other.issuedDate === d.issuedDate) {
      errors.push(`${d.number}: Rev ${other.revision} and Rev ${d.revision} are both issued on ${d.issuedDate}`);
    }
    if (!other || d.issuedDate > other.issuedDate) latest.set(drawingKey(d), d);
  }
  if (errors.length) return { drawings: stored, superseded: [], errors };

  const superseded = [];
  const drawings = [...merged.values()].map((d) => {
    const current = latest.get(drawingKey(d));
    if (d.status !== 'issued' || current === d) return d;
    superseded.push({ number: d.number, revision: d.revision, by: current.revision });
    return { ...d, status: 'superseded' };
  });
  return { drawings, superseded, errors };
}
