import { designId, toDesignObject } from './design.js';

const CONNECTION = 'graph:connection';
const linksKey = (id) => `graph:links:${id}`;
const BATCH = 100;
const CONNECTION_ID = /^[\x21-\x7e]{1,255}$/;

export function createConnector({ kvs, graph, now = () => new Date() }) {
  const status = async () => (await kvs.get(CONNECTION)) ?? null;

  // Associations replace the whole set on each write, so every write resends the stored links.
  async function publish(drawings) {
    const connection = await status();
    if (!connection) return { ok: false, error: 'Not connected: click Connect for Catena in Atlassian Administration' };
    const time = now();
    const objects = [];
    for (const drawing of drawings) {
      const issueKeys = (await kvs.get(linksKey(designId(drawing)))) ?? [];
      objects.push(toDesignObject(drawing, { now: time, issueKeys }));
    }
    let accepted = 0;
    let failure;
    for (let i = 0; i < objects.length && !failure; i += BATCH) {
      const batch = objects.slice(i, i + BATCH);
      const response = await graph.setObjects({ connectionId: connection.connectionId, objects: batch });
      const rejected = response.results?.rejected ?? [];
      if (!response.success || rejected.length) {
        console.error('Design write failed', { error: response.error, rejected });
        failure = response.success ? `The graph rejected ${rejected.length} drawing(s)` : 'The graph write failed';
      } else {
        accepted += batch.length;
      }
    }
    await kvs.set(CONNECTION, {
      ...connection,
      lastSyncAt: time.toISOString(),
      count: accepted,
      error: failure ?? null,
    });
    return failure ? { ok: false, error: failure } : { ok: true, count: accepted };
  }

  // The caller checks that the user may edit the issue before calling this.
  async function link(drawing, issueKey) {
    const key = linksKey(designId(drawing));
    // shortcut: read-modify-write without a lock, use a transaction if two users can link one drawing at once
    const keys = new Set((await kvs.get(key)) ?? []);
    await kvs.set(key, [...keys.add(issueKey)]);
    return publish([drawing]);
  }

  async function onConnectionChange(request, drawings) {
    const { action, connectionId } = request ?? {};
    if (!['CREATED', 'UPDATED', 'DELETED'].includes(action) || !CONNECTION_ID.test(connectionId ?? '')) {
      return { success: false, message: 'Unknown connection event' };
    }
    if (action === 'DELETED') {
      if ((await status())?.connectionId === connectionId) await kvs.delete(CONNECTION);
      return { success: true };
    }
    await kvs.set(CONNECTION, { connectionId, connectedAt: now().toISOString() });
    const result = await publish(drawings);
    return result.ok ? { success: true } : { success: false, message: result.error };
  }

  return { status, publish, link, onConnectionChange };
}
