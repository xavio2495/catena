import { UserError } from './errors.js';
import { ConflictError } from './storage/documents.js';

// A work order's key changes when it moves to another project; its issue id never does.
// Rows saved before ids were stored hold only a key, so the pack, stored by id, remembers every key it has had.
export const keysOf = (pack, key) => [...new Set([key, pack?.issueKey, ...(pack?.formerKeys ?? [])].filter(Boolean))];

export const belongs = (row, issueId, keys) =>
  (row.issueId && issueId ? row.issueId === issueId : keys.includes(row.workOrderKey));

// A field record is stored under the key the work order had when it was opened. id is that key.
// known is the pack, for a caller that has just read it.
export async function findRecord(store, issueId, key, known) {
  const pack = known ?? (await store.get('pack', issueId))?.body;
  for (const id of keysOf(pack, key)) {
    const found = await store.get('evidence', id);
    if (found && (!found.body.issueId || found.body.issueId === issueId)) return { ...found, id };
  }
  return null;
}

// The open field record follows the work window; an accepted one keeps the window it was judged on.
// Evidence waiting for review is checked again on a new window. So is complete evidence the check rejected, even on
// the same window: once every item is locked, nobody could send anything to start a check.
// A running check or a submission may save first, so this reads again instead of overwriting it.
// Returns the id of a record that needs a check, or null.
export async function moveWindow(store, issueId, key, { window, timeZone }, { recipes, at }) {
  for (let tries = 5; ; tries--) {
    const found = await findRecord(store, issueId, key);
    if (!found || found.body.status === 'accepted') return null;
    const { window: old, timeZone: oldZone, status, claims, outcome } = found.body;
    const moved = old?.start !== window.start || old?.end !== window.end || oldZone !== timeZone;
    const complete = (recipes[outcome] ?? []).every((d) => d.required === false || claims?.[d.id]);
    const again = (status === 'submitted' && moved) || (status === 'rejected' && complete);
    // Asking twice for a running check does no harm, and repairs one that was never queued.
    if (!moved && !again) return status === 'checking' ? found.id : null;
    const next = {
      ...found.body, window: { start: window.start, end: window.end }, timeZone, ...(again ? { status: 'checking', checkingAt: at } : {}),
    };
    try {
      await store.save('evidence', found.id, next, found.version);
      return next.status === 'checking' ? found.id : null;
    } catch (error) {
      if (!(error instanceof ConflictError) || tries <= 1) throw error;
    }
  }
}

// { key, projectId, fields } by issue id, of the work orders Jira shows to this client. Jira leaves out the others.
// more names further fields to read.
export async function currentIssues(client, route, ids, more = []) {
  const found = new Map();
  for (let i = 0; i < ids.length; i += 1000) {
    const res = await client.requestJira(route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ issueIdsOrKeys: ids.slice(i, i + 1000), fields: ['project', ...more] }),
    });
    const { issues, issueErrors } = res.ok ? await res.json() : {};
    // Issue errors are failed reads, not refusals, so their rows must not quietly drop off.
    if (!Array.isArray(issues) || issueErrors?.length) throw new UserError('Jira could not read every work order just now. Reload the page.');
    for (const issue of issues) found.set(String(issue.id), { key: issue.key, projectId: issue.fields?.project?.id, fields: issue.fields ?? {} });
  }
  return found;
}

// Their current keys. With projects, a set of project ids, those in any other project are left out too.
export async function currentKeys(client, route, ids, projects) {
  const found = await currentIssues(client, route, ids);
  return new Map([...found].filter(([, i]) => !projects || projects.has(i.projectId)).map(([id, i]) => [id, i.key]));
}

const ISSUE = /^(\d+|[A-Z][A-Z0-9_]*-\d+)$/;

// Whether a work order still exists, as far as the app can tell: 'exists', 'gone' or 'unknown'.
// Jira answers the same for deleted and hidden, so "gone" also needs the app to see each project it was in.
// shortcut: issue security that hides an issue from the app still reads as gone; record deletion events if sites use it.
export async function lookUp(client, route, refs, keys) {
  if (!refs.length || !keys.length || ![...refs, ...keys].every((r) => ISSUE.test(r ?? ''))) return 'unknown';
  try {
    if ((await currentKeys(client, route, refs)).size) return 'exists';
    for (const project of new Set(keys.map((key) => key.slice(0, key.lastIndexOf('-'))))) {
      const res = await client.requestJira(route`/rest/api/3/mypermissions?projectKey=${project}&permissions=BROWSE_PROJECTS`);
      if (!res.ok || (await res.json()).permissions?.BROWSE_PROJECTS?.havePermission !== true) return 'unknown';
    }
    return 'gone';
  } catch (error) {
    console.error('Work order check failed', { name: error.name });
    return 'unknown';
  }
}
