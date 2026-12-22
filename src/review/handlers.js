// Panel actions for review, gaps and field changes, with the Forge clients passed in so refusals can be tested.
import { randomUUID } from 'node:crypto';
import { belongs, currentIssues, findRecord, keysOf, lookUp } from '../workOrder.js';
import { participants } from '../participants.js';
import { needsConsent } from '../errors.js';
import { createIssueAccess } from '../pack/access.js';
import { CLOSURES, GAP_TYPES, escalate, evaluate, openGap } from '../gaps/gaps.js';
import { plainNumber } from '../rules/proof.js';
import { ConflictError } from '../storage/documents.js';
import { remember } from '../storage/remember.js';
import { openAsBuilt } from '../updates/asBuilt.js';
import { HIDDEN_PROBLEM } from '../rules/certificates.js';
import { localDate } from '../rules/time.js';
import { accept, allowUploads, decide, decisionFor, returnForRevision, uploadsUsedUp } from './review.js';
import { retireTag } from './retire.js';
import { createNotifier } from '../gaps/notify.js';

const CLOSED = 'This work is closed. Raise a new work order for this asset and record the gap there.';
// With its evidence in, a work order can no longer do more for a gap that evidence does not cover.
const FINISHED = ['submitted', 'accepted'];

const NO_LIST = 'Jira could not list the people who can open this request, so nobody can be linked just now. Try again in a minute.';
// The store refuses an id it could never hold with an error that means nothing to a user.
const isGapId = (v) => typeof v === 'string' && /^GAP-[A-Za-z0-9-]{1,64}$/.test(v);

// What someone who may only look reads instead of a check that names a person's certificate or another work order.
// C8 and C9 are the checks on certificates and on the person, C2 and C3 those on reused photos.
function forViewer({ code, text }) {
  if (code === 'C8' || code === 'C9') return HIDDEN_PROBLEM;
  return code === 'C2' || code === 'C3' ? text.replace(/^(File reused|Photo looks like one) on .+$/, '$1 on another work order.') : text;
}

const text = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);

