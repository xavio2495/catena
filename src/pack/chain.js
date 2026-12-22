// What the panel shows of a release result: the five links, each with one state word and only what is wrong with it.
// Presentation only. The verdict and the full reasons come from the release rule.
import { STATE_LABEL } from '../rules/release.js';
import { instant, isDate, isTimeZone, localDate, siteTimes } from '../rules/time.js';

const LINKS = [
  { link: 'drawings', name: 'Drawings', fine: 'current', wrong: 'not current' },
  { link: 'procedure', name: 'Procedure', fine: 'current', wrong: 'not current' },
  { link: 'people', name: 'People', fine: 'covered', wrong: 'not covered' },
  { link: 'gaps', name: 'Gaps', fine: 'no conflict', wrong: 'conflict' },
  { link: 'approval', name: 'Approval', fine: 'approved', wrong: 'not approved' },
];

const linkOf = (block) => (block.rule === 'source' ? /^source:([a-z]+)/.exec(block.id)?.[1] : block.rule);
const upper = (v) => String(v ?? '').trim().toUpperCase();
const tab = (name, label) => ({ tab: name, label });

// The short line and the fix for one problem. Anything not known here keeps the rule's full text.
function describe(block, data, found, used) {
  const { rule, id } = block;
  const line = (text, fix = null) => ({ id, text, fix });
  if (rule === 'drawings') {
    const d = data.drawings.find((x) => id === `drawings:${x.number}`);
    const number = d && upper(d.number);
    if (d && !d.currentRevision) {
      return line(`${d.number}: no revision is issued`, found.drawings ? { call: 'dropLink', payload: { kind: 'drawings', id: number }, label: 'Drop link' } : null);
    }
    if (d && upper(d.currentRevision) !== upper(d.revision)) {
      const swap = { call: 'swapDrawing', payload: { number: d.number }, label: `Use Rev ${d.currentRevision}` };
      return { ...line(`${d.number}: Rev ${d.revision}, now Rev ${d.currentRevision}`, swap), changed: d };
    }
  }
  if (rule === 'procedure') {
    // Two pages can share a name, and then the rule reports them in the same order.
    const p = data.procedure.find((x) => id === `procedure:${x.name}` && x.currentVersion !== x.linkedVersion && !used.has(x.id));
    if (p) {
      used.add(p.id);
      return p.currentVersion == null
        ? line(`${p.name}: page not found`, found.procedure ? { call: 'dropLink', payload: { kind: 'procedure', id: p.id }, label: 'Drop link' } : null)
        : line(`${p.name}: version ${p.linkedVersion ?? '?'}, now ${p.currentVersion}`, { call: 'relinkProcedure', payload: { id: p.id }, label: `Use version ${p.currentVersion}` });
    }
  }
  if (rule === 'people' && id.startsWith('people:role-')) return line(block.text, tab('details', 'Name people'));
  if (rule === 'window') return line(block.text, tab('details', 'Change'));
  // The long record number means nothing to a reader.
  if (rule === 'gaps') return line(block.text.replace(/ \(GAP-[^)]*\)/, ''), tab('gaps', 'See gaps'));
  return line(block.text);
}

// The facts are fine now, but Jira judges the last saved check, and this person's view was not saved.
export const OLDER_CHECK = 'Jira still holds an older check. Someone who can edit the work order must open the Catena panel before release.';

