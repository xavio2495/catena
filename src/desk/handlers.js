// The site register, shift handover and notify checklist, with the Forge clients passed in so refusals can be tested.
import { findAsset } from '../assets/index.js';
import { UserError } from '../errors.js';
import { keysOf } from '../workOrder.js';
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

  // Current key by issue id, of the work orders Jira shows to this client. Jira leaves out the others.
  async function currentKeys(client, ids) {
    const keys = new Map();
    for (let i = 0; i < ids.length; i += 1000) {
      const res = await client.requestJira(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ issueIdsOrKeys: ids.slice(i, i + 1000), fields: ['summary'] }),
      });
      if (!res.ok) throw new UserError(REFUSED);
      const { issues, issueErrors } = await res.json();
      // Listed here are failed reads, not refusals, so their rows must not quietly drop off.
      if (issueErrors?.length) throw new UserError('Jira could not read every work order just now. Reload the page.');
      for (const issue of issues ?? []) keys.set(String(issue.id), issue.key);
    }
    return keys;
  }

  // Ids of work orders that not even the app can find, or null when that could not be checked.
  async function missing(ids) {
    try {
      const known = await currentKeys(api.asApp(), ids);
      return new Set(ids.filter((id) => !known.has(id)));
    } catch (error) {
      console.error('Work order check failed', { name: error.name });
      return null;
    }
  }

  async function read(context) {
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
    // Rows saved before ids were stored are matched through the keys their work order has had.
    const idOf = new Map(packs.items.flatMap((p) => keysOf(p.body).map((key) => [key, p.id])));
    const withId = (rows, keyOf) => rows.map((r) => ({ ...r, issueId: r.body.issueId ?? idOf.get(keyOf(r)) ?? null }));
    const open = {
      gaps: withId(gaps.items.filter((g) => g.body.status !== 'closed'), (g) => g.body.workOrderKey),
      records: withId(records.items.filter((r) => r.body.status !== 'accepted'), (r) => r.id),
      updates: withId(updates.items.filter((u) => u.body.status === 'open'), (u) => u.body.workOrderKey),
    };
    const ids = [...new Set(Object.values(open).flat().map((r) => r.issueId).filter(Boolean))];
    const cut = [['work orders', packs], ['gaps', gaps], ['as-built updates', updates], ['field records', records]]
      .filter(([, list]) => list.truncated).map(([name]) => name);
    return { accountId, open, ids, cut, unread, register: register?.body };
  }

  async function view(context) {
    const data = await read(context);
    const keys = data.ids.length ? await currentKeys(api.asUser(), data.ids) : new Map();
    // Rows this person may not see are left out, but one whose work order is gone is counted, without details.
    const unseen = data.ids.filter((id) => !keys.has(id));
    const gone = unseen.length ? await missing(unseen) : new Set();
    const lostIn = (rows) => rows.filter((r) => (r.issueId ? gone?.has(r.issueId) : !data.cut.includes('work orders'))).length;
    const lost = { gaps: lostIn(data.open.gaps), records: lostIn(data.open.records), updates: lostIn(data.open.updates), checked: gone !== null };
    const time = now().toISOString();
    const assets = new Map();
    const place = async (key) => {
      if (!assets.has(key)) assets.set(key, await findAsset(store, key));
      const { name, zone, building, site } = assets.get(key).asset ?? {};
      return { assetKey: key, name: name ?? null, zone: zone ?? null, building: building ?? null, site: site ?? null };
    };
    const gaps = [];
    for (const { id, body, issueId } of data.open.gaps) {
      if (!keys.has(issueId)) continue;
      const result = evaluate(body, data.register, time);
      gaps.push({
        id, ...(await place(body.assetKey)), type: body.type, actual: body.actual, workOrderKey: keys.get(issueId),
        openedAt: body.openedAt, state: result.state, why: result.decidedBy?.text ?? null, next: result.next,
        reconfirm: body.limits.filter((l) => l.type === 'condition').map((l) => l.label),
        lastHandover: body.handovers?.at(-1) ?? null,
        unsent: (body.escalations ?? []).filter((e) => !e.notifiedAt).length,
      });
    }
    const inField = [];
    for (const { body, issueId } of data.open.records) {
      if (!keys.has(issueId)) continue;
      inField.push({ workOrderKey: keys.get(issueId), ...(await place(body.assetKey)), status: body.status, outcome: body.outcome });
    }
    const updates = [];
    const today = localDate(now().getTime(), 'UTC');
    for (const { body, issueId } of data.open.updates) {
      if (!keys.has(issueId)) continue;
      updates.push({ workOrderKey: keys.get(issueId), ...(await place(body.assetKey)), title: body.title, dueDate: body.dueDate, overdue: body.dueDate < today });
    }
    // Without its site an item cannot match a site filter, so the page has to say so.
    const unplaced = [...assets].filter(([, found]) => found.state !== 'found').map(([key]) => key);
    return { gaps, inField, updates, cut: data.cut, unread: data.unread, unplaced, lost, at: time };
  }

  return {
    async deskLoad({ context }) {
      return view(context);
    },

    // One press acknowledges the gaps the person was shown, and only those they may edit.
    async acknowledge({ payload, context }) {
      const data = await read(context);
      if (data.unread.includes('gaps')) throw new UserError('The gaps could not be read, so nothing was acknowledged. Reload the page.');
      const shown = new Set(Array.isArray(payload?.gapIds) ? payload.gapIds : []);
      const wanted = data.open.gaps.filter((g) => shown.has(g.id) && g.issueId);
      const may = await allowed(data.accountId, [...new Set(wanted.map((g) => g.issueId))], 'EDIT_ISSUES');
      const mine = wanted.filter((g) => may.has(g.issueId));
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
