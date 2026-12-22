// Pack assembly, panel actions and the release validator, with the Forge clients passed in so refusals can be tested.
import { designId } from '../graph/design.js';
import { HIDDEN_PROBLEM } from '../rules/certificates.js';
import { releaseCheck } from '../rules/release.js';
import { fromWallClock, instant, isTimeZone, siteTimes } from '../rules/time.js';
import {
  certificateRegister, drawingsSource, gapsSource, linkDrawings, peopleSource, procedureSource, readProcedure, readStored,
} from './sources.js';
import { needsConsent } from '../errors.js';
import { ConflictError } from '../storage/documents.js';
import { belongs, findRecord, keysOf, moveWindow } from '../workOrder.js';
import { OFF, enabledIds, projectOf } from '../projects.js';
import { createIssueAccess, createTurnOn, orOff } from './access.js';
import { nameOrders, readStoredLinks, stillLinked } from './sharedOrders.js';

const UNCHECKED = 'Catena could not check this pack, so release is refused. Open the pack panel and try again.';
const RELEASE_OFF = `${OFF} Release is refused until a Jira administrator turns it on.`;
const ASSET_KEY = /^[A-Z0-9][A-Z0-9 ._/-]{0,63}$/;
const LOCAL = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)$/;
const SECOND_PERSON = 'demo-second-person';

const emptyPack = (issueKey) => ({ issueKey, details: null, drawings: {}, procedure: {}, overrides: [], snapshot: null });
// The validator reads Confluence as the app, so its message must not name a page the person may not see.
const PROCEDURE_CHANGED = 'The procedure has changed since the pack was checked. Open the pack panel to see it.';
const CHANGED_SINCE = 'Someone else saved these details after you opened them, so yours were not saved. '
  + 'What you typed is still here. Copy what you need, reload the page to see their version, then make your change again.';
