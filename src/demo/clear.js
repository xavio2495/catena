// Takes the demo data out again. What an administrator or a contractor added for the site's own work is never removed.
import { holdsAsset, removeAsset } from '../assets/index.js';
import { designId } from '../graph/design.js';
import { parseRegister } from '../register/register.js';
import { belongs, keysOf } from '../workOrder.js';
import { DEMO_ASSETS } from './assets.js';
import { isDemoPerson } from './people.js';
import { demoId, DEMO_REGISTER, DEMO_REV_D, demoRevE } from './register.js';

const KINDS = ['pack', 'gap', 'update', 'evidence'];
// Every drawing the demo can write, whether or not the register still holds it: the graph may have one the register lost.
const LAST_DAY = '2026-12-31';
const DEMO_DRAWINGS = [DEMO_REGISTER, DEMO_REV_D, demoRevE(LAST_DAY)].flatMap((csv) => parseRegister(csv, LAST_DAY).drawings);
const upper = (value) => String(value ?? '').toUpperCase();
const listed = (keys) => `${keys.slice(0, 10).join(', ')}${keys.length > 10 ? ` and ${keys.length - 10} more` : ''}`;

export function createClear({ store, connector, fos, kvs, resetClock }) {
  // What is demo data and what is not, worked out from what is stored now.
  async function plan() {
    const register = await store.get('register', 'main');
    const people = await store.get('people', 'main');
    const rows = {};
    for (const kind of KINDS) {
      const { items, truncated } = await store.list(kind);
      // A record that was not read could be the site's own, so nothing is guessed.
      if (truncated) throw new Error(`The ${kind} list was cut short`);
      rows[kind] = items;
    }
    const assets = [];
    for (const asset of DEMO_ASSETS) if (await holdsAsset(store, asset)) assets.push(asset);
    const drawings = register?.body.drawings ?? [];
    const own = drawings.filter((d) => !demoId(d.url));
    const ownAssets = new Set(own.flatMap((d) => d.assetKeys.map(upper)));
    // An asset the site's own drawings also list is real, whoever loaded it first.
    const demoAssets = new Set(assets.map((a) => a.key).filter((key) => !ownAssets.has(key)));
    const onDemo = (key) => demoAssets.has(upper(key));

    // A work order is the site's own as soon as its pack or any of its records is about an asset that is not demo data.
    const records = ['gap', 'update', 'evidence'].flatMap((kind) => rows[kind].map((row) => ({ ...row, kind })));
    const remove = [];
    const keptPacks = [];
    const grouped = new Set();
    for (const pack of rows.pack) {
      const keys = keysOf(pack.body);
      const mine = records.filter((r) => belongs({ ...r.body, workOrderKey: r.body.workOrderKey ?? r.id }, pack.id, keys));
      mine.forEach((r) => grouped.add(r));
      if (onDemo(pack.body.details?.assetKey) && mine.every((r) => onDemo(r.body.assetKey))) {
        // The pack goes last: until then it ties the records to their work order.
        remove.push(...mine, { ...pack, kind: 'pack' });
      } else keptPacks.push({ pack, mine });
    }
    const loose = records.filter((r) => !grouped.has(r));
    remove.push(...loose.filter((r) => onDemo(r.body.assetKey)));

    const keptRecords = [...keptPacks.flatMap((k) => k.mine), ...loose.filter((r) => !onDemo(r.body.assetKey))];
    const names = (person) => keptPacks.some(({ pack }) => pack.body.details?.people?.includes(person.id))
      || keptRecords.some((r) => r.body.people?.some((p) => p.personId === person.id || (person.accountId && p.id === person.accountId)));
    const demoPeople = (people?.body.people ?? []).filter(isDemoPerson);
    const mixed = keptPacks.filter(({ pack, mine }) => DEMO_ASSETS.some((a) => [pack.body.details, ...mine.map((r) => r.body)]
      .some((body) => upper(body?.assetKey) === a.key)) || demoPeople.some((p) => pack.body.details?.people?.includes(p.id)));

    return {
      register, people, own, remove, mixed,
      demo: drawings.filter((d) => demoId(d.url)),
      namedPeople: demoPeople.filter(names),
      freePeople: demoPeople.filter((p) => !names(p)),
      sharedAssets: assets.filter((a) => ownAssets.has(a.key)),
      freeAssets: assets.filter((a) => demoAssets.has(a.key)),
    };
  }

  // Files and drafts go before the record that names them, so a failure here can be tried again.
  async function removeRecord(row, removed) {
    if (row.kind === 'evidence') {
      const files = new Set([...(row.body.files ?? []), ...Object.values(row.body.claims ?? {}).map((c) => c.objectKey).filter(Boolean)]);
      for (const key of files) await fos.delete(key);
      for (const person of row.body.people ?? []) await kvs.delete(`draft:${row.id}:${person.id}`);
      removed.files += files.size;
      // Records from before uploads were listed name only the files that were submitted.
      if (!row.body.files && row.body.tag) removed.unlisted += 1;
    }
    await store.remove(row.kind, row.id, row.version);
    removed[row.kind] += 1;
  }

  return async function clear() {
    const removed = { drawings: 0, assets: 0, people: 0, pack: 0, gap: 0, update: 0, evidence: 0, files: 0, unlisted: 0 };
    const first = await plan();

    // The graph goes first. If it refuses, the register still knows which drawings to take out next time.
    // A drawing of the site's own can have the same number and revision, and with that the same place in the graph.
    const ownIds = new Set(first.own.map(designId));
    const inGraph = new Map([...DEMO_DRAWINGS, ...first.demo].map((d) => [designId(d), d]).filter(([id]) => !ownIds.has(id)));
    const graph = await connector.remove([...inGraph.values()]);
    if (!graph.ok) return { ok: false, removed, notes: [], left: [`${graph.error}. Nothing was cleared.`] };

    if (first.demo.length) {
      await store.save('register', 'main', { ...first.register.body, drawings: first.own }, first.register.version);
      removed.drawings = first.demo.length;
    }
    for (const row of first.remove) {
      try {
        await removeRecord(row, removed);
      } catch (error) {
        console.error('Demo record not removed', { kind: row.kind, name: error.name });
      }
    }

    // Read again: this finds what failed and what was added meanwhile. Assets go last, because they mark the rest as demo.
    const after = await plan();
    const left = [];
    if (after.demo.length) left.push(`${after.demo.length} demo drawing(s) are still there.`);
    if (after.remove.length) left.push(`${after.remove.length} record(s) of work orders on demo assets are still there.`);
    if (after.freePeople.length) {
      const people = after.people.body.people.filter((p) => !after.freePeople.includes(p));
      await store.save('people', 'main', { ...after.people.body, people }, after.people.version);
      removed.people = after.freePeople.length;
    }
    if (!left.length) for (const asset of after.freeAssets) if (await removeAsset(store, asset)) removed.assets += 1;
    await resetClock();

    const notes = [];
    if (!graph.connected) notes.push('The graph is not connected, so there was nothing to remove from it.');
    // Writes the remaining drawings again, so the number shown for the graph is right.
    else if (first.demo.length) {
      const published = await connector.publishRegister();
      if (!published.ok) notes.push('Your own drawings could not be written to the graph again. Use "Write to graph".');
    }
    if (after.mixed.length) {
      notes.push(`Kept because they are your own work, although they used demo data: ${listed(after.mixed.map(({ pack }) => pack.body.issueKey))}.`);
    }
    if (after.sharedAssets.length) notes.push(`Kept because your own drawings list them: ${listed(after.sharedAssets.map((a) => a.key))}.`);
    if (after.namedPeople.length) notes.push(`Kept because your own work orders name them: ${listed(after.namedPeople.map((p) => p.name))}.`);
    const replaced = after.own.filter((d) => first.demo.some((x) => x.status === 'issued' && upper(x.number) === upper(d.number))
      && !after.own.some((x) => x.status === 'issued' && upper(x.number) === upper(d.number)));
    if (replaced.length) {
      notes.push(`A demo revision had replaced your own drawing: ${listed([...new Set(replaced.map((d) => d.number))])}. Upload it again to make it current.`);
    }
    if (removed.unlisted) notes.push('Files uploaded with an earlier version but never submitted could not be found, so some may still be stored.');
    return { ok: !left.length, removed, notes, left };
  };
}

