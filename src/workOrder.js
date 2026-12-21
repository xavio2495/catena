// A work order's key changes when it moves to another project; its issue id never does.
// Rows saved before ids were stored hold only a key, so the pack, stored by id, remembers every key it has had.
export const keysOf = (pack, key) => [...new Set([key, pack?.issueKey, ...(pack?.formerKeys ?? [])].filter(Boolean))];

export const belongs = (row, issueId, keys) =>
  (row.issueId && issueId ? row.issueId === issueId : keys.includes(row.workOrderKey));

// A field record is stored under the key the work order had when it was opened. id is that key.
export async function findRecord(store, issueId, key) {
  const pack = (await store.get('pack', issueId))?.body;
  for (const id of keysOf(pack, key)) {
    const found = await store.get('evidence', id);
    if (found && (!found.body.issueId || found.body.issueId === issueId)) return { ...found, id };
  }
  return null;
}
