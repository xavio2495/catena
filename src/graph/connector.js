import { createHash } from 'node:crypto';
import { demoId } from '../demo/register.js';
import { ConflictError } from '../storage/documents.js';
import { currentRevisions, designId, numberOf, toDesignObject } from './design.js';

const CONNECTION = 'graph:connection';
// Two kinds of list: the work orders on a drawing, and the drawings of a work order.
const linksKey = (id) => `graph:links:${id}`;
const issueKeyOf = (issueKey) => `graph:issue:${issueKey}`;
// The hash of what the last successful write for a work order put in the graph.
const writtenKey = (issueKey) => `graph:written:${issueKey}`;
const BATCH = 100;
const KVS_BATCH = 25;
const ATTEMPTS = 10;
// A drawing id can be too long for a row, and its capitals matter, which not every database compares.
const rowId = (key) => createHash('sha256').update(key).digest('hex');
const UNSET = ['KEY_NOT_FOUND', 'NOT_FOUND'];
const CONNECTION_ID = /^[\x21-\x7e]{1,255}$/;

// register() returns every drawing in the stored register.
export function createConnector({ kvs, store, graph, register, clearing = async () => false, now = () => new Date() }) {
  const status = async () => (await kvs.get(CONNECTION)) ?? null;
  const linkedTo = async (issueKey) => (await readList(issueKeyOf(issueKey))).list;

  // The keys of the work orders linked to each drawing id, as Catena stored them. Works without a connection.
  const linksOf = async (ids) => {
    const links = await readLists(ids.map(linksKey));
    return new Map(ids.map((id) => [id, links.get(linksKey(id)).list]));
  };

  // While the demo is being cleared, nothing may put its drawings back.
  const CLEARING = { ok: false, error: 'Demo data is being cleared, so demo drawings are not written to the graph' };
  const refused = async (drawings) => drawings.some((d) => demoId(d.url)) && await clearing();

  // Values by key, 25 to a call. A key that was never set is left out. One that could not be read is read again
  // by itself: taken for unset, its drawing would lose its links in the graph.
  async function readAll(keys) {
    const all = [...new Set(keys)];
    const values = new Map();
    for (let i = 0; i < all.length; i += KVS_BATCH) {
      const { successfulKeys = [], failedKeys = [] } = await kvs.batchGet(all.slice(i, i + KVS_BATCH).map((key) => ({ key })));
      for (const { key, value } of successfulKeys) values.set(key, value);
      const unset = new Set(failedKeys.filter((f) => UNSET.includes(f.error?.code)).map((f) => f.key));
      for (const key of all.slice(i, i + KVS_BATCH)) {
        if (values.has(key) || unset.has(key)) continue;
        const value = await kvs.get(key);
        if (value !== undefined) values.set(key, value);
      }
    }
    return values;
  }

  // A list lives in the database, where a save fails if someone else changed it since it was read. One that has not
  // been changed since an earlier version of the app wrote it is still in key-value storage, and has version 0.
  async function readLists(keys) {
    const rows = await store.getMany('link', keys.map(rowId));
    const older = await readAll(keys.filter((key) => !rows.has(rowId(key))));
    return new Map(keys.map((key) => {
      const row = rows.get(rowId(key));
      return [key, row ? { version: row.version, list: row.body.list } : { version: 0, list: older.get(key) ?? [] }];
    }));
  }
  const readList = async (key) => (await readLists([key])).get(key);

  // edit only adds or only takes away. An empty list stays as a row, or the older one would come back.
  async function change(key, edit, read) {
    for (let attempt = 1; ; attempt += 1) {
      const { version, list } = read ?? await readList(key);
      const next = edit(list);
      if (next.length === list.length) return { version, list };
      try {
        return { version: await store.save('link', rowId(key), { list: next }, version), list: next };
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt === ATTEMPTS) throw error;
        read = null;
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * attempt));
      }
    }
  }
  const without = (gone) => (list) => list.filter((x) => !gone.includes(x));

  // Removes both forms, the older one first. False if someone changed the list since it was read.
  async function drop(key, version) {
    await kvs.delete(key);
    if (!version) return true;
    try {
      await store.remove('link', rowId(key), version);
      return true;
    } catch (error) {
      if (error instanceof ConflictError) return false;
      throw error;
    }
  }

  // Associations replace the whole set on each write, so every write resends the stored links.
  // registered is the whole register, for a caller that has just read it.
  async function publish(drawings, registered, unlinked = false) {
    const connection = await status();
    if (!connection) return { ok: false, notConnected: true, error: 'Not connected: click Connect for Catena in Atlassian Administration' };
    if (await refused(drawings)) return CLEARING;
    const time = now();
    const current = currentRevisions(registered ?? await register());
    const links = await linksOf(drawings.map(designId));
    const objects = drawings.map((d) => toDesignObject(d, { now: time, current, issueKeys: links.get(designId(d)), unlinked }));
    let accepted = 0;
    let failed = false;
    for (let i = 0; i < objects.length; i += BATCH) {
      const batch = objects.slice(i, i + BATCH);
      const response = await graph.setObjects({ connectionId: connection.connectionId, objects: batch })
        .catch((error) => ({ success: false, error: error.name }));
      const rejected = response.results?.rejected ?? [];
      if (response.success) accepted += batch.length - rejected.length;
      else failed = true;
      if (!response.success || rejected.length) console.error('Design write failed', { error: response.error, rejected });
    }
    if (accepted === objects.length) return { ok: true, count: accepted };
    const error = failed ? 'The graph write failed' : `The graph rejected ${objects.length - accepted} drawing(s)`;
    return { ok: false, error, count: accepted };
  }

  // The only write that updates the count and error on the status card.
  async function publishRegister() {
    const connection = await status();
    if (!connection) return publish([]);
    // Stays if the run is cut off, so the card does not show an old success.
    await kvs.set(CONNECTION, { ...connection, error: 'The last publish did not finish' });
    let result;
    try {
      const all = await register();
      result = await publish(all, all);
    } catch (error) {
      console.error('Register publish failed', { name: error.name });
      result = { ok: false, error: 'The register could not be published' };
    }
    await kvs.set(CONNECTION, {
      ...connection,
      lastSyncAt: now().toISOString(),
      count: result.count ?? 0,
      error: result.error ?? null,
    });
    return result;
  }

  // Takes a work order off drawings that left its pack. Its own list goes last: until then the next link does this again.
  async function unlink(ids, issueKey, all) {
    for (const id of ids) await change(linksKey(id), without([issueKey]));
    const result = await publish(all.filter((d) => ids.includes(designId(d))), all, true);
    // Without a connection the graph holds nothing of ours.
    if (!result.ok && !result.notConnected) return result;
    await change(issueKeyOf(issueKey), without(ids));
    return { ok: true };
  }

  // The caller checks that the user may edit the issue before calling this.
  // Links are stored first, so a failed graph write is repaired by the next publish.
  // numbers is every drawing number in the pack, also of one the register no longer has. An earlier revision of such a
  // number stays linked: its crew has to be found. A number that is not in the pack any more loses all its revisions.
  async function link(drawings, issueKey, { registered, numbers = drawings.map((d) => d.number) } = {}) {
    const ids = [...new Set(drawings.map(designId))];
    const [clearingNow, stored, lists] = await Promise.all([
      refused(drawings), readAll([CONNECTION, writtenKey(issueKey)]), readLists([issueKeyOf(issueKey), ...ids.map(linksKey)]),
    ]);
    if (clearingNow) return CLEARING;
    const all = registered ?? await register();
    const inPack = new Set(numbers.map((number) => number.toUpperCase()));
    const left = lists.get(issueKeyOf(issueKey)).list.filter((id) => !inPack.has(numberOf(id)));
    if (await refused(all.filter((d) => left.includes(designId(d))))) return CLEARING;
    const add = async (key, values) => (await change(key, (list) => [...new Set([...list, ...values])], lists.get(key))).list;
    // Its own list first, so a link that is only half made can still be taken away.
    if (ids.length) await add(issueKeyOf(issueKey), ids);
    const links = new Map();
    for (const id of ids) links.set(id, await add(linksKey(id), [issueKey]));
    // Every register publish changes the connection record, so the hash never outlives what another write replaced.
    const connection = stored.get(CONNECTION);
    const current = currentRevisions(all);
    const objects = drawings.map((d) => toDesignObject(d, { now: new Date(0), current, issueKeys: links.get(designId(d)) }));
    const hash = createHash('sha256').update(JSON.stringify([connection, objects])).digest('hex');
    let result = { ok: true, count: drawings.length };
    if (!connection || stored.get(writtenKey(issueKey)) !== hash) {
      result = await publish(drawings, all);
      if (result.ok) await kvs.set(writtenKey(issueKey), hash);
    }
    const freed = left.length ? await unlink(left, issueKey, all) : result;
    return result.ok && !freed.ok ? freed : result;
  }

  const writeAgain = (issueKey) => kvs.delete(writtenKey(issueKey));

  // Takes drawings out of the graph, then forgets their links. Without a connection the graph holds nothing of ours:
  // Atlassian removes it when an administrator disconnects.
  async function remove(drawings) {
    const connection = await status();
    const ids = drawings.map(designId);
    if (connection) {
      for (let i = 0; i < ids.length; i += BATCH) {
        const response = await graph.deleteObjectsByExternalId({
          connectionId: connection.connectionId, objectType: 'atlassian:design', externalIds: ids.slice(i, i + BATCH),
        });
        if (!response.success) {
          console.error('Design delete failed', { error: response.error });
          return { ok: false, error: 'The graph did not remove the drawings' };
        }
      }
    }
    for (const id of ids) {
      for (let attempt = 1; ; attempt += 1) {
        const { version, list } = await readList(linksKey(id));
        for (const issueKey of list) {
          const own = await change(issueKeyOf(issueKey), without([id]));
          if (!own.list.length) await drop(issueKeyOf(issueKey), own.version);
          await writeAgain(issueKey);
        }
        if (await drop(linksKey(id), version)) break;
        if (attempt === ATTEMPTS) throw new ConflictError();
      }
    }
    return { ok: true, connected: Boolean(connection) };
  }

  async function onConnectionChange(request) {
    const { action, connectionId } = request ?? {};
    if (!['CREATED', 'UPDATED', 'DELETED'].includes(action) || !CONNECTION_ID.test(connectionId ?? '')) {
      return { success: false, message: 'Unknown connection event' };
    }
    if (action === 'DELETED') {
      if ((await status())?.connectionId === connectionId) await kvs.delete(CONNECTION);
      return { success: true };
    }
    await kvs.set(CONNECTION, { connectionId, connectedAt: now().toISOString() });
    const result = await publishRegister();
    return result.ok ? { success: true } : { success: false, message: result.error };
  }

  return { status, linkedTo, linksOf, publish, publishRegister, link, writeAgain, remove, onConnectionChange };
}
