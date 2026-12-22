// Atlassian requires an app that stores account ids to report them every 7 days, and to erase those that were closed.
import { randomUUID } from 'node:crypto';
import { ConflictError } from '../storage/documents.js';
import { accountsIn, erase, filesToDelete } from './erase.js';

const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;
const ATTEMPTS = 5;
// The contractor records go last: until then they tell which contractor a closed account belonged to.
const KINDS = ['pack', 'gap', 'update', 'evidence', 'projects', 'people'];
const CHOICES = 'setup:choices';
// Before the first version of the app. For what an older version stored without a time.
const FIRST_DAY = '2026-01-01T00:00:00.000Z';

// report is Atlassian's call. nameOf gives the present name of an account, or null. Times are real, never the demo clock.
export function createPrivacy({ store, kvs, fos, report, nameOf, now = () => new Date() }) {
  async function collect() {
    const oldest = new Map();
    const add = (kind, body) => {
      for (const [id, at] of accountsIn(kind, body)) {
        const time = Math.min(Date.parse(at ?? FIRST_DAY) || Date.parse(FIRST_DAY), now().getTime());
        oldest.set(id, Math.min(oldest.get(id) ?? Infinity, time));
      }
    };
    for (const kind of KINDS) for await (const row of store.rows(kind)) add(kind, row.body);
    add('setup', await kvs.get(CHOICES));
    return oldest;
  }

  // The files go before the record that names them, so a run that stops here can find them again.
  async function eraseRow(kind, row, who) {
    for (let attempt = 1; row; attempt += 1) {
      const next = erase(kind, row.body, who);
      if (JSON.stringify(next) === JSON.stringify(row.body)) return;
      if (kind === 'evidence') for (const key of filesToDelete(row.body, who.closed)) await fos.delete(key);
      try {
        await store.save(kind, row.id, next, row.version);
        return;
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt === ATTEMPTS) throw error;
      }
      const again = await store.get(kind, row.id);
      row = again && { id: row.id, ...again };
    }
  }

  async function settle(pending) {
    const ids = (status) => pending.filter((p) => p.status === status).map((p) => p.accountId);
    const closed = new Map(ids('closed').map((id) => [id, `closed:${randomUUID()}`]));
    const names = new Map();
    for (const id of ids('updated')) names.set(id, await nameOf(id));
    const people = (await store.get('people', 'main'))?.body.people ?? [];
    const who = { closed, names, personIds: people.filter((p) => closed.has(p.accountId)).map((p) => p.id) };
    let failed = 0;
    for (const kind of KINDS) {
      if (kind === 'people' && failed) break;
      for await (const row of store.rows(kind)) {
        await eraseRow(kind, row, who).catch((error) => {
          failed += 1;
          console.error('Personal data not erased', { kind, name: error.name });
        });
      }
    }
    const choices = await kvs.get(CHOICES);
    const next = choices && erase('setup', choices, who);
    if (JSON.stringify(next) !== JSON.stringify(choices)) await kvs.set(CHOICES, next);
    if (failed) throw new Error(`Personal data in ${failed} record(s) is still to be erased`);
    console.log('Personal data erased or refreshed', { closed: closed.size, updated: names.size });
  }

  // Runs daily. The report itself goes out once in 7 days; what failed or was cut off is done the next day.
  return async function run() {
    const found = await store.get('privacy', 'main');
    let version = found?.version ?? 0;
    let state = found?.body ?? {};
    const save = async (change) => {
      state = { ...state, ...change };
      version = await store.save('privacy', 'main', state, version);
    };
    const finish = async () => {
      if (!state.pending?.length) return;
      const at = now().toISOString();
      await settle(state.pending);
      const refreshed = { ...state.refreshed };
      for (const { accountId, status } of state.pending) {
        if (status === 'closed') delete refreshed[accountId];
        else refreshed[accountId] = at;
      }
      await save({ pending: [], refreshed });
    };
    // Something that cannot be erased just now must not hold up the next report, which asks for it again.
    let late;
    await finish().catch((error) => { late = error; });

    const since = now().getTime() - (Date.parse(state.reportedAt) || 0);
    if (since < (state.answered ? WEEK - HOUR : HOUR)) {
      if (late) throw late;
      return;
    }
    try {
      await save({ reportedAt: now().toISOString(), answered: false });
    } catch (error) {
      if (error instanceof ConflictError) return; // another run has just started
      throw error;
    }
    const oldest = await collect();
    const accounts = [...oldest].map(([accountId, time]) => (
      { accountId, updatedAt: new Date(Math.max(time, Date.parse(state.refreshed?.[accountId]) || 0)).toISOString() }));
    let answers;
    try {
      answers = accounts.length ? await report(accounts) : [];
    } catch (error) {
      console.error('Personal data report failed', { status: error?.status, name: error?.name });
      throw new Error('The personal data report failed');
    }
    console.log('Personal data reported', { accounts: accounts.length, actions: answers.length });
    await save({
      answered: true,
      pending: answers.filter((a) => oldest.has(a.accountId) && ['closed', 'updated'].includes(a.status)).map(({ accountId, status }) => ({ accountId, status })),
      refreshed: Object.fromEntries(Object.entries(state.refreshed ?? {}).filter(([id]) => oldest.has(id))),
    });
    await finish();
  };
}
