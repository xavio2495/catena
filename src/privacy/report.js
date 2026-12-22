// Atlassian requires an app that stores account ids to report them every 7 days, and to erase those that were closed.
import { randomUUID } from 'node:crypto';
import { ConflictError } from '../storage/documents.js';
import { accountsIn, erase, markReused, numbersIn } from './erase.js';

const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;
const ATTEMPTS = 5;
// The contractor records go last: until then they tell which contractor a closed account belonged to.
const KINDS = ['pack', 'gap', 'update', 'evidence', 'projects', 'people'];
const CHOICES = 'setup:choices';
// Before the first version of the app. For what an older version stored without a time.
const FIRST_DAY = '2026-01-01T00:00:00.000Z';

// report is Atlassian's call. nameOf gives the present name of an account, or null, and throws
// when it could not be read. Times are real, never the demo clock.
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

  // Returns the document as it is now stored.
  async function change(kind, row, edit) {
    for (let attempt = 1; row; attempt += 1) {
      const body = edit(row.body);
      if (JSON.stringify(body) === JSON.stringify(row.body)) return row;
      try {
        return { id: row.id, body, version: await store.save(kind, row.id, body, row.version) };
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt === ATTEMPTS) throw error;
      }
      const again = await store.get(kind, row.id);
      row = again && { id: row.id, ...again };
    }
    return null;
  }

  // One document that cannot be done does not stop the others, but the run has then failed.
  async function each(kinds, work) {
    let failed = 0;
    for (const kind of kinds) {
      if (kind === 'people' && failed) break;
      for await (const row of store.rows(kind)) {
        await work(kind, row).catch((error) => {
          failed += 1;
          console.error('Personal data not erased', { kind, name: error.name });
        });
      }
    }
    if (failed) throw new Error(`Personal data in ${failed} record(s) is still to be erased`);
  }

  async function eraseClosed(ids) {
    const closed = new Map(ids.map((id) => [id, `closed:${randomUUID()}`]));
    // Every mark is set before the first number goes: a run that stops in between could not find the number again.
    for (const kind of ['evidence', 'people']) {
      const numbers = [];
      for await (const row of store.rows(kind)) numbers.push(...numbersIn(kind, row.id, row.body, closed));
      if (numbers.length) await each([kind], (_, row) => change(kind, row, (body) => markReused(kind, row.id, body, numbers)));
    }
    const people = (await store.get('people', 'main'))?.body.people ?? [];
    const who = { closed, names: new Map(), personIds: people.filter((p) => closed.has(p.accountId)).map((p) => p.id) };
    await each(KINDS, async (kind, row) => {
      const saved = await change(kind, row, (body) => erase(kind, body, who));
      const files = saved?.body.toDelete;
      if (!files) return;
      for (const key of files) await fos.delete(key);
      await change(kind, saved, ({ toDelete, ...body }) => ({ ...body, files: body.files?.filter((key) => !files.includes(key)) }));
    });
    // This has no version to check, so it is read again just before.
    const choices = await kvs.get(CHOICES);
    const by = closed.get(choices?.ruleMarked?.by);
    if (by) await kvs.set(CHOICES, { ...choices, ruleMarked: { ...choices.ruleMarked, by } });
    console.log('Personal data erased', { accounts: closed.size });
    return ids;
  }

  // Returns the accounts whose name could be read. The others keep the old name for now.
  async function refreshNames(ids) {
    const names = new Map();
    for (const id of ids) {
      try {
        names.set(id, await nameOf(id));
      } catch (error) {
        console.error('Account name not read', { status: error?.status, name: error?.name });
      }
    }
    if (names.size) await each(KINDS, (kind, row) => change(kind, row, (body) => erase(kind, body, { closed: new Map(), names, personIds: [] })));
    return [...names.keys()];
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
      let late;
      for (const [status, work] of [['closed', eraseClosed], ['updated', refreshNames]]) {
        const ids = (state.pending ?? []).filter((p) => p.status === status).map((p) => p.accountId);
        if (!ids.length) continue;
        const at = now().toISOString();
        try {
          const done = await work(ids);
          const refreshed = Object.entries(state.refreshed ?? {}).filter(([id]) => !done.includes(id));
          if (status === 'updated') refreshed.push(...done.map((id) => [id, at]));
          await save({ pending: state.pending.filter((p) => !done.includes(p.accountId)), refreshed: Object.fromEntries(refreshed) });
          if (done.length < ids.length) throw new Error(`${ids.length - done.length} account name(s) are still to be read`);
        } catch (error) {
          late ??= error;
        }
      }
      if (late) throw late;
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
    const asked = answers.filter((a) => oldest.has(a.accountId) && ['closed', 'updated'].includes(a.status)).map(({ accountId, status }) => ({ accountId, status }));
    await save({
      answered: true,
      // What was left from before stays: its account may be erased everywhere but have a file to delete.
      pending: [...(state.pending ?? []).filter((p) => !asked.some((a) => a.accountId === p.accountId)), ...asked],
      refreshed: Object.fromEntries(Object.entries(state.refreshed ?? {}).filter(([id]) => oldest.has(id))),
    });
    await finish();
  };
}