// A person's problem names their certificate in its text, id and key alike. Roles and the register name nobody.
const NAMES_NOBODY = /^people:(role-.*|register|unnamed)$/;
function withoutCertificates(result) {
  const blocks = result.blocks.map((b, i) => (b.rule === 'people' && !NAMES_NOBODY.test(b.id)
    ? { rule: b.rule, id: `people:hidden-${i}`, text: HIDDEN_PROBLEM, key: null } : b));
  return { ...result, blocks, message: blocks.map((b) => b.text).join(' ') };
}
const upper = (s) => String(s ?? '').trim().toUpperCase();
// The resolver stops at 25 seconds, so a slow graph is reported before that.
const within = (ms, work) => {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timed out')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

export function createPackHandlers({
  api, route, store, pack, connector, readGraph, readShared, readAssets, checkEvidence, demoMode, graphTimeout = 9000, readOnly = false, now = () => new Date(), demoStatus = () => null,
}) {
  const procedureRule = pack.documents.find((d) => d.kind === 'procedure');
  const authorise = createIssueAccess({ api, route, store });
  const turnOnHere = createTurnOn({ api, route, store, now });
  const readPages = (asApp) => readProcedure({ api, route, asApp, match: procedureRule?.match });

  // The one place a release is judged: the panel and the validator both come through here.
  // Drawings, people, certificates and gaps are read live; a stored snapshot never decides them.
  function judge(issueId, doc, stored, procedureRead, at) {
    if (!doc.snapshot || !doc.details) return releaseCheck(null, pack, at);
    const { assetKey, people, updatedAt } = doc.details;
    const override = doc.overrides.at(-1);
    return releaseCheck({
      ...doc.snapshot,
      demoMode,
      drawings: drawingsSource(stored.register, assetKey, doc.drawings),
      procedure: procedureSource(procedureRead, doc.procedure),
      people: peopleSource(stored.people, people),
      certificateRegister: certificateRegister(stored.people),
      gaps: gapsSource(stored.gaps, assetKey, issueId, doc),
      // An override given before the details changed no longer applies.
      override: override && instant(override.at) >= instant(updatedAt) ? override : null,
    }, pack, at);
  }

  // The stored pack as the release rule in Jira judges it.
  async function judgeStored(issueId, doc) {
    const result = judge(issueId, doc, await readStored(store), await readPages(true), now().toISOString());
    return { ...result, blocks: result.blocks.map((b) => (b.rule === 'procedure' && b.id !== 'procedure:missing' ? { ...b, text: PROCEDURE_CHANGED } : b)) };
  }

  // Why Jira would refuse on what is stored, or null if it would not. Without certificate details, as only people who
  // may not save, and the agent, need this.
  async function refusalOnStored(issueId, doc) {
    try {
      const stored = await judgeStored(issueId, doc);
      return stored.ok ? null : [...new Set(withoutCertificates(stored).blocks.map((b) => b.text))];
    } catch (error) {
      console.error('Stored pack not judged', { name: error.name });
      return [UNCHECKED];
    }
  }

  async function read(issueId, issueKey) {
    const found = await store.get('pack', issueId);
    return { doc: found?.body ?? emptyPack(issueKey), version: found?.version ?? 0 };
  }

  // 404 means this is not a service request, so nobody can have approved it. Any other refusal is a failed read.
  async function approvalsOf(issueKey) {
    const res = await api.asUser().requestJira(route`/rest/servicedeskapi/request/${issueKey}/approval`);
    if (!res.ok && res.status !== 404) throw new Error(`Approval read failed with status ${res.status}`);
    return res.ok ? (await res.json()).values ?? [] : [];
  }

  // null when Jira could not be read, which is never the same as "not approved".
  const approvalFacts = (who) => approvalsOf(who.issueKey)
    .then((approvals) => ({ requester: who.requester, approvals }))
    .catch((error) => {
      if (needsConsent(error)) throw error;
      console.error('Approval read failed', { name: error.name });
      return null;
    });

  // Native JSM approval. Only one given after the latest change to the details counts.
  function approvalIn(approvals, requester, changedAt) {
    const given = approvals
      .filter((a) => a.finalDecision === 'approved' && instant(a.completedDate?.iso8601) >= changedAt)
      .flatMap((a) => (a.approvers ?? []).filter((x) => x.approverDecision === 'approved')
        .map((x) => ({ by: x.approver?.accountId, at: a.completedDate.iso8601 })));
    return given.find((a) => a.by !== requester) ?? given[0] ?? null;
  }

  // reading is { doc, version }, or the promise of it: everything else is read beside it.
  async function assemble(who, reading) {
    const at = now().toISOString();
    const [{ doc, version }, stored, procedureRead, facts] = await Promise.all([
      reading, readStored(store), readPages(false),
      Promise.resolve(reading).then(({ doc: { details } }) => (details ? approvalFacts(who) : null)),
    ]);
    let next = doc;
    let unsaved = false;
    const approvalUnread = Boolean(doc.details) && !facts;
    // With no answer about the approval, the last snapshot stands, for the panel as for the validator.
    if (doc.details && !(approvalUnread && doc.snapshot)) {
      const { assetKey, window, timeZone, updatedAt } = doc.details;
      const requester = facts?.requester ?? null;
      let approval = facts && approvalIn(facts.approvals, requester, instant(updatedAt));
      if (facts && demoMode && !(approval && approval.by !== requester)) approval = { by: SECOND_PERSON, at, simulated: true };
      const procedure = { ...doc.procedure };
      for (const p of procedureRead.items) procedure[p.id] ??= { name: p.name, version: p.currentVersion };
      next = {
        ...doc,
        issueKey: who.issueKey,
        formerKeys: keysOf(doc, who.issueKey).filter((key) => key !== who.issueKey),
        drawings: linkDrawings(stored.register, assetKey, doc.drawings),
        procedure,
        snapshot: {
          takenAt: at, timeZone,
          workOrder: { key: who.issueKey, assetKey, window, requester, approval, updatedAt },
        },
        assembledAt: at,
        assembledBy: who.accountId,
      };
      // Only someone who may edit the work order changes what the validator reads.
      if (who.canEdit && facts && !readOnly) await store.save('pack', who.issueId, next, version);
      else unsaved = true;
    }
    const shown = view(who, next, stored, procedureRead, at);
    // A result on facts that were not saved is not yet what Jira goes by.
    return { ...shown, approvalUnread, jiraRefuses: unsaved && shown.result.ok ? await refusalOnStored(who.issueId, doc) : null };
  }

  function view(who, doc, stored, procedureRead, at) {
    const result = judge(who.issueId, doc, stored, procedureRead, at);
    const lastOverride = doc.overrides.at(-1);
    const shown = doc.details && doc.snapshot ? {
      drawings: drawingsSource(stored.register, doc.details.assetKey, doc.drawings).items,
      procedure: procedureSource(procedureRead, doc.procedure).items,
      people: peopleSource(stored.people, doc.details.people).items.map(({ id, name, role }) => ({ id, name, role })),
    } : { drawings: [], procedure: [], people: [] };
    return {
      // An administrator needs the exact problems to override them.
      result: who.canEdit || who.isAdmin ? result : withoutCertificates(result),
      ...shown,
      details: doc.details,
      // The whole contractor list is only for those who can choose from it.
      choices: who.canEdit ? (stored.people ?? []).map(({ id, name, role }) => ({ id, name, role })) : [],
      // Not what it covers: those keys hold certificate details.
      override: lastOverride ? { by: lastOverride.by, at: lastOverride.at, reason: lastOverride.reason } : null,
      dropped: doc.dropped ?? [],
      // This work order's own gaps, whatever their asset. null when the list is too long to count.
      openGaps: stored.gaps.truncated ? null
        : stored.gaps.items.filter((g) => g.body.status !== 'closed' && belongs(g.body, who.issueId, keysOf(doc, who.issueKey))).length,
      assembledAt: doc.assembledAt ?? null,
      assembledBy: doc.assembledBy ?? null,
      canEdit: who.canEdit,
      isAdmin: who.isAdmin,
      demoMode,
    };
  }

  function readDetails(payload, catalogue) {
    const assetKey = upper(payload?.assetKey);
    const timeZone = String(payload?.timeZone ?? '').trim();
    const at = (value) => {
      const m = LOCAL.exec(String(value ?? '').trim());
      if (!m) return NaN;
      const wall = Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5]);
      // Date.UTC rolls 31 February over into March; refuse instead.
      return new Date(wall).toISOString().startsWith(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`) ? fromWallClock(wall, timeZone) : NaN;
    };
    if (!ASSET_KEY.test(assetKey)) return { error: 'Enter the asset key, for example CV-3.' };
    if (!isTimeZone(timeZone)) return { error: 'Enter the site time zone, for example Europe/London.' };
    const start = at(payload.start);
    const end = at(payload.end);
    if (!(start < end)) return { error: 'Enter the start and end as YYYY-MM-DD HH:MM, with the end after the start.' };
    const known = new Set((catalogue ?? []).map((p) => p.id));
    const people = [...new Set(Array.isArray(payload.people) ? payload.people : [])];
    if (people.length > 20 || !people.every((id) => known.has(id))) return { error: 'Choose people from the list.' };
    return {
      details: {
        assetKey, timeZone, people,
        window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
        local: { start: String(payload.start).trim(), end: String(payload.end).trim() },
      },
    };
  }

  // The as-built updates this work order still owes, or null when they could not be counted.
  const owedBy = (who, doc) => store.list('update')
    .then(({ items, truncated }) => (truncated ? null
      : items.filter((u) => u.body.status === 'open' && belongs(u.body, who.issueId, keysOf(doc, who.issueKey))).length))
    .catch((error) => {
      console.error('As-built updates not read', { name: error.name });
      return null;
    });

  const load = orOff(async ({ context }) => {
    const who = await authorise(context, 'BROWSE_PROJECTS');
    const open = async () => {
      const reading = read(who.issueId, who.issueKey);
      // Says whether evidence waits for review or the work is closed. A failure here must not hide the verdict.
      const record = reading
        .then(async ({ doc }) => {
          const body = doc.details ? (await findRecord(store, who.issueId, who.issueKey, doc))?.body : null;
          // Only closed work shows them, so only closed work pays for reading them.
          const owedUpdates = body?.status === 'accepted' ? await owedBy(who, doc) : null;
          return { evidence: body?.status ?? null, closedAt: body?.acceptedAt ?? null, owedUpdates };
        })
        .catch((error) => {
          console.error('Evidence status failed', { name: error.name });
          return { evidence: 'unknown', closedAt: null, owedUpdates: null };
        });
      const view = await assemble(who, reading);
      return { ...view, ...(await record), demo: demoStatus() };
    };
    // Two people opening the pack at once both save a snapshot. Nobody's edit is in this save, so it can be done again.
    return open().catch((error) => {
      if (error instanceof ConflictError) return open();
      throw error;
    });
  });

  // reading is the promise of the pack and of every drawing in the register.
  async function fromGraph(who, cloudId, reading) {
    const failed = (error) => ({ state: 'not-connected', source: 'Catena register', at: now().toISOString(), items: [], error });
    const failedShared = (error) => ({ items: [], error });
    const orFailed = (fallback) => (error) => {
      if (needsConsent(error)) throw error;
      console.error('Graph read-back failed', { name: error.name });
      return fallback('The graph read failed or timed out');
    };
    let writeError = null;
    try {
      const { doc, all } = await reading;
      const inPack = Object.entries(doc.drawings);
      // Also for a pack without drawings: the ones it had before have to lose their link.
      if (who.canEdit && doc.details) {
        const drawings = all.filter((d) => inPack.some(([number, revision]) => upper(d.number) === number && upper(d.revision) === upper(revision)));
        const written = await within(graphTimeout, connector.link(drawings, who.issueKey, { registered: all, numbers: Object.keys(doc.drawings) }))
          .catch(() => ({ ok: false, error: 'The graph write failed or timed out' }));
        writeError = written.ok ? null : written.error;
      }
      const [connection, linked] = await Promise.all([connector.status(), connector.linkedTo(who.issueKey)]);
      if (!connection) {
        const error = 'The graph connector is not connected';
        return { ...failed(error), connected: false, shared: failedShared(error) };
      }
      // A drawing swapped for a new revision stays linked at the old one too. Only the pack's own must be there.
      const expected = inPack.length ? inPack.map(([number, revision]) => designId({ number, revision })) : linked;
      const earlier = new Set(all.filter((d) => {
        const linkedRevision = doc.drawings[upper(d.number)];
        return linkedRevision && upper(linkedRevision) !== upper(d.revision);
      }).map(designId));
      const query = { cloudId, issueId: who.issueId, now: now() };
      const linkedRead = async () => {
        const answer = await within(graphTimeout, readGraph({ ...query, expected }));
        // The graph may still be catching up, or have lost a drawing. Writing again next time repairs that.
        if (answer.error && who.canEdit) await connector.writeAgain(who.issueKey);
        return answer;
      };
      const sharedRead = async () => within(graphTimeout, readShared({ ...query, issueKey: who.issueKey, register: all }));
      const [result, others] = await Promise.all([linkedRead().catch(orFailed(failed)), sharedRead().catch(orFailed(failedShared))]);
      const current = new Set(inPack.length ? expected : []);
      // The graph can keep a link long after Catena took it away. Designs of other apps are not ours to judge.
      const gone = new Set(all.filter((d) => !Object.hasOwn(doc.drawings, upper(d.number))).map(designId).filter((id) => !linked.includes(id)));
      const items = result.items.filter((item) => !gone.has(item?.externalId))
        .map((item) => ({ ...item, earlier: earlier.has(item?.externalId), inPack: current.has(item?.externalId) }));
      return { ...result, state: result.state === 'found' && result.items.length && !items.length ? 'none' : result.state, items, writeError, shared: others };
    } catch (error) {
      return { ...orFailed(failed)(error), writeError, shared: failedShared('The graph read failed or timed out') };
    }
  }

  return {
    load,

    // Only a Jira administrator, checked on the server, for the project this work order is in.
    async turnOn({ context }) {
      await turnOnHere(context);
      return load({ context });
    },

    async saveDetails({ payload, context }) {
      const who = await authorise(context, 'EDIT_ISSUES');
      const { details, error } = readDetails(payload, (await store.get('people', 'main'))?.body.people);
      if (error) return { error };
      const { doc, version } = await read(who.issueId, who.issueKey);
      // Saving the same details again must not void the approval.
      const { updatedAt, ...previous } = doc.details ?? {};
      const unchanged = JSON.stringify(previous) === JSON.stringify(details);
      // The form was filled in from what was saved then, so saving it now would undo what someone else saved since.
      if (!unchanged && (payload.updatedAt ?? null) !== (updatedAt ?? null)) return { error: CHANGED_SINCE };
      // A different asset has different drawings, so the old links are dropped.
      const drawings = doc.details?.assetKey === details.assetKey ? doc.drawings : {};
      const next = { ...doc, drawings, details: { ...details, updatedAt: unchanged ? updatedAt : now().toISOString() }, snapshot: unchanged ? doc.snapshot : null };
      const saved = await store.save('pack', who.issueId, next, version);
      // Also when nothing changed, so saving again repairs a record that was missed.
      const recheck = await moveWindow(store, who.issueId, who.issueKey, details, { recipes: pack.recipes, at: now().toISOString() });
      if (recheck) await checkEvidence(recheck);
      return assemble(who, { doc: next, version: saved });
    },

    // The browser names the drawing; the revision comes from the register.
    async swapDrawing({ payload, context }) {
      const who = await authorise(context, 'EDIT_ISSUES');
      const number = upper(payload?.number);
      const { doc, version } = await read(who.issueId, who.issueKey);
      const current = (await store.get('register', 'main'))?.body.drawings
        .find((d) => d.status === 'issued' && upper(d.number) === number);
      if (!Object.hasOwn(doc.drawings, number) || !current) return { error: 'That drawing has no current revision to swap in.' };
      const next = { ...doc, drawings: { ...doc.drawings, [number]: current.revision } };
      const saved = await store.save('pack', who.issueId, next, version);
      return assemble(who, { doc: next, version: saved });
    },

    // The same for a procedure page: link the version that is current now, or only the expected one if it is given.
    async relinkProcedure({ payload, context }) {
      const who = await authorise(context, 'EDIT_ISSUES');
      const { doc, version } = await read(who.issueId, who.issueKey);
      const page = (await readPages(false)).items.find((p) => p.id === payload?.id);
      if (!page) return { error: 'That procedure page cannot be read.' };
      if (payload.expectedVersion != null && payload.expectedVersion !== page.currentVersion) return { error: `That procedure page is at version ${page.currentVersion} by now.` };
      const next = { ...doc, procedure: { ...doc.procedure, [page.id]: { name: page.name, version: page.currentVersion } } };
      const saved = await store.save('pack', who.issueId, next, version);
      return assemble(who, { doc: next, version: saved });
    },

    // Drops the link to a page or drawing that is gone, which nothing else could ever make current again.
    // The minimum number of documents still applies, and one that comes back is linked again.
    async dropLink({ payload, context }) {
      const who = await authorise(context, 'EDIT_ISSUES');
      const kind = payload?.kind;
      const id = String(payload?.id ?? '');
      if (kind !== 'procedure' && kind !== 'drawings') return { error: 'Choose a link from this pack.' };
      const { doc, version } = await read(who.issueId, who.issueKey);
      if (!doc.details || !Object.hasOwn(doc[kind], id)) return { error: 'That link is not in this pack.' };
      const UNSURE = 'The source could not be read completely, so the link stays. Try again later.';
      if (kind === 'procedure') {
        // Read as the app too: a page this person may not see is not gone.
        for (const pages of [await readPages(false), await readPages(true)]) {
          if (!['found', 'none'].includes(pages.state)) return { error: UNSURE };
          if (pages.items.some((p) => p.id === id)) return { error: 'That page still exists, so its link stays.' };
        }
      } else {
        const source = drawingsSource((await store.get('register', 'main'))?.body, doc.details.assetKey, doc.drawings);
        if (source.state !== 'found') return { error: UNSURE };
        if (source.items.find((d) => upper(d.number) === id)?.currentRevision !== null) return { error: 'That drawing has an issued revision, so its link stays.' };
      }
      const { [id]: link, ...links } = doc[kind];
      const entry = {
        kind, id, by: who.accountId, at: now().toISOString(),
        label: kind === 'procedure' ? `${link.name}, version ${link.version}` : `${id} Rev ${link}`,
      };
      const next = { ...doc, [kind]: links, dropped: [...(doc.dropped ?? []), entry] };
      const saved = await store.save('pack', who.issueId, next, version);
      return assemble(who, { doc: next, version: saved });
    },

    async override({ payload, context }) {
      const who = await authorise(context, 'ADMINISTER_PROJECTS');
      const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
      if (!reason || reason.length > 500) return { error: 'Give a reason of 1 to 500 characters.' };
      const { doc, version } = await read(who.issueId, who.issueKey);
      const at = now().toISOString();
      const blocking = judge(who.issueId, doc, await readStored(store), await readPages(false), at).blocks.map((b) => b.key);
      // Only problems the admin was shown and that still exist are covered.
      const covers = blocking.filter((key) => Array.isArray(payload.covers) && payload.covers.includes(key));
      if (!covers.length) return { error: 'There is nothing to override. Reload the pack.' };
      const entry = { by: who.accountId, at, reason, isAdmin: true, covers };
      const next = { ...doc, overrides: [...doc.overrides, entry] };
      const saved = await store.save('pack', who.issueId, next, version);
      return assemble(who, { doc: next, version: saved });
    },

    // The pack's drawings in the Teamwork Graph, and the other work orders on them. Each read can fail alone.
    // Kept apart from load so it can never change the release verdict.
    async graph({ context }) {
      const who = await authorise(context, 'BROWSE_PROJECTS');
      const reading = Promise.all([read(who.issueId, who.issueKey), store.get('register', 'main')])
        .then(([{ doc }, register]) => ({ doc, all: register?.body.drawings ?? [] }));
      const orElse = (label, fallback) => (error) => {
        if (needsConsent(error)) throw error;
        console.error(label, { name: error.name });
        return fallback;
      };
      const links = async () => {
        const { doc, all } = await reading;
        return within(graphTimeout, readStoredLinks({ linksOf: connector.linksOf, inPack: doc.drawings, register: all }));
      };
      const [{ shared: graph, ...result }, stored] = await Promise.all([
        fromGraph(who, context.cloudId, reading),
        links().catch(orElse('Stored links not read', { byKey: new Map(), read: new Set(), partial: false, error: 'The links Catena keeps could not be read' })),
      ]);
      const inPack = await reading.then(({ doc }) => doc.drawings, () => ({}));
      const rows = stillLinked(graph.items, stored, inPack);
      // An empty list means nothing while the pack's own drawings could not be read from the graph.
      const unconfirmed = !rows.length && !graph.error && result.error;
      const graphError = unconfirmed ? 'The pack drawings could not be confirmed in the graph' : graph.error;
      // A graph that is only late did answer, so the list is unfinished and not unread.
      const late = unconfirmed && result.state === 'incomplete';
      const name = async () => nameOrders({
        client: api.asUser(), route, issueId: who.issueId, enabled: await enabledIds(store), graph: { items: rows }, stored,
      });
      // Shorter than the graph's own limit: this comes after a write and a read, and all three must fit in one call.
      const named = await within(Math.min(graphTimeout, 5000), name())
        .catch(orElse('Other work orders not read', { items: [], finished: 0, partial: false, error: 'Jira could not be asked about the other work orders' }));
      const errors = [graphError, stored.error, named.error].filter(Boolean);
      const { items, finished, partial } = named;
      const unread = stored.error || named.error || (graphError && !late);
      const nothing = partial || late ? 'incomplete' : 'none';
      return {
        ...result,
        shared: {
          state: items.length ? 'found' : unread ? 'not-connected' : nothing,
          source: [!graphError && 'the Teamwork Graph', !stored.error && "Catena's own links"].filter(Boolean).join(' and '),
          at: now().toISOString(), items, finished, partial, errors,
          // A swap keeps the link to the old revision, and a link that could not be looked up may be gone.
          maybeOld: Boolean(items.length && (stored.error || stored.partial))
            || items.some((o) => { const on = [...o.drawings, ...o.stored]; return !on.length || on.some((d) => d.superseded); }),
        },
      };
    },

    // What Jira Assets says this work order is on. It fills in an empty form and shows a difference.
    // It never changes the pack or the release verdict.
    async assets({ context }) {
      const who = await authorise(context, 'BROWSE_PROJECTS');
      const orElse = (label, fallback) => (error) => {
        if (needsConsent(error)) throw error;
        console.error(label, { name: error.name });
        return fallback;
      };
      const [{ assets, orders, error }, known] = await Promise.all([
        within(graphTimeout, readAssets({ cloudId: context.cloudId, issueId: who.issueId, issueKey: who.issueKey }))
          .catch(orElse('Assets not read', { assets: [], orders: [], error: 'The graph read failed or timed out' })),
        store.get('register', 'main').then((r) => new Set((r?.body.drawings ?? []).flatMap((d) => d.assetKeys).map(upper))),
      ]);
      // An asset counts as one of Catena's only by a key the drawing register uses.
      const items = assets.map((a) => ({ ...a, key: [a.label, a.objectKey].map(upper).find((key) => known.has(key)) ?? null }));
      const keys = [...new Set(items.map((a) => a.key))];
      const named = !orders.length ? { items: [], finished: 0, partial: false } : await within(graphTimeout, enabledIds(store).then((enabled) => nameOrders({
        client: api.asUser(), route, issueId: who.issueId, enabled,
        graph: { items: orders.map((key) => ({ key, drawings: [] })) }, stored: { byKey: new Map(), partial: false },
      }))).catch(orElse('Work orders on the asset not read', { items: [], finished: 0, partial: false, error: 'Jira could not be asked about the other work orders' }));
      return {
        state: items.length ? 'found' : error ? 'not-connected' : 'none',
        source: 'Jira Assets through the Teamwork Graph', at: now().toISOString(), items,
        suggested: !error && keys.length === 1 ? keys[0] : null,
        orders: named.items.map(({ key, summary }) => ({ key, summary })), finished: named.finished,
        errors: [error, named.error, named.partial && 'There are too many work orders to look at all of them'].filter(Boolean),
      };
    },

    async validate(event) {
      try {
        const project = await projectOf(api.asApp(), route, String(event.issue.id));
        if (!(await enabledIds(store)).has(project.id)) return { result: false, errorMessage: RELEASE_OFF };
        const found = await store.get('pack', String(event.issue.id));
        const doc = found?.body ?? emptyPack(event.issue.key);
        const result = await judgeStored(String(event.issue.id), doc);
        const lines = result.blocks.map((b) => b.text);
        return result.ok ? { result: true } : { result: false, errorMessage: siteTimes([...new Set(lines)].join(' '), doc.details?.timeZone) };
      } catch (error) {
        console.error('Release validator failed', { name: error.name });
        return { result: false, errorMessage: UNCHECKED };
      }
    },
  };
}
