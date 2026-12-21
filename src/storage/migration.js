import { Queue } from '@forge/events';
import { migrationRunner } from '@forge/sql';
import { CREATE_DOCUMENTS } from './documents.js';

const queue = new Queue({ key: 'schema-migration' });

// Queued on install, major upgrade, hourly, and by the setup page while the table is missing.
export const enqueueMigration = async () => {
  await queue.push({ body: {} });
};

// A thrown error makes the queue retry. Running it again is safe: applied steps are skipped.
export const runMigration = async () => {
  console.log('Database migration started');
  try {
    const applied = await migrationRunner.enqueue('v001_documents', CREATE_DOCUMENTS).run();
    console.log('Database migration finished', { applied });
  } catch (error) {
    // A schema error carries no user data, so its message is safe to log.
    console.error('Database migration failed', { name: error.name, code: error.code, message: error.message });
    throw error;
  }
};
