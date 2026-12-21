import { ConflictError } from './documents.js';

// The store as one request sees it: each row and list is read once, and what the request saves is seen by the rest
// of it. Make a new one for every request. Saves still check the version, so an old read never overwrites anything.
export function remember(store) {
  const rows = new Map();
  const lists = new Map();
  const at = (kind, id) => `${kind}/${id}`;
  const keep = (map, key, read) => {
    if (!map.has(key)) {
      const reading = read();
      reading.catch(() => map.delete(key)); // a failed read may be tried again
      map.set(key, reading);
    }
    return map.get(key);
  };

  async function get(kind, id) {
    if (!rows.has(at(kind, id)) && lists.has(kind)) {
      const { items, truncated } = await lists.get(kind);
      const row = items.find((r) => r.id === id);
      if (row) return { version: row.version, body: row.body };
      if (!truncated) return null;
    }
    return keep(rows, at(kind, id), () => store.get(kind, id));
  }

  async function getMany(kind, ids) {
    const unread = [...new Set(ids)].filter((id) => !rows.has(at(kind, id)));
    if (unread.length && !lists.has(kind)) {
      const reading = store.getMany(kind, unread);
      for (const id of unread) keep(rows, at(kind, id), () => reading.then((found) => found.get(id) ?? null));
    }
    return new Map(await Promise.all(ids.map(async (id) => [id, await get(kind, id)])));
  }

  // For rows that something else has changed meanwhile.
  function forget(kind) {
    lists.delete(kind);
    for (const key of rows.keys()) if (key.startsWith(`${kind}/`)) rows.delete(key);
  }

  async function save(kind, id, body, expectedVersion) {
    const version = await store.save(kind, id, body, expectedVersion).catch((error) => {
      if (error instanceof ConflictError) forget(kind);
      throw error;
    });
    const row = { version, body: JSON.parse(JSON.stringify(body)) };
    rows.set(at(kind, id), Promise.resolve(row));
    if (lists.has(kind)) {
      const { items, truncated } = await lists.get(kind);
      const next = [...items.filter((r) => r.id !== id), { id, ...row }].sort((a, b) => (a.id < b.id ? -1 : 1));
      lists.set(kind, Promise.resolve({ items: next, truncated }));
    }
    return version;
  }

  return { get, getMany, list: (kind) => keep(lists, kind, () => store.list(kind)), save, forget };
}
