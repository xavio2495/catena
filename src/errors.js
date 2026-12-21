import { ConflictError, StorageError } from './storage/documents.js';

// Its message is written for the person using the app.
export class UserError extends Error {}

// Forge shows its consent prompt only if this error leaves the function, so nothing may swallow it.
export const needsConsent = (error) => error?.name === 'NEEDS_AUTHENTICATION_ERR';

// Wraps a resolver: any message not written for users is replaced, and only its name is logged.
export const safely = (name, handler) => async (...args) => {
  try {
    return await handler(...args);
  } catch (error) {
    if (needsConsent(error) || [UserError, ConflictError, StorageError].some((type) => error instanceof type)) throw error;
    console.error('Call failed', { call: name, name: error?.name });
    throw new UserError('Something went wrong. Reload the page and try again.');
  }
};
