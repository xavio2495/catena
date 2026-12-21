import sql from '@forge/sql';
import { createStore } from './documents.js';

export const store = createStore(sql);
