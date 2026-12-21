import { demoId } from '../demo/register.js';
import { designId, toDesignObject } from './design.js';

const CONNECTION = 'graph:connection';
const linksKey = (id) => `graph:links:${id}`;
const issueKeyOf = (issueKey) => `graph:issue:${issueKey}`;
const BATCH = 100;
const CONNECTION_ID = /^[\x21-\x7e]{1,255}$/;

// register() returns every drawing in the stored register.
export function createConnector({ kvs, graph, register, clearing = async () => false, now = () => new Date() }) {
  const status = async () => (await kvs.get(CONNECTION)) ?? null;
  const linkedTo = async (issueKey) => (await kvs.get(issueKeyOf(issueKey))) ?? [];

  // While the demo is being cleared, nothing may put its drawings back.
  const CLEARING = { ok: false, error: 'Demo data is being cleared, so demo drawings are not written to the graph' };
  const refused = async (drawings) => drawings.some((d) => demoId(d.url)) && await clearing();

  // Associations replace the whole set on each write, so every write resends the stored links.
  async function publish(drawings) {
    const connection = await status();
    if (!connection) return { ok: false, notConnected: true, error: 'Not connected: click Connect for Catena in Atlassian Administration' };
    if (await refused(drawings)) return CLEARING;
    const time = now();
    const objects = [];
    for (const drawing of drawings) {
      const issueKeys = (await kvs.get(linksKey(designId(drawing)))) ?? [];
      objects.push(toDesignObject(drawing, { now: time, issueKeys }));
    }
    let accepted = 0;
    for (let i = 0; i < objects.length; i += BATCH) {
      const batch = objects.slice(i, i + BATCH);
      const response = await graph.setObjects({ connectionId: connection.connectionId, objects: batch });
      const rejected = response.results?.rejected ?? [];
      if (!response.success || rejected.length) {
        console.error('Design write failed', { error: response.error, rejected });
        const error = response.success ? `The graph rejected ${rejected.length} drawing(s)` : 'The graph write failed';
        return { ok: false, error, count: accepted };
      }
      accepted += batch.length;
    }
    return { ok: true, count: accepted };
  }

  // The only write that updates the count and error on the status card.
  async function publishRegister() {
    const connection = await status();
    if (!connection) return publish([]);
    let result;
    try {
      result = await publish(await register());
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

  // The caller checks that the user may edit the issue before calling this.
  // Links are stored first, so a failed graph write is repaired by the next publish.
  async function link(drawings, issueKey) {
    if (await refused(drawings)) return CLEARING;
    // shortcut: read-modify-write without a lock, use a transaction if two users can link at once
    const add = async (key, value) => kvs.set(key, [...new Set((await kvs.get(key)) ?? []).add(value)]);
    for (const drawing of drawings) {
      await add(linksKey(designId(drawing)), issueKey);
      await add(issueKeyOf(issueKey), designId(drawing));
    }
    return publish(drawings);
  }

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
      for (const issueKey of (await kvs.get(linksKey(id))) ?? []) {
        const rest = (await linkedTo(issueKey)).filter((other) => other !== id);
        if (rest.length) await kvs.set(issueKeyOf(issueKey), rest);
        else await kvs.delete(issueKeyOf(issueKey));
      }
      await kvs.delete(linksKey(id));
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

  return { status, linkedTo, publish, publishRegister, link, remove, onConnectionChange };
}
