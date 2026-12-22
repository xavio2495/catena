import { MAX_BYTES } from '../storage/documents.js';
import { applyRegister, parseRegister } from './register.js';
import { closeAsBuilt } from '../updates/asBuilt.js';

// The caller must already have checked that this user may load the register.
// If closing an item fails after the register is saved, loading the same file again finishes the job.
export async function loadRegister(store, text, today) {
  const parsed = parseRegister(text, today);
  if (parsed.errors.length) return { loaded: 0, superseded: [], closed: [], errors: parsed.errors };

  const stored = await store.get('register', 'main');
  const { drawings, superseded, errors } = applyRegister(stored?.body.drawings ?? [], parsed.drawings);
  if (errors.length) return { loaded: 0, superseded: [], closed: [], errors };
  const register = { drawings, loadedOn: today };
  // shortcut: the register is one stored record; give each revision its own row when a site needs more.
  const size = Buffer.byteLength(JSON.stringify(register));
  if (size > MAX_BYTES) {
    const tooLarge = `The register would hold ${drawings.length} revisions, counting superseded ones, and take ${Math.ceil(size / 1000)} KB. `
      + `Catena can store ${MAX_BYTES / 1000} KB, about 3,000 revisions.`;
    return { loaded: 0, superseded: [], closed: [], errors: [tooLarge] };
  }
  // Read before the register is saved, so a list that cannot be read stops the load instead of leaving it half done.
  const updates = await store.list('update');
  if (updates.truncated) throw new Error('Too many as-built items to check');
  await store.save('register', 'main', register, stored?.version ?? 0);

  const after = closeAsBuilt(updates.items.map((u) => u.body), drawings);
  const closed = [];
  for (const [i, update] of updates.items.entries()) {
    if (after[i] === update.body) continue;
    await store.save('update', update.id, after[i], update.version);
    closed.push({ id: update.id, title: after[i].title, by: after[i].closedBy });
  }
  // Every replaced revision of the drawings in this file, also one that was replaced earlier or came in as superseded.
  const numbers = new Set(parsed.drawings.map((d) => d.number.toUpperCase()));
  const replaced = drawings.filter((d) => d.status === 'superseded' && numbers.has(d.number.toUpperCase()))
    .map(({ number, revision }) => ({ number, revision }));
  return { loaded: parsed.drawings.length, superseded, replaced, closed, errors: [] };
}