const KEY = 'demo-clear';
const QUEUE_LIMIT_MS = 16 * 60_000; // the queue function may run for 15 minutes

// Clearing can take longer than a screen may wait, so it runs from a queue and leaves its result here.
export function createClearJob({ kvs, queue, clear, now = Date.now }) {
  async function status() {
    const job = (await kvs.get(KEY)) ?? { state: 'none' };
    if (job.state === 'running' && now() - job.startedAt > QUEUE_LIMIT_MS) {
      return { ...job, state: 'failed', error: 'Clearing stopped before it finished. Run it again.' };
    }
    return job;
  }

  async function start() {
    const job = await status();
    if (job.state === 'running') return job;
    const next = { state: 'running', startedAt: now() };
    await kvs.set(KEY, next);
    try {
      await queue.push({ body: { startedAt: next.startedAt } });
    } catch (error) {
      console.error('Clearing could not be queued', { name: error.name });
      const failed = { ...next, state: 'failed', error: 'Clearing could not be started. Nothing was removed.' };
      await kvs.set(KEY, failed);
      return failed;
    }
    return next;
  }

  // A failure is stored, not thrown: the administrator decides whether to run it again.
  async function run(event) {
    const job = await status();
    if (job.state !== 'running' || job.startedAt !== event?.body?.startedAt) return;
    let end;
    try {
      const result = await clear();
      end = { state: result.ok ? 'done' : 'failed', result };
    } catch (error) {
      console.error('Clearing demo data failed', { name: error.name });
      end = { state: 'failed', error: 'Clearing stopped before it finished. Some demo data may be left. Run it again.' };
    }
    await kvs.set(KEY, { ...job, ...end });
  }

  return { status, start, run };
}
