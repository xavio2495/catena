import { turnOn } from '../src/projects.js';

export const PROJECT = { id: '10000', key: 'WO', name: 'Work orders' };
export const OTHER = { id: '20000', key: 'MINE', name: 'Not on' };
export const enable = (store, project = PROJECT) => turnOn(store, project, { by: 'admin', at: '2026-12-01T00:00:00Z' });
