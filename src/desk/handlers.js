// The site register, shift handover and notify checklist, with the Forge clients passed in so refusals can be tested.
import { findAsset } from '../assets/index.js';
import { UserError } from '../errors.js';
import { evaluate } from '../gaps/gaps.js';
import { createIssueAccess } from '../pack/access.js';
import { ConflictError } from '../storage/documents.js';
import { localDate } from '../rules/time.js';

const REFUSED = 'You do not have permission to see this.';

export function createDeskHandlers({ api, route, store, now = () => new Date() }) {
  // Which of these work orders may this person use this way? Asked of Jira, as that person.
  async function allowed(accountId, ids, permission) {
    if (!ids.length) return new Set();
    const res = await api.asUser().requestJira(route`/rest/api/3/permissions/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ accountId, projectPermissions: [{ permissions: [permission], issues: ids.map(Number) }] }),
    });
    if (!res.ok) throw new UserError(REFUSED);
    const granted = (await res.json()).projectPermissions?.find((p) => p.permission === permission)?.issues ?? [];
    return new Set(granted.map(String));
  }

  async function read(context, permission = 'BROWSE_PROJECTS') {
    const accountId = context?.accountId;
    if (!accountId) throw new UserError(REFUSED);
    // One list that cannot be read is named on the page; the others still show.
    const unread = [];
    const list = (kind, name) => store.list(kind).catch((error) => {
      console.error('Desk list failed', { kind, name: error.name });
      unread.push(name);
      return { items: [], truncated: false };
    });
    const [packs, gaps, updates, records, register] = await Promise.all([
      // Without the work orders nothing can be checked for permission, so that failure stops the page.
      store.list('pack'), list('gap', 'gaps'), list('update', 'as-built updates'), list('evidence', 'field records'),
      store.get('register', 'main'),
    ]);
    const ids = await allowed(accountId, packs.items.map((p) => p.id), permission);
    // Anything not tied to a work order this person may use is left out.
    const keys = new Set(packs.items.filter((p) => ids.has(p.id)).map((p) => p.body.issueKey));
    const cut = [['work orders', packs], ['gaps', gaps], ['as-built updates', updates], ['field records', records]]
      .filter(([, list]) => list.truncated).map(([name]) => name);
    return { accountId, keys, cut, unread, gaps, updates, records, register: register?.body };
  }

  async function view(context) {
    const data = await read(context);
    const time = now().toISOString();
    const assets = new Map();
    const place = async (key) => {
      if (!assets.has(key)) assets.set(key, await findAsset(store, key));
      const { name, zone, building, site } = assets.get(key).asset ?? {};
      return { assetKey: key, name: name ?? null, zone: zone ?? null, building: building ?? null, site: site ?? null };
    };
    const gaps = [];
    for (const { id, body } of data.gaps.items) {
      if (body.status === 'closed' || !data.keys.has(body.workOrderKey)) continue;
      const result = evaluate(body, data.register, time);
      gaps.push({
        id, ...(await place(body.assetKey)), type: body.type, actual: body.actual, workOrderKey: body.workOrderKey,
        openedAt: body.openedAt, state: result.state, why: result.decidedBy?.text ?? null, next: result.next,
        reconfirm: body.limits.filter((l) => l.type === 'condition').map((l) => l.label),
        lastHandover: body.handovers?.at(-1) ?? null,
        unsent: (body.escalations ?? []).filter((e) => !e.notifiedAt).length,
      });
    }
    const inField = [];
    for (const { id, body } of data.records.items) {
      if (body.status === 'accepted' || !data.keys.has(id)) continue;
      inField.push({ workOrderKey: id, ...(await place(body.assetKey)), status: body.status, outcome: body.outcome });
    }
    const updates = [];
    const today = localDate(now().getTime(), 'UTC');
    for (const { body } of data.updates.items) {
      if (body.status !== 'open' || !data.keys.has(body.workOrderKey)) continue;
      updates.push({ workOrderKey: body.workOrderKey, ...(await place(body.assetKey)), title: body.title, dueDate: body.dueDate, overdue: body.dueDate < today });
    }
    // Without its site an item cannot match a site filter, so the page has to say so.
    const unplaced = [...assets].filter(([, found]) => found.state !== 'found').map(([key]) => key);
    return { gaps, inField, updates, cut: data.cut, unread: data.unread, unplaced, at: time };
  }

  return {
    async deskLoad({ context }) {
      return view(context);
    },

    // One press acknowledges the gaps the person was shown, and only those they may edit.
    async acknowledge({ payload, context }) {
      const data = await read(context, 'EDIT_ISSUES');
      if (data.unread.includes('gaps')) throw new UserError('The gaps could not be read, so nothing was acknowledged. Reload the page.');
      const shown = new Set(Array.isArray(payload?.gapIds) ? payload.gapIds : []);
      const mine = data.gaps.items.filter((g) => shown.has(g.id) && g.body.status !== 'closed' && data.keys.has(g.body.workOrderKey));
      const entry = { by: data.accountId, at: now().toISOString() };
      let failed = shown.size - mine.length;
      for (const { id, version, body } of mine) {
        try {
          await store.save('gap', id, { ...body, handovers: [...(body.handovers ?? []), entry] }, version);
        } catch (error) {
          if (!(error instanceof ConflictError)) throw error;
          failed += 1;
        }
      }
      return { ...(await view(context)), acknowledged: shown.size - failed, failed };
    },
  };
}

// The notify checklist sits on the work order panel: who has been told, and when.
export function createChecklistHandlers({ api, route, store, pack, now = () => new Date() }) {
  const authorise = createIssueAccess({ api, route });
  const rows = (doc) => pack.notify.map((name) => ({ name, ...(doc?.notified?.[name] ?? {}) }));

  return {
    async checklist({ context }) {
      const who = await authorise(context, 'BROWSE_PROJECTS');
      const doc = (await store.get('pack', who.issueId))?.body;
      return { items: rows(doc), canEdit: who.canEdit };
    },

    async tick({ payload, context }) {
      const who = await authorise(context, 'EDIT_ISSUES');
      const found = await store.get('pack', who.issueId);
      if (!found) return { error: 'Set the work order details first.' };
      if (!pack.notify.includes(payload?.name)) return { error: 'That is not on the checklist.' };
      // The first tick stands: it records when they were told.
      if (found.body.notified?.[payload.name]) return { items: rows(found.body), canEdit: true };
      const next = { ...found.body, notified: { ...found.body.notified, [payload.name]: { at: now().toISOString(), by: who.accountId } } };
      try {
        await store.save('pack', who.issueId, next, found.version);
      } catch (error) {
        if (error instanceof ConflictError) return { error: error.message };
        throw error;
      }
      return { items: rows(next), canEdit: true };
    },
  };
}