// newId names a new gap or update. The same name twice is refused, so a caller can make one request count once.
export function createReviewHandlers({ api, route, store, fos, pack, demoMode, openRecord, now = () => new Date(), newId = randomUUID }) {
  const authorise = createIssueAccess({ api, route, store });
  const at = () => now().toISOString();
  const notify = createNotifier({ api, route, store, now });
  const recipeFor = (record) => (Object.hasOwn(pack.recipes, record.outcome) ? pack.recipes[record.outcome] : []);
  const details = async (who) => (await who.store.get('pack', who.issueId))?.body.details ?? null;

  // One request reads each row once: see remember().
  const start = async (context, permission) => ({ ...await authorise(context, permission), store: remember(store) });

  // Gaps saved before ids were stored are found through the keys their work order has had.
  const issueIdOf = async (who, gap) => gap.issueId
    ?? (await who.store.list('pack')).items.find((p) => keysOf(p.body).includes(gap.workOrderKey))?.id ?? null;

  // Gaps are shared by every work order on an asset, so each is checked against its own work order, which must also
  // be in a project that is on. By gap id: 'yes', 'off' or 'no'. One question to Jira for all of them.
  async function reach(who, keys, gaps) {
    const out = new Map(gaps.map((g) => [g.id, belongs(g.body, who.issueId, keys) ? 'yes' : 'no']));
    const refs = new Map();
    for (const g of gaps) {
      const ref = out.get(g.id) === 'yes' ? null : (await issueIdOf(who, g.body)) ?? g.body.workOrderKey;
      if (/^(\d+|[A-Z][A-Z0-9_]*-\d+)$/.test(ref ?? '')) refs.set(g.id, ref);
    }
    const ask = async (as, wanted) => {
      if (!wanted.length) return () => undefined;
      try {
        const found = await currentIssues(api[as](), route, [...new Set(wanted)]);
        return (ref) => found.get(ref) ?? [...found.values()].find((i) => i.key === ref);
      } catch (error) {
        console.error('Gap work orders not read', { name: error.name });
        return () => undefined;
      }
    };
    const seen = await ask('asUser', [...refs.values()]);
    // Someone who cannot see the work order is told only that its space is off, not which one it is.
    const known = await ask('asApp', [...refs.values()].filter((ref) => !seen(ref)));
    for (const [id, ref] of refs) {
      const issue = seen(ref) ?? known(ref);
      if (!issue?.projectId) continue;
      if (!who.on.has(issue.projectId)) out.set(id, 'off');
      else if (seen(ref)) out.set(id, 'yes');
    }
    return out;
  }

  // Everyone who can open the request in the portal: the reporter and those it is shared with. Portal-only customers
  // are in no other list. null when any part cannot be read.
  async function portalAccounts(who) {
    try {
      const res = await api.asUser().requestJira(route`/rest/servicedeskapi/request/${who.issueKey}`);
      if (!res.ok) throw new Error(`Request read failed with status ${res.status}`);
      const found = [(await res.json()).reporter, ...await participants(api.asUser(), route, who.issueKey)];
      const accounts = new Map();
      for (const u of found) {
        if (typeof u?.accountId !== 'string' || !u.accountId || u.active === false) continue;
        // Jira shows the e-mail address of a customer who has set no name, and addresses stay in Jira.
        const name = text(u.displayName, 200);
        accounts.set(u.accountId, { id: u.accountId, name: name && !name.includes('@') ? name : `Customer without a name, account ending ${u.accountId.slice(-4)}` });
      }
      return [...accounts.values()];
    } catch (error) {
      if (needsConsent(error)) throw error;
      console.error('Portal accounts read failed', { name: error.name });
      return null;
    }
  }

  const recordOf = (who) => findRecord(who.store, who.issueId, who.issueKey);
  const keysFor = async (who) => keysOf((await who.store.get('pack', who.issueId))?.body, who.issueKey);

  // This work order's own open gaps, wherever they are: its details may name another asset by now.
  async function ownGaps(who) {
    const [gaps, keys] = [await who.store.list('gap'), await keysFor(who)];
    return { truncated: gaps.truncated, items: gaps.items.filter((g) => g.body.status !== 'closed' && belongs(g.body, who.issueId, keys)) };
  }

  // The work orders gaps are recorded on, by gap id: the id, every key it has had, and its field record.
  async function ordersOf(who, gaps) {
    const ids = new Map();
    for (const g of gaps) ids.set(g.id, await issueIdOf(who, g.body));
    const packs = await who.store.getMany('pack', [...ids.values()].filter(Boolean));
    const keysFrom = (g) => keysOf(packs.get(ids.get(g.id))?.body, g.body.workOrderKey);
    const records = await who.store.getMany('evidence', gaps.flatMap(keysFrom));
    return new Map(gaps.map((g) => {
      const id = ids.get(g.id);
      const keys = keysFrom(g);
      const record = keys.map((key) => records.get(key)?.body).find((r) => r && (!r.issueId || !id || r.issueId === id));
      return [g.id, { refs: [id ?? g.body.workOrderKey], keys, record }];
    }));
  }

  // The portal shows the contractor the limit of the gap named here. It decides nothing.
  async function showOnPortal(who, gapId) {
    const found = await recordOf(who);
    if (found && !found.body.gapId) await who.store.save('evidence', found.id, { ...found.body, gapId }, found.version);
  }

  async function view(who) {
    // All at once; what follows finds them already read.
    await Promise.all([
      ...['register', 'people'].map((kind) => who.store.get(kind, 'main')), who.store.get('pack', who.issueId), who.store.list('gap'), who.store.list('update'),
    ]);
    const keys = await keysFor(who);
    const found = await recordOf(who);
    const site = await details(who);
    const register = (await who.store.get('register', 'main'))?.body;
    const [gaps, updates] = await Promise.all([who.store.list('gap'), who.store.list('update')]);
    const time = at();
    let record = null;
    const checks = (found?.body.result?.checks ?? []).map((c) => (who.canEdit ? c : { ...c, text: forViewer(c) }));
    if (found) {
      const body = found.body;
      const items = [];
      for (const def of recipeFor(body)) {
        const claim = body.claims[def.id] ?? null;
        let url = null;
        // Evidence files are only linked for people who may review them.
        if (claim?.objectKey && who.canEdit) url = (await fos.createDownloadUrl(claim.objectKey))?.url ?? null;
        items.push({
          id: def.id, label: def.label, kind: def.kind, required: def.required !== false, url,
          submitted: claim && { value: claim.value, unit: claim.unit, text: claim.text, certificate: who.canEdit ? claim.certificate : null },
          range: def.kind === 'reading' ? `${def.min} to ${def.max} ${def.unit}` : null,
          checks: checks.filter((c) => c.itemId === def.id),
          decision: decisionFor(body, def.id),
        });
      }
      record = {
        version: found.version, status: body.status, outcome: body.outcome, revision: body.revision ?? 1,
        uploadsUsedUp: uploadsUsedUp(body),
        items, checks: checks.filter((c) => c.itemId === null),
      };
    }
    const catalogue = (await who.store.get('people', 'main'))?.body.people ?? [];
    const shown = gaps.items.filter((x) => x.body.status !== 'closed' && (x.body.assetKey === site?.assetKey || belongs(x.body, who.issueId, keys)));
    const reached = await reach(who, keys, shown);
    const others = who.isAdmin ? shown.filter((g) => reached.get(g.id) === 'yes' && !belongs(g.body, who.issueId, keys)) : [];
    const orders = await ordersOf(who, others);
    const onAsset = [];
    for (const g of shown) {
      if (reached.get(g.id) === 'off') {
        onAsset.push({ type: g.body.type, hidden: true, off: true });
        continue;
      }
      if (reached.get(g.id) !== 'yes') {
        // The id is needed to ask for a takeover, which the server decides.
        onAsset.push({ type: g.body.type, hidden: true, ...(who.isAdmin ? { id: g.id, canTakeOver: true } : {}) });
        continue;
      }
      const own = belongs(g.body, who.issueId, keys);
      const result = evaluate(g.body, register, time);
      onAsset.push({
        id: g.id, own, assetKey: g.body.assetKey, workOrderKey: g.body.workOrderKey, takeovers: g.body.takeovers ?? [],
        canTakeOver: FINISHED.includes(orders.get(g.id)?.record?.status),
        // The evidence that closes it is accepted, but saving the closure failed.
        unfinished: own && found?.body.status === 'accepted' && (found.body.closes ?? []).includes(g.id),
        type: g.body.type, actual: g.body.actual, openedAt: g.body.openedAt,
        state: result.state, why: result.decidedBy?.text ?? null,
        limits: g.body.limits.map((l) => ({
          id: l.id, type: l.type, label: l.label, closes: l.closes === true,
          text: result.limits.find((r) => r.id === l.id)?.text ?? null,
        })),
        escalations: g.body.escalations ?? [],
      });
    }
    return {
      people: catalogue.filter((c) => who.canEdit && site?.people?.includes(c.id))
        .map((c) => ({
          id: c.id, name: c.name, accountId: c.accountId ?? null, accountName: c.accountName ?? null,
          // The people on a field record are fixed when it is opened.
          leftOut: Boolean(found) && !found.body.people.some((p) => p.id === c.accountId),
        })),
      record,
      gaps: onAsset,
      updates: updates.items.filter((u) => belongs(u.body, who.issueId, keys)).map((u) => u.body),
      truncated: gaps.truncated || updates.truncated,
      gapTypes: GAP_TYPES,
      outcomes: Object.keys(pack.recipes),
      canEdit: who.canEdit,
      isAdmin: who.isAdmin,
      isJiraAdmin: who.isJiraAdmin,
      demoMode,
      canOpenRecord: Boolean(openRecord) && who.canEdit && !found,
    };
  }

  // Every change needs edit permission, and a clash with another person's save is reported, never overwritten.
  const change = (apply) => async ({ payload, context }) => {
    const who = await start(context, 'EDIT_ISSUES');
    try {
      const error = await apply(payload ?? {}, who);
      return error ? { error } : view(who);
    } catch (e) {
      if (e instanceof ConflictError) return { error: e.message };
      throw e;
    }
  };

  // The client says which version it was looking at, so a decision never lands on evidence it did not see.
  async function onRecord(who, version, fn) {
    const found = await recordOf(who);
    if (!found) return 'No field record is open for this work order.';
    if (found.version !== version) throw new ConflictError();
    const { record, error } = fn(found.body);
    if (error) return error;
    await who.store.save('evidence', found.id, record, found.version);
    return null;
  }

  async function onGap(who, gapId, limitId, type, fn) {
    const site = await details(who);
    const found = isGapId(gapId) ? await who.store.get('gap', gapId) : null;
    const keys = await keysFor(who);
    if (!found || found.body.status === 'closed') return 'That gap is not open on this asset.';
    if (found.body.assetKey !== site?.assetKey && !belongs(found.body, who.issueId, keys)) return 'That gap is not open on this asset.';
    if ((await reach(who, keys, [{ id: gapId, body: found.body }])).get(gapId) !== 'yes') return 'That gap is not open on this asset.';
    const limit = found.body.limits.find((l) => l.id === limitId && l.type === type);
    if (!limit) return 'That limit does not take this entry.';
    const time = at();
    const { gap, error } = fn(found.body, limit, time);
    if (error) return error;
    const register = (await who.store.get('register', 'main'))?.body;
    // Evaluated at once, so a "No" escalates without waiting for the hourly run.
    const next = escalate(gap, evaluate(gap, register, time), time) ?? gap;
    await who.store.save('gap', gapId, next, found.version);
    if (next.escalations?.some((e) => !e.notifiedAt)) {
      await notify(gapId);
      who.store.forget('gap'); // notify writes on the gap that it was sent
    }
    return null;
  }

  // A gap is closed by the accepted recipe for that closure, only that way, and only if the reviewer ticked it.
  async function closeGaps(who, record) {
    const keys = await keysFor(who);
    for (const id of record.closes ?? []) {
      const found = await who.store.get('gap', id);
      // One that was taken over meanwhile is no longer this work order's to close.
      if (!found || found.body.status === 'closed' || !belongs(found.body, who.issueId, keys)) continue;
      const closure = {
        outcome: record.outcome, by: record.acceptedBy, at: record.acceptedAt, recordId: record.recordId,
        ...(record.outcome === 'made-permanent' ? { handOff: true } : {}),
      };
      await who.store.save('gap', id, { ...found.body, status: 'closed', closure }, found.version);
    }
  }

  return {
    async reviewLoad({ context }) {
      return view(await start(context, 'BROWSE_PROJECTS'));
    },

    async accounts({ context }) {
      const accounts = await portalAccounts(await authorise(context, 'EDIT_ISSUES'));
      return accounts ? { accounts } : { error: NO_LIST };
    },

    // Links a named person to the account they submit from. Only one that can open this request counts.
    setAccount: change(async (p, who) => {
      const site = await details(who);
      if (!site?.people?.includes(p.personId)) return 'Name that person on the work order first.';
      const accounts = await portalAccounts(who);
      if (!accounts) return NO_LIST;
      const account = accounts.find((a) => a.id === p.accountId);
      if (!account) return 'That account cannot open this request. Share the request with them first, then reload the list.';
      const accountId = account.id;
      // Automation can be the reporter, and an app cannot send evidence. Only a clear "app" refuses:
      // Jira may not answer this for a portal-only customer, who is on the request's own list already.
      const user = await api.asUser().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
      if (user.ok && (await user.json()).accountType === 'app') return 'That account belongs to an app, not a person. Choose another.';
      const found = await who.store.get('people', 'main');
      if (!found) return 'There are no contractor records.';
      // A link counts on every work order of the site, so changing one takes more than editing this one.
      const linked = found.body.people.find((c) => c.id === p.personId)?.accountId;
      if (linked === accountId) return null;
      if (linked && !who.isJiraAdmin) return 'Only a Jira administrator can change an account that is already linked.';
      if (found.body.people.some((c) => c.id !== p.personId && c.accountId === accountId)) {
        return 'That account is already linked to another person.';
      }
      const people = found.body.people.map((c) =>
        (c.id === p.personId ? { ...c, accountId, accountName: account.name, accountSetBy: who.accountId, accountSetAt: at() } : c));
      await who.store.save('people', 'main', { ...found.body, people }, found.version);
      return null;
    }),

    // Creates what the contractor submits evidence against, from the people and window on the pack.
    openFieldRecord: change(async (p, who) => {
      if (!openRecord) return 'Field records cannot be opened yet.';
      const site = await details(who);
      if (!site?.people.length) return 'Set the work order details and name the people first.';
      if (!Object.hasOwn(pack.recipes, p.outcome ?? '')) return 'Choose an outcome from the list.';
      if (await recordOf(who)) return 'A field record is already open for this work order.';
      const catalogue = (await who.store.get('people', 'main'))?.body.people ?? [];
      const people = [];
      for (const id of site.people) {
        const person = catalogue.find((c) => c.id === id);
        if (!person) return `${id} is no longer in the contractor records.`;
        // The portal recognises a submitter by their account, so a person without one is left out and cannot submit.
        if (person.accountId) people.push({ id: person.accountId, personId: person.id, name: person.name, role: person.role, certificates: person.certificates });
      }
      if (!people.length) return 'Link at least one named person to a portal account first.';
      const me = await api.asUser().requestJira(route`/rest/api/3/myself`);
      const gaps = await who.store.list('gap');
      const keys = await keysFor(who);
      const gap = gaps.items.find((g) => g.body.status !== 'closed' && belongs(g.body, who.issueId, keys));
      await openRecord(who.store, {
        requestKey: who.issueKey, issueId: who.issueId, assetKey: site.assetKey, outcome: p.outcome, window: site.window, timeZone: site.timeZone,
        coordinator: (me.ok && (await me.json()).displayName) || 'Site coordinator',
        coordinatorId: who.accountId,
        gapId: gap?.id ?? null, people,
      });
      return null;
    }),

    decide: change((p, who) => onRecord(who, p.version, (record) =>
      decide(record, recipeFor(record), p, { accountId: who.accountId, at: at(), demoMode }))),

    returnRevision: change((p, who) => onRecord(who, p.version, (record) => returnForRevision(record, at(), who.accountId))),

    allowUploads: change((p, who) => onRecord(who, p.version, (record) => allowUploads(record, who.accountId))),

    // Safe to repeat: if closing a gap failed the first time, pressing it again finishes the job.
    close: change(async (p, who) => {
      const own = await ownGaps(who);
      if (own.truncated) return 'There are too many gaps to check, so this cannot be closed.';
      const ticked = Array.isArray(p.gapIds) ? p.gapIds : [];
      const left = own.items.filter((g) => !ticked.includes(g.id));
      let closed;
      const recordId = (await recordOf(who))?.id;
      const error = await onRecord(who, p.version, (record) => {
        const out = accept(record, recipeFor(record), { accountId: who.accountId, at: at(), demoMode });
        if (out.error) return out;
        closed = out.record;
        // What was accepted stays as it was: a later press closes only the gaps ticked then.
        if (record.status === 'accepted') return out;
        if (left.length) {
          return { error: `Tick every open gap this evidence closes. Not ticked: ${left.map((g) => g.body.actual).join('; ')}. If it does not close one, a project administrator can take that gap over from another work order on the same asset.` };
        }
        if (own.items.length && !CLOSURES.includes(record.outcome)) return { error: 'This outcome does not close a gap, and this work order has one open.' };
        closed = { ...closed, closes: own.items.map((g) => g.id) };
        return { record: closed };
      });
      if (error) return error;
      await closeGaps(who, closed);
      // Another work order may have opened something on the asset since these were read.
      who.store.forget('gap');
      who.store.forget('update');
      await retireTag(who.store, recordId);
      return null;
    }),

    setOutcome: change((p, who) => onRecord(who, p.version, (record) => {
      if (!Object.hasOwn(pack.recipes, p.outcome ?? '')) return { error: 'Choose an outcome from the list.' };
      // Rejected by the check counts too: the evidence may have been right for another outcome.
      if (!['open', 'returned', 'rejected'].includes(record.status) || record.decisions.some((d) => d.decision === 'accept')) {
        return { error: 'The outcome cannot change once evidence has been sent or accepted.' };
      }
      return { record: { ...record, outcome: p.outcome, status: 'open', claims: {}, result: null } };
    })),

    openGap: change(async (p, who) => {
      const site = await details(who);
      const actual = text(p.actual, 500);
      if ((await recordOf(who))?.body.status === 'accepted') return CLOSED;
      if (!site) return 'Set the work order details first.';
      if (!GAP_TYPES.includes(p.type) || !actual) return 'Choose the type and describe the actual state.';
      const gapId = await openGap(who.store, {
        rowId: newId(), type: p.type, assetKey: site.assetKey, issueId: who.issueId, workOrderKey: who.issueKey, timeZone: site.timeZone,
        recorded: text(p.recorded, 500), actual, accountId: who.accountId, at: at(), limits: pack.limits,
      });
      await showOnPortal(who, gapId);
      return null;
    }),

    // Moves an open gap here from a work order that can no longer close it. Its limits and history stay, and it stays open.
    takeOver: change(async (p, who) => {
      if (!who.isAdmin) return 'Only a project administrator can take over a gap.';
      const reason = text(p.reason, 500);
      if (!reason) return 'Give a reason of 1 to 500 characters.';
      const site = await details(who);
      const found = isGapId(p.gapId) ? await who.store.get('gap', p.gapId) : null;
      if (!site || !found || found.body.status === 'closed' || found.body.assetKey !== site.assetKey) return 'That gap is not open on this asset.';
      const keys = await keysFor(who);
      if (belongs(found.body, who.issueId, keys)) return 'This gap already belongs to this work order.';
      if ((await recordOf(who))?.body.status === 'accepted') return 'This work is closed, so it could never close the gap. Take it over from a new work order for this asset.';
      const gap = { id: p.gapId, body: found.body };
      const order = (await ordersOf(who, [gap])).get(gap.id);
      if ((await reach(who, keys, [gap])).get(gap.id) === 'yes') {
        if (!FINISHED.includes(order.record?.status)) return 'Its work order still exists and its evidence is not in yet. Close the gap there.';
      } else {
        const state = await lookUp(api.asApp(), route, order.refs, order.keys);
        if (state === 'exists') return 'Its work order still exists, but you cannot see it or Catena is off in its space. Ask someone who can see it to close the gap or take it over.';
        if (state !== 'gone') return 'Catena could not confirm that its work order no longer exists, so the gap was not taken over.';
      }
      const { issueId, workOrderKey, takeovers = [] } = found.body;
      const entry = { by: who.accountId, at: at(), reason, from: { issueId: issueId ?? null, workOrderKey } };
      await who.store.save('gap', p.gapId, { ...found.body, issueId: who.issueId, workOrderKey: who.issueKey, takeovers: [...takeovers, entry] }, found.version);
      await showOnPortal(who, p.gapId);
      return null;
    }),

    attest: change((p, who) => onGap(who, p.gapId, p.limitId, 'condition', (gap, limit, time) => {
      if (p.answer !== 'yes' && p.answer !== 'no') return { error: 'Answer yes or no.' };
      const entry = { limitId: limit.id, answer: p.answer, at: time, by: who.accountId };
      return { gap: { ...gap, attestations: [...gap.attestations, entry] } };
    })),

    addReading: change((p, who) => onGap(who, p.gapId, p.limitId, 'counter', (gap, limit, time) => {
      const value = plainNumber(p.value);
      if (!Number.isFinite(value) || value < 0) return { error: 'Enter the reading as a plain number, for example 62.5.' };
      return { gap: { ...gap, readings: [...gap.readings, { limitId: limit.id, value, at: time, by: who.accountId }] } };
    })),

    addEvent: change((p, who) => onGap(who, p.gapId, p.limitId, 'event', (gap, limit, time) => {
      // An event that ends the gap comes only from accepted evidence.
      if (limit.closes) return { error: 'This is recorded by accepting the evidence, not by hand.' };
      return { gap: { ...gap, events: [...gap.events, { name: limit.event, at: time, by: who.accountId }] } };
    })),

    fieldChange: change(async (p, who) => {
      const doc = (await who.store.get('pack', who.issueId))?.body;
      const number = String(p.number ?? '').trim().toUpperCase();
      if (!doc?.details || !Object.hasOwn(doc.drawings, number)) return 'Choose a drawing from this pack.';
      const updates = await who.store.list('update');
      if (updates.truncated) return 'There are too many open items to check for a duplicate.';
      const same = (u) => u.body.status === 'open' && belongs(u.body, who.issueId, keysOf(doc, who.issueKey)) && u.body.number.toUpperCase() === number;
      if (updates.items.some(same)) return `An as-built update for ${number} is already owed on this work order.`;
      const { item, error } = openAsBuilt({
        drawing: { number, revision: doc.drawings[number] },
        note: p.note,
        changedDate: localDate(now().getTime(), doc.details.timeZone),
        accountId: who.accountId,
      }, pack.asBuiltDueDays);
      if (error) return error;
      await who.store.save('update', `AB-${newId()}`, { ...item, issueId: who.issueId, workOrderKey: who.issueKey, assetKey: doc.details.assetKey, timeZone: doc.details.timeZone }, 0);
      return null;
    }),
  };
}
