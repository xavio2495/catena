import { Queue } from '@forge/events';
import { migrationRunner } from '@forge/sql';
import { CREATE_DOCUMENTS } from './documents.js';

const queue = new Queue({ key: 'schema-migration' });

// Queued on install and hourly: the upgrade event only fires for major versions.
export const enqueueMigration = async () => {
  await queue.push({ body: {} });
};

// A thrown error makes the queue retry.
export const runMigration = async () => {
  await migrationRunner.enqueue('v001_documents', CREATE_DOCUMENTS).run();
};