export function chainOf(data) {
  const { result } = data;
  const state = Object.fromEntries(result.sources.map((s) => [s.link, s.state]));
  const found = { drawings: state.drawings === 'found', procedure: state.procedure === 'found' };
  const used = new Set();
  const general = [];
  const rows = LINKS.map(({ link, name, fine, wrong }) => ({ link, name, fine, wrong, problems: [], notes: [] }));
  const rowOf = Object.fromEntries(rows.map((r) => [r.link, r]));

  for (const block of result.blocks) {
    const row = rowOf[linkOf(block)];
    // "Not approved" already says all of this one.
    if (row && block.id === 'approval:missing') row.blocked = true;
    else (row?.problems ?? general).push(describe(block, data, found, used));
  }
  const simulated = result.warnings.some((w) => w.id === 'approval:simulated');
  for (const w of result.warnings) if (w.id !== 'approval:simulated') (rowOf[w.rule]?.notes ?? general).push({ id: w.id, text: `Check: ${w.text}`, fix: null });

  if (data.approvalUnread) {
    rowOf.approval.notes.push({ id: 'approval:unread', text: 'Jira could not be read just now. Open the pack again in a minute.', fix: null });
  }

  const shown = rows.map(({ link, name, fine, wrong, problems, notes, blocked }) => {
    const source = state[link];
    let word = fine;
    let tone = 'success';
    // A result that names no sources never got as far as checking the links.
    if (!result.sources.length) {
      word = 'not checked';
      tone = 'warning';
    } else if (source === 'not-connected' || source === 'stale' || (source === 'none' && link !== 'gaps')) {
      word = STATE_LABEL[source];
      tone = source === 'not-connected' ? 'danger' : 'warning';
    } else if (link === 'approval' && data.approvalUnread) {
      word = 'not read';
      tone = 'warning';
    } else if (problems.length || blocked) {
      const old = link === 'drawings' && problems.every((p) => p.fix?.call === 'swapDrawing');
      word = old ? 'superseded' : wrong;
      tone = 'danger';
    } else if (notes.length) {
      word = 'check';
      tone = 'warning';
    } else if (link === 'gaps' && source === 'none') word = 'none open';
    else if (link === 'approval' && simulated) word = 'approved, simulated';
    return {
      link, name, word, tone, lines: [...problems, ...notes],
    };
  });

  if (data.jiraRefuses) {
    const lines = [OLDER_CHECK, ...data.jiraRefuses].map((text, i) => ({ id: `jira:${i}`, text, fix: null }));
    return { title: 'Release blocked: Jira holds an older check', tone: 'danger', general: [...lines, ...general], rows: shown };
  }
  const count = result.blocks.filter((b) => b.rule !== 'override').length;
  const title = { pass: 'Ready to release', overridden: 'Released by override' }[result.verdict] ?? `Release blocked: ${count} to fix`;
  return { title, tone: { pass: 'success', overridden: 'warning' }[result.verdict] ?? 'danger', general, rows: shown };
}

// Shown instead of the release result once the work is closed. The release rule itself still judges the work order as before.
// A count that is not a whole number could not be made, which is never the same as none.
export function closedOf({ openGaps, owedUpdates, closedAt }, timeZone) {
  const count = (n, one, many) => (Number.isInteger(n) ? `${n} ${n === 1 ? one : many}` : `${many} could not be counted`);
  const left = [
    openGaps === 0 ? null : count(openGaps, 'open gap', 'open gaps'),
    owedUpdates === 0 ? null : count(owedUpdates, 'as-built update owed', 'as-built updates owed'),
  ].filter(Boolean);
  return {
    title: 'Work closed', tone: left.length ? 'warning' : 'success', left,
    at: Number.isNaN(instant(closedAt)) ? null : siteTimes(closedAt, timeZone),
  };
}

// The first question for the Catena agent. It always names the work order, because Rovo does not know which one is open. Null without a proper key.
export function askPrompt(key, tone) {
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key ?? '')) return null;
  return tone === 'danger' ? `Why is ${key} blocked?` : `Summarise ${key}`;
}

// One line on the other work orders on this pack's drawings, or null when none was found. A list that may be cut says so.
export function othersLine(shared) {
  const n = shared?.items?.length;
  if (!n) return null;
  const all = shared.state === 'found' && !shared.partial && !shared.errors?.length;
  return `${all ? '' : 'At least '}${n} other open work ${n === 1 ? 'order' : 'orders'} on these drawings`;
}

const FROM = { 'Confluence (fallback)': 'Confluence', 'Catena register': 'the Catena register', 'Catena contractor records': 'the Catena contractor records' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Where a list came from and as of which day, on the site's own calendar.
export function sourceLine({ source, at } = {}, timeZone) {
  if (!source) return null;
  const ms = instant(at);
  const date = isDate(at) ? at : Number.isNaN(ms) ? null : localDate(ms, isTimeZone(timeZone) ? timeZone : 'UTC');
  const [y, m, d] = (date ?? '').split('-').map(Number);
  return [`From ${FROM[source] ?? source}`, date && `${d} ${MONTHS[m - 1]} ${y}`].filter(Boolean).join(', ');
}
