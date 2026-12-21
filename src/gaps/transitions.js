// Event limits reached by moving the work order to a status the pack definition names.
import { escalate, evaluate } from './gaps.js';
import { belongs, keysOf } from '../workOrder.js';

export function createTransitionHandler({ api, route, store, pack, notify, now = () => new Date() }) {
  return async function onIssueUpdated(event) {
    const issueId = String(event?.issue?.id ?? '');
    if (!/^\d+$/.test(issueId) || !pack.transitions?.length) return;
    // The changelog only narrows which updates to look at; the status itself is read from Jira.
    const changes = event.changelog?.items;
    if (Array.isArray(changes) && !changes.some((c) => c.field === 'status')) return;
    const doc = (await store.get('pack', issueId))?.body;
    if (!doc) return;
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueId}?fields=status`);
    if (!res.ok) throw new Error(`Status read failed with ${res.status}`);
    const status = (await res.json()).fields?.status?.name?.toLowerCase();
    const rule = pack.transitions.find((t) => t.status.toLowerCase() === status);
    if (!rule) return;

    const gaps = await store.list('gap');
    const register = (await store.get('register', 'main'))?.body;
    const time = now().toISOString();
    for (const { id, version, body } of gaps.items) {
      // An event that closes a gap comes only from an accepted closure.
      const waits = body.limits.some((l) => l.type === 'event' && l.event === rule.event && !l.closes);
      if (body.status === 'closed' || !belongs(body, issueId, keysOf(doc)) || !waits) continue;
      if (body.events.some((e) => e.name === rule.event)) continue;
      const next = { ...body, events: [...body.events, { name: rule.event, at: time, by: 'transition' }] };
      await store.save('gap', id, escalate(next, evaluate(next, register, time), time) ?? next, version);
      await notify(id);
    }
    if (gaps.truncated) throw new Error('Gap list cut short, some gaps were not checked');
  };
}
