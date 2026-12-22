// Takes the demo data out again. What an administrator or a contractor added for the site's own work is never removed.
import { findAsset, removeAsset } from '../assets/index.js';
import { designId } from '../graph/design.js';
import { parseRegister } from '../register/register.js';
import { belongs, keysOf } from '../workOrder.js';
import { DEMO_ASSETS } from './assets.js';
import { DEMO_PEOPLE, isDemoPerson } from './people.js';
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
    // Only loading the demo writes assets, so one with a demo key is demo data, whatever version of the app wrote it.
    for (const { key } of DEMO_ASSETS) {
      const { state } = await findAsset(store, key);
      if (state === 'not-connected') throw new Error('An asset could not be read');
      if (state === 'found') assets.push(key);
    }
    const drawings = register?.body.drawings ?? [];
    const own = drawings.filter((d) => !demoId(d.url));
    const ownAssets = new Set(own.flatMap((d) => d.assetKeys.map(upper)));
    // An asset the site's own drawings also list is real, whoever loaded it first.
    const demoAssets = new Set(assets.filter((key) => !ownAssets.has(key)));
    const onDemo = (key) => demoAssets.has(upper(key));

    // A work order is the site's own as soon as its pack or any of its records is about an asset that is not demo data.
    const records = ['gap', 'update', 'evidence'].flatMap((kind) => rows[kind].map((row) => ({ ...row, kind })));
    const groups = [];
    const keptPacks = [];
    const grouped = new Set();
    for (const pack of rows.pack) {
      const keys = keysOf(pack.body);
      const mine = records.filter((r) => belongs({ ...r.body, workOrderKey: r.body.workOrderKey ?? r.id }, pack.id, keys));
      mine.forEach((r) => grouped.add(r));
      if (onDemo(pack.body.details?.assetKey) && mine.every((r) => onDemo(r.body.assetKey))) {
        groups.push({ workOrder: pack.body.issueKey, rows: [{ ...pack, kind: 'pack' }, ...mine] });
      } else keptPacks.push({ pack, mine });
    }
    const loose = records.filter((r) => !grouped.has(r));
    for (const r of loose.filter((x) => onDemo(x.body.assetKey))) groups.push({ workOrder: r.body.workOrderKey ?? r.id, rows: [r] });

    const keptRecords = [...keptPacks.flatMap((k) => k.mine), ...loose.filter((r) => !onDemo(r.body.assetKey))];
    const names = (person) => keptPacks.some(({ pack }) => pack.body.details?.people?.includes(person.id))
      || keptRecords.some((r) => r.body.people?.some((p) => p.personId === person.id || (person.accountId && p.id === person.accountId)));
    const demoPeople = (people?.body.people ?? []).filter(isDemoPerson);
    const mixed = keptPacks.filter(({ pack, mine }) => DEMO_ASSETS.some((a) => [pack.body.details, ...mine.map((r) => r.body)]
      .some((body) => upper(body?.assetKey) === a.key)) || demoPeople.some((p) => pack.body.details?.people?.includes(p.id)));

    return {
      register, people, own, groups, mixed,
      // Held by a run that stopped, but the site's own by now.
      stuck: [...keptPacks.map(({ pack }) => ({ ...pack, kind: 'pack' })), ...keptRecords].filter((r) => r.version < 0),
      demo: drawings.filter((d) => demoId(d.url)),
      editedPeople: (people?.body.people ?? []).filter((p) => DEMO_PEOPLE.some((d) => d.id === p.id) && !isDemoPerson(p)),
      namedPeople: demoPeople.filter(names),
      freePeople: demoPeople.filter((p) => !names(p)),
      sharedAssets: assets.filter((key) => ownAssets.has(key)),
      freeAssets: [...demoAssets],
    };
  }

  // Holding every record of the work order first stops anyone from changing it, or adding a file, while it goes.
  // If one was changed since it was read, the work order is left as it is and looked at again.
  async function holdGroup(rows) {
    const held = [];
    try {
      for (const row of rows) held.push(row.version < 0 ? row : { ...row, version: await store.hold(row.kind, row.id, row.version) });
      return held;
    } catch (error) {
      await release(held);
      throw error;
    }
  }

  async function release(rows) {
    for (const row of rows) await store.hold(row.kind, row.id, row.version);
  }

  // Files and drafts go before the record that names them, so a failure here can be tried again.
  async function removeRecord(row, removed) {
    if (row.kind === 'evidence') {
      const files = new Set([...(row.body.files ?? []), ...(row.body.toDelete ?? []), ...Object.values(row.body.claims ?? {}).map((c) => c.objectKey).filter(Boolean)]);
      for (const key of files) await fos.delete(key);
      for (const person of row.body.people ?? []) await kvs.delete(`draft:${row.id}:${person.id}`);
      removed.files += files.size;
      if (row.body.filesUnlisted || (row.body.grants ?? 0) > files.size || (!row.body.files && row.body.tag)) removed.unlisted += 1;
    }
    await store.remove(row.kind, row.id, row.version);
    removed[row.kind] += 1;
  }

  const preview = async () => [...new Set((await plan()).groups.map((g) => g.workOrder))].sort();

  // Only work orders the administrator saw before confirming are removed.
  async function clear(confirmed) {
    const agreed = new Set(confirmed);
    const removed = { drawings: 0, assets: 0, people: 0, pack: 0, gap: 0, update: 0, evidence: 0, files: 0, unlisted: 0 };
    const first = await plan();

    // The graph goes first. If it refuses, the register still knows which drawings to take out next time.
    // A drawing of the site's own can have the same number and revision, and with that the same place in the graph.
    const ownIds = new Set(first.own.map(designId));
    const inGraph = new Map([...DEMO_DRAWINGS, ...first.demo].map((d) => [designId(d), d]).filter(([id]) => !ownIds.has(id)));
    const takeOut = () => connector.remove([...inGraph.values()]);
    const graph = await takeOut();
    if (!graph.ok) return { ok: false, removed, notes: [], left: [`${graph.error}. Nothing was cleared.`] };

    if (first.demo.length) {
      await store.save('register', 'main', { ...first.register.body, drawings: first.own }, first.register.version);
      removed.drawings = first.demo.length;
    }
    await release(first.stuck);
    for (const { workOrder, rows } of first.groups) {
      if (!agreed.has(workOrder)) continue;
      try {
        const held = await holdGroup(rows);
        // The pack goes last: until then it ties the records to their work order.
        for (const row of held.reverse()) await removeRecord(row, removed);
      } catch (error) {
        console.error('Demo work order not removed', { name: error.name });
      }
    }

    // Read again: this finds what failed and what was added meanwhile. People and assets go only when
    // nothing is left: a work order that stayed may name them, and the assets mark the rest as demo.
    const after = await plan();
    const left = [];
    // A panel opened before the register was saved can have written the drawings again.
    if (!(await takeOut()).ok) left.push('The graph did not confirm that the demo drawings are gone.');
    if (after.demo.length) left.push(`${after.demo.length} demo drawing(s) are still there.`);
    const late = after.groups.filter((g) => !agreed.has(g.workOrder));
    if (after.groups.length) left.push(`Work orders on demo assets with records still there: ${listed([...new Set(after.groups.map((g) => g.workOrder))])}.`);
    if (late.length) left.push('Some of them were not on the list you confirmed.');
    if (!left.length && after.freePeople.length) {
      const people = after.people.body.people.filter((p) => !after.freePeople.includes(p));
      await store.save('people', 'main', { ...after.people.body, people }, after.people.version);
      removed.people = after.freePeople.length;
    }
    if (!left.length) for (const key of after.freeAssets) if (await removeAsset(store, key)) removed.assets += 1;
    await resetClock();

    const notes = [];
    if (!graph.connected) notes.push('The graph is not connected, so there was nothing to remove from it.');
    // Writes the remaining drawings again, so the number shown for the graph is right.
    else if (first.demo.length) {
      const published = await connector.publishRegister();
      if (!published.ok) notes.push('Your own drawings could not be written to the graph again. Use "Write to graph".');
    }
    if (after.stuck.length) await release(after.stuck);
    if (after.mixed.length) {
      notes.push(`Kept because they are your own work, although they used demo data: ${listed(after.mixed.map(({ pack }) => pack.body.issueKey))}.`);
    }
    if (after.sharedAssets.length) notes.push(`Kept because your own drawings list them: ${listed(after.sharedAssets)}.`);
    if (after.namedPeople.length) notes.push(`Kept because your own work orders name them: ${listed(after.namedPeople.map((p) => p.name))}.`);
    if (after.editedPeople.length) notes.push(`Kept because someone changed them after the demo was loaded: ${listed(after.editedPeople.map((p) => p.name))}.`);
    const replaced = after.own.filter((d) => first.demo.some((x) => x.status === 'issued' && upper(x.number) === upper(d.number))
      && !after.own.some((x) => x.status === 'issued' && upper(x.number) === upper(d.number)));
    if (replaced.length) {
      notes.push(`A demo revision had replaced your own drawing: ${listed([...new Set(replaced.map((d) => d.number))])}. Upload it again to make it current.`);
    }
    if (removed.unlisted) notes.push('Files uploaded with an earlier version but never submitted could not be found, so some may still be stored.');
    return { ok: !left.length, removed, notes, left };
  }

  return { clear, preview };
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

  async function start(workOrders) {
    const job = await status();
    if (job.state === 'running') return job;
    const next = { state: 'running', startedAt: now(), workOrders };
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
      const result = await clear(job.workOrders);
      end = { state: result.ok ? 'done' : 'failed', result };
    } catch (error) {
      console.error('Clearing demo data failed', { name: error.name });
      end = { state: 'failed', error: 'Clearing stopped before it finished. Some demo data may be left. Run it again.' };
    }
    await kvs.set(KEY, { ...job, ...end });
  }

  return { status, start, run };
}
