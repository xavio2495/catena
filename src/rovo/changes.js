// The few changes the Rovo agent may make, each through the panel's own handler and as the person asking.
//
// Nothing changes without a code from a preview, and the code only fits the same person, the same change and the same
// stored facts. That guards against stale and altered changes. It does not prove that a person said yes: a model could
// skip the wait and send the code by itself. Rovo Chat was seen to ask the person before each action that changes
// something, but Atlassian does not promise it. So only changes that can be set again on the panel, or that make
// Catena stricter, belong here: never a release, an approval, an override, a review decision, a closure or a "yes".
import { createHash } from 'node:crypto';
import { UserError, needsConsent } from '../errors.js';
import { createPackHandlers } from '../pack/handlers.js';
import { linkDrawings } from '../pack/sources.js';
import { createReviewHandlers } from '../review/handlers.js';
import { labelOf } from '../rules/label.js';
import { siteTimes } from '../rules/time.js';
import { remember } from '../storage/remember.js';
import { belongs, findRecord, keysOf } from '../workOrder.js';

const CHANGED = 'This changed since the preview, or the code is not from this preview. Nothing was changed. Here is the present preview.';
const next = (action) => `Nothing has changed yet. Show this preview to the person and wait. Only after they answer yes in a new message, call ${action} with the same inputs and this confirmCode.`;
const UNSURE = 'Catena could not confirm that the change was saved. Look at the work pack before you try again.';
const PERSON_ONLY = 'Only a person can answer yes, on the Catena panel of the work order. Here the answer can only be no.';

const upper = (v) => String(v ?? '').trim().toUpperCase();
const blank = (v) => v == null || !String(v).trim();
const typed = (v) => String(v).trim().slice(0, 100);
const names = (drawings) => Object.entries(drawings).map(([number, revision]) => `${number} Rev ${revision}`).join(', ');

// Runs the handler up to its first save, so a preview has passed every check of the real change. Returns that save.
async function firstSave(db, run) {
  const stop = new Error('preview');
  let planned;
  const save = async (kind, id, body, version) => {
    planned = { kind, body, version };
    throw stop;
  };
  try {
    const { error } = await run(remember({ get: db.get, getMany: db.getMany, list: db.list, save }));
    if (error) throw new UserError(error);
  } catch (error) {
    if (error !== stop) throw error;
  }
  if (!planned) throw new Error('nothing to preview');
  return planned;
}

