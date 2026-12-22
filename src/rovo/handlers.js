// What the Rovo agent may read, and the few changes in changes.js. It answers with the panel's and the desk's own
// results, as the person asking. The reads get a store that cannot save. Inputs come from a language model, so each is checked as if a stranger had typed it.
import { isAssetKey } from '../assets/index.js';
import { demoId } from '../demo/register.js';
import { createDeskHandlers } from '../desk/handlers.js';
import { byUrgency, listNote, lostNote, unread, where } from '../desk/list.js';
import { UserError, needsConsent, safely } from '../errors.js';
import { REFUSED } from '../pack/access.js';
import { OLDER_CHECK, chainOf, closedOf } from '../pack/chain.js';
import { createPackHandlers } from '../pack/handlers.js';
import { nameOrders } from '../pack/sharedOrders.js';
import { issuedFor } from '../pack/sources.js';
import { OFF, enabledIds } from '../projects.js';
import { HIDDEN_PROBLEM } from '../rules/certificates.js';
import { labelOf } from '../rules/label.js';
import { STATE_LABEL } from '../rules/release.js';
import { siteTimes } from '../rules/time.js';
import { remember } from '../storage/remember.js';
import { findRecord, keysOf } from '../workOrder.js';
import { createChanges } from './changes.js';

const NOT_FOUND = 'No work order with this key was found, or you cannot see it.';
const NO_SPACE = 'No space was found that you can see and where Catena is on.';
const MAX_ROWS = 50;
// Rovo refuses an answer over 1 MB, wrapper included.
const MAX_BYTES = 900_000;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,63}-[1-9]\d{0,17}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;
const NUMBER = /^[^\p{C}]{1,100}$/u;

const upper = (v) => String(v ?? '').trim().toUpperCase();
const blank = (v) => v == null || (typeof v === 'string' && !v.trim());
const keyIn = (value) => (typeof value === 'string' && ISSUE_KEY.test(upper(value)) ? upper(value) : null);

// No save at all, so a write that slips in fails instead of changing the site.
const readOnly = ({ get, getMany, list }) => remember({ get, getMany, list });

// The panel names certificates to people who may edit. The reasons given here never do, whoever asks. Text that a
// person typed, such as an administrator's reason for an override, passes through as it is.
const NAMES_NOBODY = /^people:(role-.*|register|unnamed)$/;
const withoutCertificates = (result) => ({
  ...result,
  blocks: result.blocks.map((b) => (b.rule === 'people' && !NAMES_NOBODY.test(b.id) ? { ...b, text: HIDDEN_PROBLEM } : b)),
});

const cut = (rows, note = null) => ({
  total: rows.length,
  items: rows.slice(0, MAX_ROWS),
  note: [rows.length > MAX_ROWS ? `Only the first ${MAX_ROWS} of ${rows.length} are listed.` : null, note].filter(Boolean).join(' ') || null,
});

const gapRow = (g) => ({
  workOrder: g.workOrderKey, asset: where(g), type: labelOf(g.type), state: g.state,
  reason: g.why && siteTimes(g.why, g.timeZone),
  openedAt: siteTimes(g.openedAt, g.timeZone),
  nextLimit: g.next ? { type: labelOf(g.next.type), due: siteTimes(g.next.dueAt, g.timeZone) } : null,
});
const updateRow = (u) => ({ workOrder: u.workOrderKey, asset: where(u), title: u.title, dueDate: u.dueDate, overdue: u.overdue });

function openItems(desk, wanted) {
  const list = (name, rows, toRow) => {
    const mine = rows.filter(wanted);
    const incomplete = desk.cut.includes(name) || desk.cut.includes('work orders');
    const state = unread(desk, name) ? 'not connected' : mine.length ? 'found' : incomplete ? 'incomplete' : 'none found';
    return { state, ...cut(mine.map(toRow), listNote(desk, name, mine.length, mine.length)) };
  };
  return {
    openGaps: list('gaps', byUrgency(desk.gaps), gapRow),
    asBuiltOwed: list('as-built updates', desk.updates, updateRow),
  };
}

