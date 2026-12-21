import { belongs, keysOf } from '../workOrder.js';

// A tag stays live while anything is still open: a gap on the asset, or an update this work order owes.
export async function retireTag(store, recordId) {
  const found = await store.get('evidence', recordId);
  const record = found?.body;
  if (record?.status !== 'accepted' || !record.tag || record.retired.includes(record.tag.nonce)) return false;
  const [gaps, updates] = await Promise.all([store.list('gap'), store.list('update')]);
  // An item that was not listed might still be open, so the tag stays live.
  if (gaps.truncated || updates.truncated) return false;
  const openGap = gaps.items.some((g) => g.body.status !== 'closed' && g.body.assetKey === record.assetKey);
  const pack = record.issueId
    ? { id: record.issueId, body: (await store.get('pack', record.issueId))?.body }
    : (await store.list('pack')).items.find((p) => keysOf(p.body).includes(recordId));
  const keys = keysOf(pack?.body, recordId);
  const owed = updates.items.some((u) => u.body.status === 'open' && belongs(u.body, pack?.id, keys));
  if (openGap || owed) return false;
  await store.save('evidence', recordId, { ...record, retired: [...record.retired, record.tag.nonce] }, found.version);
  return true;
}