// Each change gives run(db, newId), the handler's call, and tell(planned): what changes, what follows from it, and what the
// code must fit besides the version of the saved document.
export function createChanges({ api, route, pack, demoMode, now, checkEvidence }) {
  const packOn = (store) => createPackHandlers({ api, route, store, pack, demoMode, now, checkEvidence });
  // The agent never gets a link to an evidence file.
  const reviewOn = (store, newId) => createReviewHandlers({ api, route, store, pack, demoMode, now, newId, fos: { createDownloadUrl: async () => null } });

  const recordOf = (db, issue) => findRecord(db, issue.id, issue.key);

  // Every gap or update this work order has had. One that has closed since makes another code, and so another new row.
  async function historyOf({ db, issue }, kind) {
    const keys = keysOf((await db.get('pack', issue.id))?.body, issue.key);
    return (await db.list(kind)).items.filter((r) => belongs(r.body, issue.id, keys)).map((r) => [r.id, r.body.status]);
  }

  async function setWorkDetails(payload, { data, db, context, issue }) {
    const old = data.details;
    const nameOf = (id) => data.choices.find((p) => p.id === id)?.name ?? `${id} (record missing)`;
    const people = blank(payload.people) ? old?.people ?? [] : String(payload.people).split(/[,;\n]/).filter((n) => n.trim()).map((name) => {
      const found = data.choices.filter((p) => upper(p.name) === upper(name));
      if (found.length !== 1) throw new UserError(`${found.length ? 'More than one contractor record has' : 'No contractor record has'} the name "${typed(name)}". Give the full name as recorded, or choose the person on the panel.`);
      return found[0].id;
    });
    const time = (v) => String(v).trim().replace(/^(\d{4}-\d\d-\d\d)T/, '$1 ');
    const input = {
      assetKey: blank(payload.asset) ? old?.assetKey : payload.asset,
      start: blank(payload.start) ? old?.local.start : time(payload.start),
      end: blank(payload.end) ? old?.local.end : time(payload.end),
      timeZone: blank(payload.timeZone) ? old?.timeZone : payload.timeZone,
      people, updatedAt: old?.updatedAt ?? null,
    };
    const [record, register] = [await recordOf(db, issue), (await db.get('register', 'main'))?.body];
    return {
      run: (store) => packOn(store).saveDetails({ payload: input, context }),
      tell({ body: { details: { updatedAt, ...details } } }) {
        const list = (ids) => ids?.map(nameOf).join(', ') || 'nobody';
        const changes = [
          ['Asset', old?.assetKey, details.assetKey], ['Start', old?.local.start, details.local.start], ['End', old?.local.end, details.local.end],
          ['Time zone', old?.timeZone, details.timeZone], ['People', old && list(old.people), list(details.people)],
        ].filter(([, from, to]) => from !== to).map(([what, from, to]) => `${what}: ${from ?? 'not set'} -> ${to}`);
        const links = linkDrawings(register, details.assetKey, {});
        const drawings = Object.keys(links).length ? `The drawings of ${details.assetKey} are linked: ${names(links)}.` : `The register has no issued drawing of ${details.assetKey}.`;
        return {
          changes,
          effects: [
            ...(old?.assetKey === details.assetKey ? [] : [
              ...(old ? [`The drawings linked for ${old.assetKey} are dropped: ${data.drawings.map((d) => `${d.number} Rev ${d.revision}`).join(', ') || 'none'}.`] : []), drawings]),
            ...(old ? ['An approval or an override given before this change no longer counts.'] : []),
            ...(record ? ['The open field record takes the new window and keeps its asset and people. Evidence that is in may be checked again.'] : []),
          ],
          fits: [details, old?.assetKey === details.assetKey ? null : links, record?.version ?? 0],
        };
      },
    };
  }

  async function useCurrentRevision(payload, { data, context }) {
    const all = [
      ...data.drawings.map((d) => ({
        name: `Drawing ${d.number}`, asked: d.number, from: `Rev ${d.revision}`, to: d.currentRevision && `Rev ${d.currentRevision}`,
        run: (store) => packOn(store).swapDrawing({ payload: { number: d.number }, context }),
      })),
      ...data.procedure.map((p) => ({
        name: `Procedure "${p.name}"`, asked: p.name, from: `version ${p.linkedVersion}`, to: p.currentVersion && `version ${p.currentVersion}`,
        run: (store) => packOn(store).relinkProcedure({ payload: { id: p.id, expectedVersion: p.currentVersion }, context }),
      })),
    ];
    const old = all.filter((x) => x.to && x.to !== x.from);
    const found = blank(payload.document) ? old : all.filter((x) => upper(x.asked) === upper(payload.document));
    if (blank(payload.document) && !old.length) throw new UserError('No drawing or procedure in this pack has a newer revision that Catena can read.');
    if (!found.length) throw new UserError(`"${typed(payload.document)}" is not in this pack. Give the drawing number or the name of the procedure as the pack has it.`);
    if (found.length > 1) throw new UserError(`More than one document fits. Say which one: ${found.map((x) => x.name).join('; ')}.`);
    const [one] = found;
    if (!one.to) throw new UserError(`${one.name} has no current revision that Catena can read.`);
    return {
      run: one.run,
      tell: () => ({
        changes: one.to === one.from ? [] : [`${one.name}: ${one.from} -> ${one.to}`],
        effects: ['The pack then counts this document as current. An approval already given still counts, so read what changed in the new one first.'],
        fits: [one.name, one.to],
      }),
    };
  }

  // This work order's own open gaps, as the panel lists them.
  async function ownGaps({ db, readOnly, context }) {
    const { gaps, truncated } = await reviewOn(readOnly(db)).reviewLoad({ context });
    if (truncated) throw new UserError('There are too many open items to read them all, so nothing can be changed here.');
    return gaps.filter((g) => g.own && !g.hidden);
  }

  async function reportGap(payload, at) {
    const own = await ownGaps(at);
    const history = await historyOf(at, 'gap');
    const record = await recordOf(at.db, at.issue);
    const input = { type: String(payload.gap ?? '').trim().toLowerCase().replace(/\s+/g, '-'), actual: payload.description };
    return {
      run: (store, newId) => reviewOn(store, newId).openGap({ payload: input, context: at.context }),
      tell: ({ body }) => ({
        changes: [`New open gap on ${body.assetKey}: ${labelOf(body.type)}, "${body.actual}"`],
        effects: [
          `It has these limits: ${body.limits.map((l) => l.label).join('; ')}.`,
          'It stays open until a reviewer accepts evidence that closes it. It cannot be taken back here.',
          ...(pack.conflictingGapTypes.includes(body.type) ? [`While it is open, other work orders on ${body.assetKey} cannot be released.`] : []),
          ...own.map((g) => `Already open on this work order: ${labelOf(g.type)}, "${g.actual}".`),
        ],
        fits: [body.type, body.actual, body.assetKey, history, record?.version ?? 0],
      }),
    };
  }

  async function escalateGap(payload, at) {
    if (!blank(payload.answer) && upper(payload.answer) !== 'NO') throw new UserError(PERSON_ONLY);
    const open = (await ownGaps(at)).flatMap((g) => g.limits.filter((l) => l.type === 'condition')
      .map((l) => ({ gap: g, limit: l, name: `${labelOf(g.type)}, "${g.actual}", opened ${siteTimes(g.openedAt, at.data.details?.timeZone)}: ${l.label}` })));
    if (!open.length) throw new UserError('This work order has no open gap with a condition that can be answered no.');
    const wanted = upper(payload.gap);
    const found = wanted ? open.filter((x, i) => [x.gap.type, labelOf(x.gap.type), x.gap.actual, i + 1].some((v) => upper(v) === wanted)) : open;
    if (found.length !== 1) throw new UserError(`Say which gap by its number: ${open.map((x, i) => `${i + 1}. ${x.name}`).join('; ')}`);
    const [{ gap, limit, name }] = found;
    return {
      run: (store) => reviewOn(store).attest({ payload: { gapId: gap.id, limitId: limit.id, answer: 'no' }, context: at.context }),
      tell: ({ body }) => ({
        changes: [`${name} The answer "no" is recorded in your name.`],
        effects: [(body.escalations ?? []).length > gap.escalations.length
          ? 'The gap escalates now, and Catena posts an internal comment on the work order.' : 'The gap has already escalated for this, so no new escalation follows.',
        'Only a person can answer yes later, on the panel.'],
        fits: [gap.id, limit.id],
      }),
    };
  }

  async function recordFieldChange(payload, at) {
    const history = await historyOf(at, 'update');
    const record = await recordOf(at.db, at.issue);
    return {
      run: (store, newId) => reviewOn(store, newId).fieldChange({ payload: { number: payload.document, note: payload.description }, context: at.context }),
      tell: ({ body }) => ({
        changes: [`New as-built update owed for ${body.number} Rev ${body.revision}, due ${body.dueDate}: "${body.note}"`],
        effects: ['It stays owed until a newer revision of the drawing is issued. It cannot be taken back here.'],
        fits: [body.number, body.revision, body.assetKey, body.note, body.dueDate, history, record?.version ?? 0],
      }),
    };
  }

  // at is { db, readOnly, data, context, issue }. db has read each row once, so the preview, the code and the change
  // itself go by the same versions, and a save made by anyone else in between is refused.
  const change = (action, prepare) => async (payload, at) => {
    const { db, data, issue, context } = at;
    if (!data.canEdit) throw new UserError('You do not have permission to change this work order.');
    if (data.evidence === 'accepted') throw new UserError('This work is closed, so nothing on it can be changed here.');
    if (data.evidence === 'unknown') throw new UserError('Catena could not read whether this work is already closed, so nothing can be changed just now.');
    const { run, tell } = await prepare(payload, at);
    const planned = await firstSave(db, run);
    const { changes, effects, fits } = tell(planned);
    if (!changes.length) return { changed: false, message: 'Nothing to change: the work order already has this.' };
    // Opening the panel saves the pack again with a new check. That voids no preview, so a pack counts by its facts.
    const { details, drawings, procedure, overrides } = (planned.kind === 'pack' && (await db.get('pack', issue.id))?.body) || {};
    const stored = planned.kind === 'pack' ? [details, drawings, procedure, overrides] : planned.version;
    const confirmCode = `C-${createHash('sha256').update(JSON.stringify([context.accountId, action, issue.id, planned.kind, stored, fits])).digest('hex').slice(0, 12).toUpperCase()}`;
    if (upper(payload.confirmCode) !== confirmCode) {
      return { changed: false, ...(blank(payload.confirmCode) ? {} : { message: CHANGED }), changes, effects, confirmCode, next: next(action) };
    }
    // Every check has passed by now, so any failure here may have come after a save.
    const failed = await run(db, () => confirmCode).then((answer) => answer?.error, (error) => {
      if (needsConsent(error)) throw error;
      console.error('Change not confirmed', { action, name: error?.name });
      return true;
    });
    if (failed) throw new UserError(failed === true ? UNSURE : `${failed} ${UNSURE}`);
    return { changed: true, changes };
  };

  // By the name each has in the manifest.
  return {
    'set-work-details': change('set-work-details', setWorkDetails),
    'use-current-revision': change('use-current-revision', useCurrentRevision),
    'report-gap': change('report-gap', reportGap),
    'escalate-gap': change('escalate-gap', escalateGap),
    'record-field-change': change('record-field-change', recordFieldChange),
  };
}