export function createRovoHandlers({ api, route, store, pack, demoMode, now = () => new Date(), demoStatus = () => null, checkEvidence }) {
  const clockNote = () => {
    const time = demoStatus()?.demoTime;
    return time ? `Demo mode: the clock is simulated and stands at ${time}.` : null;
  };

  const deskOf = (db, accountId, projectId) => createDeskHandlers({ api, route, store: db, now, demoStatus })
    .deskLoad({ context: { accountId, extension: { project: { id: projectId } } } });

  // The spaces where Catena is on and this person may browse, asked of Jira as that person.
  async function spaces(db) {
    const on = await enabledIds(db);
    if (!on.size) return [];
    const res = await api.asUser().requestJira(route`/rest/api/3/permissions/project`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ permissions: ['BROWSE_PROJECTS'] }),
    });
    if (!res.ok) throw new UserError(`Jira could not say which spaces you can see (status ${res.status}).`);
    return ((await res.json()).projects ?? []).map((p) => ({ id: String(p.id), key: p.key })).filter((p) => on.has(p.id));
  }

  // The work order asked about, as this person sees it in Jira.
  async function orderIn(payload) {
    // Only a key left out means the work order on screen. A wrong one must not be answered with another work order.
    const onScreen = keyIn(payload.context?.jira?.issueKey);
    const key = blank(payload.workOrderKey) ? onScreen : keyIn(payload.workOrderKey);
    if (!key) throw new UserError('Give the key of the work order, or open the work order on its own page and ask again.');
    // A model may fill in a key nobody typed, so the answer says when it is not about the work order on screen.
    const elsewhere = onScreen && onScreen !== key ? `This is about ${key}. The work order on screen is ${onScreen}.` : null;
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=project`);
    if ([400, 401, 403, 404].includes(res.status)) throw new UserError([NOT_FOUND, elsewhere && `The work order on screen is ${onScreen}.`].filter(Boolean).join(' '));
    if (!res.ok) throw new UserError(`Jira could not read the work order just now (status ${res.status}).`);
    const { id, key: current, fields } = await res.json();
    return { issue: { id: String(id), key: current }, projectId: String(fields?.project?.id), elsewhere };
  }

  const loadPack = (db, context) => createPackHandlers({ api, route, store: db, pack, demoMode, now, demoStatus, readOnly: true }).load({ context });

  const getWorkPack = async (payload, accountId) => workPack(await orderIn(payload), accountId);

  async function workPack({ issue, projectId, elsewhere }, accountId) {
    const db = readOnly(store);
    const data = await loadPack(db, { accountId, extension: { issue } });
    if (data.off) return { workOrder: issue.key, error: OFF };
    const checkedAt = siteTimes(now().toISOString(), data.details?.timeZone);
    if (!data.details) {
      return { workOrder: issue.key, headline: 'No work details yet', verdict: data.result.verdict, reasons: cut(data.result.blocks.map((b) => b.text)), checkedAt, note: [elsewhere, clockNote()].filter(Boolean).join(' ') || null };
    }
    const { timeZone, assetKey, local } = data.details;
    const time = (text) => siteTimes(text, timeZone);
    const result = withoutCertificates(data.result);
    const chain = chainOf({ ...data, result });
    const closed = data.evidence === 'accepted' ? closedOf(data, timeZone) : null;
    const open = await deskOf(db, accountId, projectId).then((desk) => {
      if (desk.off) throw new Error('off');
      return openItems(desk, (row) => row.workOrderKey === issue.key);
    }).catch((error) => {
      if (needsConsent(error)) throw error;
      console.error('Open items not read', { name: error.name });
      const unknown = { state: 'not connected', total: null, items: [], note: 'Could not be read.' };
      return { openGaps: unknown, asBuiltOwed: unknown };
    });
    const sources = new Map(result.sources.map((s) => [s.link, s]));
    return {
      workOrder: issue.key,
      asset: assetKey,
      window: `${local.start} to ${local.end} (${timeZone})`,
      headline: (closed ?? chain).title,
      // Once the work is closed the panel shows no release result, so there is none to repeat.
      verdict: closed ? 'closed' : data.jiraRefuses ? 'blocked' : result.verdict,
      closedAt: closed?.at ?? null,
      reasons: closed ? cut([]) : cut((data.jiraRefuses ?? result.blocks.map((b) => b.text)).map(time)),
      checks: closed ? cut(closed.left) : cut([
        ...result.warnings.map((w) => time(w.text)),
        ...(data.approvalUnread ? ['Jira could not be read just now, so the approval was not checked again.'] : []),
        ...(data.evidence === 'unknown' ? ['Catena could not read whether this work is already closed.'] : []),
      ]),
      links: chain.rows.map(({ link, name, word }) => {
        const s = sources.get(link);
        return { link: name, state: s ? STATE_LABEL[s.state] : null, result: closed ? null : word, source: s?.source ?? null, asOf: s?.at ? time(s.at) : null };
      }),
      drawings: cut(data.drawings.map(({ number, title, revision, currentRevision }) => ({ number, title: title ?? null, revision, currentRevision }))),
      procedures: cut(data.procedure.map(({ name, linkedVersion, currentVersion }) => ({ name, linkedVersion, currentVersion }))),
      people: cut(data.people.map(({ name, role }) => ({ name, role: labelOf(role) }))),
      override: data.override ? { at: time(data.override.at), reason: data.override.reason } : null,
      ...open,
      checkedAt,
      note: [elsewhere, !closed && data.jiraRefuses ? OLDER_CHECK : null, clockNote()].filter(Boolean).join(' ') || null,
    };
  }

  async function findDrawings(payload) {
    const { assetKey, drawingNumber } = payload;
    if (blank(assetKey) && blank(drawingNumber)) throw new UserError('Give an asset key, a drawing number or both.');
    if (!blank(assetKey) && !isAssetKey(assetKey)) throw new UserError('That is not a valid asset key. An example is CV-3.');
    if (!blank(drawingNumber) && !(typeof drawingNumber === 'string' && NUMBER.test(drawingNumber))) throw new UserError('That is not a valid drawing number. An example is FP-201.');
    const db = readOnly(store);
    // The register belongs to no space, and its drawings in the Teamwork Graph can be read by the whole site. So this
    // only asks that the person can use Catena somewhere.
    if (!(await spaces(db)).length) throw new UserError(NO_SPACE);
    const register = (await db.get('register', 'main'))?.body;
    const source = 'Catena register';
    if (!Array.isArray(register?.drawings)) return { state: 'not connected', source, asOf: null, ...cut([]) };
    const current = issuedFor(register.drawings);
    const rows = register.drawings
      .filter((d) => (blank(drawingNumber) || upper(d.number) === upper(drawingNumber)) && (blank(assetKey) || d.assetKeys.includes(upper(assetKey))))
      .sort((a, b) => upper(a.number).localeCompare(upper(b.number)) || String(b.issuedDate).localeCompare(String(a.issuedDate)))
      .map((d) => {
        const issued = current.get(upper(d.number))?.revision ?? null;
        return {
          number: d.number, title: d.title, revision: d.revision, status: d.status, issuedDate: d.issuedDate,
          isCurrent: d.status === 'issued' && d.revision === issued, currentRevision: issued, assetKeys: d.assetKeys,
          // A demo drawing has no page of its own to open.
          ...(demoId(d.url) ? { url: null, demo: true } : { url: d.url }),
        };
      });
    return { state: rows.length ? 'found' : 'none found', source, asOf: register.loadedOn ?? null, ...cut(rows) };
  }

  // Open means not finished in Jira. Only what the pack itself holds counts, so a link left in the graph does not.
  async function findAffectedWorkOrders(payload) {
    const { drawingNumber } = payload;
    if (!(typeof drawingNumber === 'string' && NUMBER.test(drawingNumber) && !blank(drawingNumber))) throw new UserError('Give the drawing number, for example FP-201.');
    const db = readOnly(store);
    if (!(await spaces(db)).length) throw new UserError(NO_SPACE);
    const number = upper(drawingNumber);
    const base = { drawing: number, source: 'Catena work packs and Jira', checkedAt: siteTimes(now().toISOString()) };
    try {
      const [packs, enabled, register] = await Promise.all([db.list('pack'), enabledIds(db), db.get('register', 'main')]);
      const byKey = new Map(packs.items.filter((p) => Object.hasOwn(p.body.drawings ?? {}, number))
        .map((p) => [p.id, [{ number, revision: p.body.drawings[number], pack: p }]]));
      const { items, finished, partial } = await nameOrders({ client: api.asUser(), route, enabled, graph: { items: [] }, stored: { byKey, partial: packs.truncated } });
      const all = register?.body.drawings;
      const current = Array.isArray(all) ? issuedFor(all).get(number)?.revision ?? null : null;
      // Jira can still have an order open whose work is closed here. Only those listed are looked up, in one read.
      const listed = items.slice(0, MAX_ROWS);
      await db.getMany('evidence', listed.flatMap(({ key, stored: [held] }) => keysOf(held.pack.body, key)));
      const closed = new Set();
      for (const { key, stored: [held] } of listed) {
        if ((await findRecord(db, held.pack.id, key, held.pack.body))?.body.status === 'accepted') closed.add(key);
      }
      const rows = items.map(({ key, stored: [held] }) => ({
        workOrder: key, state: closed.has(key) ? 'work closed in Catena' : 'open', revisionHeld: held.revision, currentRevision: current, isCurrent: current === null ? null : upper(held.revision) === upper(current),
      }));
      const notes = [
        partial && 'There are too many work orders to look at all of them, so some may be missing.',
        !Array.isArray(all) ? 'The drawing register could not be read, so the current revision is not known.'
          : !all.some((d) => upper(d.number) === number) ? 'The register has no drawing with this number.'
            : current === null && 'The register has no issued revision of this drawing.',
        finished > 0 && `Left out because they are finished in Jira: ${finished}.`,
      ].filter(Boolean).join(' ');
      return { ...base, state: rows.length ? 'found' : partial ? 'incomplete' : 'none found', currentRevision: current, ...cut(rows, notes) };
    } catch (error) {
      if (needsConsent(error)) throw error;
      console.error('Affected work orders not read', { name: error.name });
      return { ...base, state: 'not connected', currentRevision: null, total: null, items: [], note: 'The work orders could not be read just now. This does not mean that there are none.' };
    }
  }

  async function listOpenItems(payload, accountId) {
    const { projectKey } = payload;
    if (!blank(projectKey) && !(typeof projectKey === 'string' && PROJECT_KEY.test(upper(projectKey)))) throw new UserError('That is not a valid project key. An example is WO.');
    const db = readOnly(store);
    const seen = await spaces(db);
    const space = blank(projectKey) ? seen[0] : seen.find((p) => p.key === upper(projectKey));
    if (!space) throw new UserError(NO_SPACE);
    const desk = await deskOf(db, accountId, space.id);
    if (desk.off) throw new UserError(NO_SPACE);
    return {
      project: blank(projectKey) ? null : space.key,
      ...openItems(desk, (row) => blank(projectKey) || row.workOrderKey.startsWith(`${space.key}-`)),
      note: [lostNote(desk.lost), clockNote()].filter(Boolean).join(' ') || null,
      checkedAt: siteTimes(desk.at),
    };
  }

  const changes = createChanges({ api, route, pack, demoMode, now, checkEvidence });

  // Only the changes get the store that can save. A preview reads through one that cannot, and never passes a code on.
  const changing = (name, previewOnly = false) => async (payload, accountId) => {
    const order = await orderIn(payload);
    const { issue, elsewhere } = order;
    const db = previewOnly ? readOnly(store) : remember(store);
    const context = { accountId, extension: { issue } };
    const data = await loadPack(readOnly(db), context);
    if (data.off) return { workOrder: issue.key, changed: false, error: OFF };
    const answer = await changes[name](previewOnly ? { ...payload, confirmCode: null } : payload, { db, readOnly, data, context, issue });
    const note = [elsewhere, clockNote()].filter(Boolean).join(' ') || null;
    if (!answer.changed) return { workOrder: issue.key, ...answer, note };
    const after = await workPack(order, accountId).catch((error) => {
      console.error('Work pack not read after a change', { name: error.name });
      return { error: 'The change was saved, but the work pack could not be read afterwards. Ask for it again.' };
    });
    return { workOrder: issue.key, ...answer, note, workPack: after };
  };

  async function previewChange(payload, accountId) {
    const name = String(payload.change ?? '').trim().toLowerCase();
    if (!Object.hasOwn(changes, name)) throw new UserError(`Only these changes can be made here: ${Object.keys(changes).join(', ')}. A person does everything else on the Catena panel or in Jira.`);
    return changing(name, true)(payload, accountId);
  }

  // The agent gets a refusal as an answer it can repeat. Only a consent request may leave as an error.
  const action = (name, run) => async (payload, context) => {
    try {
      const answer = await safely(name, async () => {
        const accountId = context?.principal?.accountId ?? context?.accountId;
        if (typeof accountId !== 'string' || !accountId) throw new UserError('Catena could not tell who is asking.');
        return run(payload ?? {}, accountId);
      })();
      return Buffer.byteLength(JSON.stringify(answer)) > MAX_BYTES ? { error: 'The answer is too long. Ask for something narrower.' } : answer;
    } catch (error) {
      if (needsConsent(error)) throw error;
      return { error: error.message === REFUSED ? NOT_FOUND : error.message };
    }
  };

  return {
    getWorkPack: action('getWorkPack', getWorkPack),
    findDrawings: action('findDrawings', findDrawings),
    listOpenItems: action('listOpenItems', listOpenItems),
    findAffectedWorkOrders: action('findAffectedWorkOrders', findAffectedWorkOrders),
    previewChange: action('previewChange', previewChange),
    setWorkDetails: action('setWorkDetails', changing('set-work-details')),
    useCurrentRevision: action('useCurrentRevision', changing('use-current-revision')),
    reportGap: action('reportGap', changing('report-gap')),
    escalateGap: action('escalateGap', changing('escalate-gap')),
    recordFieldChange: action('recordFieldChange', changing('record-field-change')),
  };
}
