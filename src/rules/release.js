import { HOUR, instant, isTimeZone } from './time.js';
import { words } from './label.js';
import { certKey, personProblems } from './certificates.js';

const LINKS = ['drawings', 'procedure', 'people', 'gaps'];
const CLOCK_SKEW = 5 * 60_000;
export const STATE_LABEL = { found: 'found', none: 'none found', stale: 'stale', 'not-connected': 'not connected' };

const text = (v) => typeof v === 'string' && v.trim() !== '';
const version = (v) => text(v) || Number.isFinite(v);
const revision = (v) => (text(v) ? v.trim().toUpperCase() : null);

/**
 * The single release rule, used by both the workflow validator and the panel. Never throws.
 * snapshot.override = { by, at, reason, isAdmin, covers: [block key] }. The caller must set isAdmin
 * from the platform's own permission check, never from anything the user sent.
 */
export function releaseCheck(snapshot, pack, now) {
  try {
    return check(snapshot, pack, now);
  } catch {
    const reason = { rule: 'snapshot', id: 'snapshot:unreadable', text: 'The pack data could not be read. Assemble the pack again.' };
    return { ok: false, verdict: 'blocked', blocks: [reason], warnings: [], sources: [], message: reason.text };
  }
}

function check(snapshot, pack, now) {
  const blocks = [];
  const warnings = [];
  // The key names the exact problem by its facts, never by its wording: the panel and the validator can word one problem differently.
  const block = (rule, id, text, facts = []) => blocks.push({ rule, id: `${rule}:${id}`, text, key: `${rule}|${JSON.stringify([id, ...facts])}` });
  const warn = (rule, id, text) => warnings.push({ rule, id: `${rule}:${id}`, text });
  const sources = [];
  const done = (override) => {
    const verdict = !blocks.length ? 'pass' : override ? 'overridden' : 'blocked';
    const message = blocks.map((b) => b.text).join(' ');
    return { ok: verdict !== 'blocked', verdict, blocks, warnings, sources, message };
  };

  const t = instant(now);
  if (!snapshot?.workOrder || !pack || Number.isNaN(t)) {
    block('snapshot', 'missing', 'The pack has not been assembled. Open the pack panel on this work order.');
    return done(false);
  }
  const { workOrder, timeZone } = snapshot;
  if (!text(workOrder.key) || !text(workOrder.assetKey)) block('snapshot', 'work-order', 'The work order or its asset is missing.');

  const taken = instant(snapshot.takenAt);
  const maxAge = (pack.snapshotMaxAgeHours ?? 24) * HOUR;
  if (!(t - taken <= maxAge && taken - t <= CLOCK_SKEW)) {
    block('snapshot', 'stale', `The pack snapshot (${snapshot.takenAt ?? 'no time'}) is out of date. Open the pack panel to assemble it again.`, [snapshot.takenAt]);
  } else if (workOrder.updatedAt != null && !(instant(workOrder.updatedAt) <= taken)) {
    block('snapshot', 'changed', 'The work order changed after the pack was assembled. Open the pack panel to assemble it again.', [workOrder.updatedAt]);
  }

  const start = instant(workOrder.window?.start);
  const end = instant(workOrder.window?.end);
  const windowOk = start < end && isTimeZone(timeZone);
  if (!windowOk) block('window', 'invalid', 'The work window or the site time zone is missing or not valid.', [workOrder.window?.start, workOrder.window?.end, timeZone]);
  else if (!(t < end)) block('window', 'ended', 'The work window has already ended.', [workOrder.window.end]);

  // Every source is reported with its state; an unknown or absent state counts as not connected.
  const items = {};
  for (const link of LINKS) {
    const src = snapshot[link] ?? {};
    const state = ['found', 'none', 'stale'].includes(src.state) ? src.state : 'not-connected';
    const list = Array.isArray(src.items) ? src.items : [];
    items[link] = state === 'not-connected' ? [] : list;
    // "found" must carry items and "none found" must not, or the list cannot be trusted.
    if ((src.items != null && !Array.isArray(src.items)) || (state === 'found' && !list.length) || (state === 'none' && list.length)) {
      block('source', `${link}-items`, `The ${link} list does not match its source state. Assemble the pack again.`, [state, list.length]);
    }
    const line = `${link}: ${STATE_LABEL[state]}${src.source ? ` (${src.source}${src.at ? `, ${src.at}` : ''})` : ''}`;
    sources.push({ link, state, source: src.source ?? null, at: src.at ?? null, text: line });
    if (state === 'not-connected') block('source', link, text(src.reason) ? src.reason : `The ${link} source is not connected, so ${link} could not be checked.`, [state]);
    if (state === 'stale') block('source', link, `The ${link} source is stale. Sync it and assemble the pack again.`, [state, src.at]);
  }
  const state = Object.fromEntries(sources.map((s) => [s.link, s.state]));

  for (const [link, kind] of [['drawings', 'drawing'], ['procedure', 'procedure']]) {
    const min = pack.documents.find((d) => d.kind === kind)?.min ?? 0;
    if (state[link] !== 'not-connected' && items[link].length < min) {
      block(link, 'missing', `The pack needs ${min} ${kind}, found ${items[link].length}.`, [min, items[link].length]);
    }
  }

  for (const d of items.drawings) {
    if (!text(d.number)) block('drawings', 'unnamed', 'A linked drawing has no number.');
    else if (!revision(d.currentRevision)) block('drawings', d.number, `${d.number} has no current issued revision in the register.`, [revision(d.revision), null]);
    else if (revision(d.revision) !== revision(d.currentRevision)) {
      block('drawings', d.number, `${d.number} Rev ${d.revision ?? '?'} superseded by Rev ${d.currentRevision}.`, [revision(d.revision), revision(d.currentRevision)]);
    } else if (d.status !== 'issued') block('drawings', d.number, `${d.number} Rev ${d.revision} is not an issued drawing.`, [revision(d.revision), revision(d.currentRevision), d.status]);
  }

  for (const p of items.procedure) {
    if (!text(p.name)) block('procedure', 'unnamed', 'A linked procedure has no name.');
    else if (p.currentVersion != null || p.linkedVersion != null) {
      if (!version(p.linkedVersion) || p.linkedVersion !== p.currentVersion) {
        block('procedure', p.name, `${p.name}: linked version ${p.linkedVersion ?? '?'} is not the current version ${p.currentVersion ?? '?'}.`, [p.id, p.linkedVersion, p.currentVersion]);
      }
    } else if (Number.isNaN(instant(p.currentModified)) || Number.isNaN(instant(p.linkedModified))) {
      block('procedure', p.name, `${p.name}: the source gives neither a revision nor a modified date.`, [p.id, p.linkedModified, p.currentModified]);
    } else if (instant(p.currentModified) !== instant(p.linkedModified)) {
      warn('procedure', p.name, `${p.name} was modified on ${p.currentModified}, after it was linked. The source gives no revision; check it.`);
    } else {
      warn('procedure', p.name, `${p.name}: the source gives only a modified date, so the revision cannot be confirmed.`);
    }
  }

  if (state.people !== 'not-connected') {
    for (const r of pack.roles) {
      const n = items.people.filter((p) => p.role === r.role).length;
      if (n < (r.min ?? 0)) block('people', `role-${r.role}`, `The pack needs ${r.min} ${words(r.role)}, named ${n}.`, [r.min, n]);
    }
  }
  if (items.people.length && !Array.isArray(snapshot.certificateRegister)) {
    block('people', 'register', 'Certificate reuse could not be checked: the certificate register is missing.');
  }
  const register = [
    ...(snapshot.certificateRegister ?? []),
    ...items.people.flatMap((p) => (p.certificates ?? []).map((c) => ({ number: c.number, personId: p.id }))),
  ];
  for (const p of items.people) {
    if (!text(p.id) || !text(p.name)) block('people', 'unnamed', 'A named person has no name or id.');
    if (windowOk) {
      // Not the position in the list: the problem at one position can be replaced by another.
      for (const why of new Set(personProblems(p, pack, start, end, timeZone))) block('people', `${p.id}-${why}`, `${p.name}: ${why}.`);
    }
    for (const c of p.certificates ?? []) {
      const key = certKey(c.number);
      const others = key ? register.filter((o) => certKey(o.number) === key && o.personId !== p.id).map((o) => o.personId) : [];
      // Marked when the other person's account was closed and their number erased.
      if (others.length || c.reused) {
        block('people', `${p.id}-reuse-${key}`, `${p.name}: certificate ${c.number} is already used for another person.`, [...new Set(others)].sort());
      }
    }
  }

  const { approval, requester } = workOrder;
  if (!text(approval?.by)) block('approval', 'missing', 'The work window has not been approved.');
  else if (approval.simulated && snapshot.demoMode === true) warn('approval', 'simulated', 'Demo mode: the second person who approved is simulated.');
  else if (!text(requester) || approval.by === requester || approval.simulated) {
    block('approval', 'self', 'The window must be approved by someone other than the requester.', [approval.by, requester, approval.simulated]);
  }

  for (const g of items.gaps) {
    if (!text(g.id) || !text(g.type) || !text(g.assetKey)) block('gaps', 'unreadable', 'An open gap record cannot be read.', [g.id, g.type, g.assetKey]);
    else if (g.status !== 'closed' && g.assetKey.toUpperCase() === String(workOrder.assetKey).toUpperCase() && g.workOrderKey !== workOrder.key
      && pack.conflictingGapTypes.includes(g.type)) {
      block('gaps', g.id, `An open ${words(g.type)} (${g.id}) on ${g.assetKey} conflicts with this work.`, [g.type]);
    }
  }

  // An override covers only the exact problems it was given for, so a new or changed one blocks again.
  // Overrides saved with block ids match no key, so they no longer count.
  const o = snapshot.override;
  let override = false;
  if (o && blocks.length) {
    if (o.isAdmin !== true) block('override', 'role', 'The override is refused: it needs an admin role.');
    else if (!text(o.by) || !text(o.reason) || !(instant(o.at) <= t + CLOCK_SKEW)) {
      block('override', 'incomplete', 'The override is refused: it needs a person, a time and a reason.');
    } else {
      override = blocks.every((b) => Array.isArray(o.covers) && o.covers.includes(b.key));
      if (!override) block('override', 'new', 'The override does not cover every current problem.');
    }
  }
  return done(override);
}
