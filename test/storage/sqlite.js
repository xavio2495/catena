import { DatabaseSync } from 'node:sqlite';
import { CREATE_DOCUMENTS } from '../../src/storage/documents.js';

// Same call shape as @forge/sql, backed by SQLite so the queries really run.
export function sqliteSql({ migrated = true } = {}) {
  const db = new DatabaseSync(':memory:');
  if (migrated) db.exec(CREATE_DOCUMENTS);
  return {
    prepare: (query) => ({
      bindParams: (...params) => ({
        execute: async () => {
          const statement = db.prepare(query);
          if (query.startsWith('SELECT')) return { rows: statement.all(...params) };
          return { rows: { affectedRows: Number(statement.run(...params).changes) } };
        },
      }),
    }),
  };
}
