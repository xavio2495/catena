import { HOUR, endOfDay, instant, isDate, isTimeZone, localDate } from './time.js';

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

const unusable = (text) => ({ state: 'reached', escalate: true, decidedBy: { id: null, type: null, at: null, text }, next: null, limits: [] });

/** The single limit rule, used by both the scheduled trigger and the panel. Never throws: unreadable input escalates. */
export function evaluateGap(gap, now) {
  try {
    return decide(gap, now);
  } catch {
    return unusable('This gap cannot be evaluated: its data cannot be read.');
  }
}

// The first reachedAt wins; at the same instant a breach beats a closing limit.
function decide(gap, now) {
  const t = instant(now);
  const opened = instant(gap?.openedAt);
  if (gap?.status === 'closed') return { state: 'closed', escalate: false, decidedBy: null, next: null, limits: [] };
  if (Number.isNaN(t) || Number.isNaN(opened) || !gap.limits?.length) {
    return unusable('This gap cannot be evaluated: it needs an opening time and at least one limit.');
  }

  const closes = (l) => l.type === 'documents' || (l.type === 'event' && l.closes === true);
  const met = gap.limits.filter(closes).map((l) => evaluate(l, gap, opened, t));
  // Nothing that happens after the gap became closable counts against it.
  const horizon = Math.min(t, ...met.filter((r) => r.state === 'met').map((r) => r.reachedAt));
  const limits = gap.limits.map((l) => (closes(l) ? met.shift() : evaluate(l, gap, opened, horizon)));

  const hit = limits.filter((l) => l.state === 'reached' || l.state === 'met')
    .sort((a, b) => a.reachedAt - b.reachedAt || (a.state === 'met') - (b.state === 'met'));
  const first = hit[0];
  const state = first ? first.state : limits.some((l) => l.state === 'warning') ? 'warning' : 'open';
  const coming = first ? [] : limits.filter((l) => Number.isFinite(l.dueAt)).sort((a, b) => a.dueAt - b.dueAt);
  return {
    state,
    escalate: state === 'reached',
    decidedBy: first ? { id: first.id, type: first.type, at: iso(first.reachedAt), text: first.text } : null,
    next: coming[0] ? { id: coming[0].id, type: coming[0].type, dueAt: iso(coming[0].dueAt) } : null,
    limits: limits.map((l) => ({ ...l, dueAt: iso(l.dueAt), reachedAt: iso(l.reachedAt) })),
  };
}

function evaluate(limit, gap, opened, t) {
  const { id, type, label = id } = limit;
  // A label that is a question needs no colon after it.
  const r = (state, text, extra) => ({ id, type, state, text: text.replace('?:', '?'), dueAt: null, reachedAt: null, ...extra });
  const broken = () => r('reached', `${label}: this limit cannot be evaluated.`, { reachedAt: opened });
  const during = (v) => instant(v) >= opened && instant(v) <= t;
  const warnBefore = limit.warnBefore ?? 0;

  if (type === 'date') {
    let due = NaN;
    if (limit.afterHours != null) due = opened + limit.afterHours * HOUR;
    else if (isDate(limit.due)) due = isTimeZone(gap.timeZone) ? endOfDay(limit.due, gap.timeZone) : NaN;
    else due = instant(limit.due);
    if (!Number.isFinite(due)) return broken();
    if (t >= due) return r('reached', `${label}: the date limit has passed.`, { dueAt: due, reachedAt: due });
    const warning = t >= due - warnBefore * HOUR;
    return r(warning ? 'warning' : 'open', `${label}: due ${iso(due)}.`, { dueAt: due });
  }

  if (type === 'condition') {
    const every = limit.everyHours * HOUR;
    if (!(every > 0)) return broken();
    const mine = (gap.attestations ?? []).filter((a) => a.limitId === id);
    // A "No" with an unreadable time must not drop out of the list.
    if (mine.some((a) => Number.isNaN(instant(a.at)))) return broken();
    const answers = mine.filter((a) => during(a.at))
      .sort((a, b) => instant(a.at) - instant(b.at));
    let last = opened;
    const missed = () => r('reached', `${label}: the shift confirmation was missed.`, { reachedAt: last + every });
    for (const a of answers) {
      const at = instant(a.at);
      if (at > last + every) return missed();
      if (a.answer !== 'yes') return r('reached', `${label}: answered "No".`, { reachedAt: at });
      last = at;
    }
    const due = last + every;
    if (t >= due) return missed();
    return r(t >= due - warnBefore * HOUR ? 'warning' : 'open', `${label}: confirm by ${iso(due)}.`, { dueAt: due });
  }

  if (type === 'counter') {
    if (!Number.isFinite(limit.max)) return broken();
    const readings = (gap.readings ?? []).filter((x) => x.limitId === id && !(instant(x.at) > t))
      .sort((a, b) => instant(a.at) - instant(b.at));
    if (readings.some((x) => !Number.isFinite(x.value) || Number.isNaN(instant(x.at)))) return broken();
    const over = readings.find((x) => x.value >= limit.max);
    if (over) return r('reached', `${label}: ${over.value} of ${limit.max} used.`, { reachedAt: instant(over.at) });
    if (!readings.length) return r('open', `${label}: no reading yet (limit ${limit.max}).`);
    const used = Math.max(...readings.map((x) => x.value));
    return r(used >= limit.max - warnBefore ? 'warning' : 'open', `${label}: ${used} of ${limit.max} used.`);
  }

  if (type === 'event') {
    if (!limit.event) return broken();
    const named = (gap.events ?? []).filter((e) => e.name === limit.event);
    if (!limit.closes && named.some((e) => Number.isNaN(instant(e.at)))) return broken();
    const times = named.filter((e) => during(e.at)).map((e) => instant(e.at));
    if (!times.length) return r('open', `${label}: not yet.`);
    return r(limit.closes ? 'met' : 'reached', `${label}: happened.`, { reachedAt: Math.min(...times) });
  }

  if (type === 'documents') {
    if (!limit.documents?.length) return broken();
    // A date-only issue on the opening day is ambiguous, so only a later day counts.
    const issuedAt = (number) => Math.min(...(gap.issued ?? []).filter((d) => d.number === number).map((d) => {
      if (!isDate(d.issuedAt)) return during(d.issuedAt) && instant(d.issuedAt) > opened ? instant(d.issuedAt) : Infinity;
      if (!isTimeZone(gap.timeZone) || !(d.issuedAt > localDate(opened, gap.timeZone))) return Infinity;
      const at = endOfDay(d.issuedAt, gap.timeZone) - 24 * HOUR;
      return at <= t ? at : Infinity;
    }));
    const times = limit.documents.map(issuedAt);
    if (!times.every(Number.isFinite)) return r('open', `${label}: waiting for a new issue of ${limit.documents.join(', ')}.`);
    return r('met', `${label}: ${limit.documents.join(', ')} issued.`, { reachedAt: Math.max(...times) });
  }

  return broken();
}
