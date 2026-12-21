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
  await store.save('register', 'main', { drawings, loadedOn: today }, stored?.version ?? 0);

  const updates = await store.list('update');
  if (updates.truncated) throw new Error('Too many as-built items to check');
  const after = closeAsBuilt(updates.items.map((u) => u.body), drawings);
  const closed = [];
  for (const [i, update] of updates.items.entries()) {
    if (after[i] === update.body) continue;
    await store.save('update', update.id, after[i], update.version);
    closed.push({ id: update.id, title: after[i].title, by: after[i].closedBy });
  }
  return { loaded: parsed.drawings.length, superseded, closed, errors: [] };
}
