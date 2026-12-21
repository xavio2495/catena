// Tells the coordinator about an escalation with an internal comment on the work order's request.
import { ConflictError } from '../storage/documents.js';

export function createNotifier({ api, route, store, now = () => new Date() }) {
  async function mark(gapId, cause, change) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const found = await store.get('gap', gapId);
      const escalations = found.body.escalations.map((e) => (e.cause === cause ? { ...e, ...change } : e));
      try {
        await store.save('gap', gapId, { ...found.body, escalations }, found.version);
        return;
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
      }
    }
    throw new ConflictError();
  }

  async function post(order, message) {
    if (!/^(\d+|[A-Z][A-Z0-9_]*-\d+)$/.test(order ?? '')) return 'the gap has no work order';
    try {
      const res = await api.asApp().requestJira(route`/rest/servicedeskapi/request/${order}/comment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        // Always internal: contractors read public comments.
        body: JSON.stringify({ body: message, public: false }),
      });
      return res.ok ? null : `the comment was refused (${res.status})`;
    } catch (error) {
      console.error('Escalation comment failed', { name: error.name });
      return 'the comment could not be sent';
    }
  }

  // Returns false while any escalation is still unsent, so the next run tries again.
  return async function notify(gapId) {
    const gap = (await store.get('gap', gapId))?.body;
    let sent = true;
    for (const e of gap?.escalations ?? []) {
      if (e.notifiedAt) continue;
      const error = await post(gap.issueId ?? gap.workOrderKey, `Catena: a limit was reached on ${gap.assetKey}. ${e.text}`);
      if (error) sent = false;
      await mark(gapId, e.cause, error ? { notifyError: error } : { notifiedAt: now().toISOString(), notifyError: null });
    }
    return sent;
  };
}
