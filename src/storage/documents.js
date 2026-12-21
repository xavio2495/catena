export const CREATE_DOCUMENTS = `CREATE TABLE IF NOT EXISTS documents (
  kind VARCHAR(32) NOT NULL,
  id VARCHAR(128) NOT NULL,
  version INT NOT NULL,
  body MEDIUMTEXT NOT NULL,
  PRIMARY KEY (kind, id)
)`;

const KINDS = new Set(['register', 'asset', 'pack', 'gap', 'update', 'evidence', 'people']);
// Forge SQL accepts requests up to 1 MiB; this leaves room for the statement and JSON escaping.
const MAX_BYTES = 700_000;
const LIST_LIMIT = 500;

export class ConflictError extends Error {
  constructor() {
    super('Someone else changed this record. Reload it and try again.');
    this.name = 'ConflictError';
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
export function createStore(sql) {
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

  // expectedVersion is 0 for a new document, otherwise the version that was read.
  async function save(kind, id, body, expectedVersion) {
    checkKey(kind, id);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) throw new TypeError('Invalid document version');
    if (body === null || typeof body !== 'object') throw new TypeError('Invalid document body');
    const text = JSON.stringify(body);
    if (Buffer.byteLength(text) > MAX_BYTES) throw new RangeError('This record is too large to store');
    if (expectedVersion === 0) {
      try {
        await run('INSERT INTO documents (kind, id, version, body) VALUES (?, ?, 1, ?)', kind, id, text);
      } catch (error) {
        if (await get(kind, id)) throw new ConflictError();
        throw error;
      }
      return 1;
    }
    const result = await run(
      'UPDATE documents SET body = ?, version = version + 1 WHERE kind = ? AND id = ? AND version = ?',
      text, kind, id, expectedVersion,
    );
    if (result.affectedRows !== 1) throw new ConflictError();
    return expectedVersion + 1;
  }

  // truncated must be shown to the user or treated as a failure, never ignored.
  async function list(kind) {
    checkKey(kind, 'all');
    const rows = await run(`SELECT id, version, body FROM documents WHERE kind = ? ORDER BY id LIMIT ${LIST_LIMIT + 1}`, kind);
    return {
      items: rows.slice(0, LIST_LIMIT).map((r) => ({ id: r.id, version: r.version, body: JSON.parse(r.body) })),
      truncated: rows.length > LIST_LIMIT,
    };
  }

  return { get, save, list };
}
