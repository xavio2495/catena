export const CREATE_DOCUMENTS = `CREATE TABLE IF NOT EXISTS documents (
  kind VARCHAR(32) NOT NULL,
  id VARCHAR(128) NOT NULL,
  version INT NOT NULL,
  body MEDIUMTEXT NOT NULL,
  PRIMARY KEY (kind, id)
)`;

const KINDS = new Set(['register', 'asset', 'pack', 'gap', 'update', 'evidence', 'people', 'projects', 'link', 'privacy']);
// Forge SQL accepts requests up to 1 MiB; this leaves room for the statement and JSON escaping.
export const MAX_BYTES = 700_000;
// A query response may hold 4 MiB, so a page has room for 40 KB a row. A gap open for 30 days with three shifts a day is about 18 KB.
const PAGE = 100;
// 51 queries at most for one read of a list, inside the 25 seconds a screen or the release check has.
const MAX_ROWS = 5000;
// Keeps the lists a screen reads together well inside the function's memory, whatever the rows hold.
const MAX_LIST_CHARS = 32_000_000;
const ATTEMPTS = 3;

export class ConflictError extends Error {
  constructor() {
    super('Someone else changed this record. Reload it and try again.');
    this.name = 'ConflictError';
  }
}

// Clearing demo data holds a record before it deletes anything that belongs to it.
export class HeldError extends ConflictError {
  constructor() {
    super();
    this.message = 'This record is being cleared with the demo data.';
  }
}

// Its message is written for users. The database's own error text is never shown, only its name and code are logged.
export class StorageError extends Error {
  constructor() {
    super('The Catena database is not ready or did not answer. After installing it takes a few minutes. A Jira administrator can check it on the Catena setup page.');
    this.name = 'StorageError';
  }
}

function checkKey(kind, id) {
  if (!KINDS.has(kind)) throw new TypeError('Unknown document kind');
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.test(id)) throw new TypeError('Invalid document id');
}

// One row per document: Forge SQL runs one query per statement, so a change spread over rows could half-apply.
// The version check stops two people from overwriting each other.
// A new document starts at the time in seconds, not at 1: a screen that still shows a removed record can then
// never match the version of a new one with the same id. shortcut: fits the column until 2038.
export function createStore(sql, firstVersion = () => Math.floor(Date.now() / 1000)) {
  async function run(query, ...params) {
    try {
      return (await sql.prepare(query).bindParams(...params).execute()).rows;
    } catch (error) {
      console.error('Database query failed', { name: error.name, code: error.code });
      throw new StorageError();
    }
  }

  async function get(kind, id) {
    checkKey(kind, id);
    const [row] = await run('SELECT version, body FROM documents WHERE kind = ? AND id = ?', kind, id);
    return row ? { version: row.version, body: JSON.parse(row.body) } : null;
  }

  // Only what exists is in the map that comes back.
  async function getMany(kind, ids) {
    const all = [...new Set(ids)];
    all.forEach((id) => checkKey(kind, id));
    const found = new Map();
    for (let i = 0; i < all.length; i += PAGE) {
      const some = all.slice(i, i + PAGE);
      const rows = await run(`SELECT id, version, body FROM documents WHERE kind = ? AND id IN (${some.map(() => '?').join(', ')})`, kind, ...some);
      for (const row of rows) found.set(row.id, { version: row.version, body: JSON.parse(row.body) });
    }
    return found;
  }

  // expectedVersion is 0 for a new document, otherwise the version that was read.
  async function save(kind, id, body, expectedVersion) {
    checkKey(kind, id);
    if (!Number.isInteger(expectedVersion)) throw new TypeError('Invalid document version');
    if (expectedVersion < 0) throw new HeldError();
    if (body === null || typeof body !== 'object') throw new TypeError('Invalid document body');
    const text = JSON.stringify(body);
    if (Buffer.byteLength(text) > MAX_BYTES) throw new RangeError('This record is too large to store');
    if (expectedVersion === 0) {
      const first = firstVersion();
      try {
        await run('INSERT INTO documents (kind, id, version, body) VALUES (?, ?, ?, ?)', kind, id, first, text);
      } catch (error) {
        if (await get(kind, id)) throw new ConflictError();
        throw error;
      }
      return first;
    }
    const result = await run(
      'UPDATE documents SET body = ?, version = version + 1 WHERE kind = ? AND id = ? AND version = ?',
      text, kind, id, expectedVersion,
    );
    if (result.affectedRows !== 1) throw new ConflictError();
    return expectedVersion + 1;
  }

  async function has(kind) {
    checkKey(kind, 'any');
    return (await run('SELECT id FROM documents WHERE kind = ? LIMIT 1', kind)).length > 0;
  }

  // Every document of a kind, a page at a time, for work that must not miss one.
  async function* rows(kind) {
    checkKey(kind, 'all');
    for (let after = ''; ;) {
      const page = await run(`SELECT id, version, body FROM documents WHERE kind = ? AND id > ? ORDER BY id LIMIT ${PAGE}`, kind, after);
      for (const row of page) yield { id: row.id, version: row.version, body: JSON.parse(row.body) };
      if (page.length < PAGE) return;
      after = page.at(-1).id;
    }
  }

  async function readPages(kind) {
    const items = [];
    let chars = 0;
    for (let after = '', pages = 1; ; pages += 1) {
      const rows = await run(`SELECT id, version, body FROM documents WHERE kind = ? AND id > ? ORDER BY id LIMIT ${PAGE}`, kind, after);
      for (const row of rows) {
        chars += row.body.length;
        if (items.length === MAX_ROWS || chars > MAX_LIST_CHARS) return { items, truncated: true, pages };
        items.push({ id: row.id, version: row.version, body: JSON.parse(row.body) });
      }
      if (rows.length < PAGE) return { items, truncated: false, pages };
      after = rows.at(-1).id;
    }
  }

  // One query for every id and version sees a single moment. If it matches what the pages held, nothing was
  // added, changed or removed while they were read.
  async function unchanged(kind, items) {
    const rows = await run('SELECT id, version FROM documents WHERE kind = ? ORDER BY id', kind);
    return rows.length === items.length && rows.every((r, i) => r.id === items[i].id && r.version === items[i].version);
  }

  // truncated must be shown to the user or treated as a failure, never ignored. It also covers a list that
  // kept changing while it was read.
  async function list(kind) {
    checkKey(kind, 'all');
    let items;
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const read = await readPages(kind);
      items = read.items;
      if (read.truncated) break;
      // One page is one query, which already sees a single moment.
      if (read.pages === 1 || await unchanged(kind, items)) return { items, truncated: false };
    }
    return { items, truncated: true };
  }

  // A held document has a negative version, so nobody can save over it. Calling this again with that version
  // releases it. Returns the new version.
  async function hold(kind, id, version) {
    checkKey(kind, id);
    if (!Number.isInteger(version) || version === 0) throw new TypeError('Invalid document version');
    const result = await run('UPDATE documents SET version = ? WHERE kind = ? AND id = ? AND version = ?', -version, kind, id, version);
    if (result.affectedRows !== 1) throw new ConflictError();
    return -version;
  }

  // Only the version that was read is removed, so a change made since is never lost.
  async function remove(kind, id, version) {
    checkKey(kind, id);
    if (!Number.isInteger(version) || version === 0) throw new TypeError('Invalid document version');
    const result = await run('DELETE FROM documents WHERE kind = ? AND id = ? AND version = ?', kind, id, version);
    if (result.affectedRows !== 1) throw new ConflictError();
  }

  return { get, getMany, save, has, list, rows, hold, remove };
}
