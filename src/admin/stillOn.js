import { designId } from '../graph/design.js';
import { nameOrders } from '../pack/sharedOrders.js';
import { enabledIds } from '../projects.js';

// The open work orders whose pack still holds a revision that was just superseded, as far as this person sees them in
// Jira. client is the person's own. The new register is saved by now, so a failure is an answer, never an error.
export async function readStillOn({ client, route, store, superseded }) {
  try {
    const old = new Set(superseded.map(designId));
    const [packs, enabled] = await Promise.all([store.list('pack'), enabledIds(store)]);
    const byKey = new Map();
    for (const { id, body } of packs.items) {
      const on = Object.entries(body.drawings ?? {}).map(([number, revision]) => ({ number, revision })).filter((d) => old.has(designId(d)));
      if (on.length) byKey.set(id, on);
    }
    const { items, partial } = await nameOrders({ client, route, enabled, graph: { items: [] }, stored: { byKey, partial: packs.truncated } });
    const orders = new Map();
    for (const { key, stored } of items) for (const d of stored) orders.set(designId(d), [...(orders.get(designId(d)) ?? []), key]);
    const groups = superseded.map((d) => ({ number: d.number, revision: d.revision, keys: orders.get(designId(d)) ?? [] })).filter((g) => g.keys.length);
    return { groups, partial, failed: false };
  } catch (error) {
    console.error('Work orders on the old revision not read', { name: error.name });
    return { groups: [], partial: false, failed: true };
  }
}
