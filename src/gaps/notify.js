// Tells the coordinator about an escalation with an internal comment on the work order's request.
import { ConflictError } from '../storage/documents.js';

// A run that stopped half way lets go of the comment after this long.
const CLAIM_MS = 15 * 60_000;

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

  // Taken before the comment is posted, so two runs at once cannot both post it. Real time, not the demo clock.
  async function claim(gapId, cause) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const found = await store.get('gap', gapId);
      const e = found.body.escalations.find((x) => x.cause === cause);
      if (!e || e.notifiedAt || Date.now() - Date.parse(e.sendingAt) < CLAIM_MS) return false;
      const escalations = found.body.escalations.map((x) => (x === e ? { ...x, sendingAt: new Date().toISOString() } : x));
      try {
        await store.save('gap', gapId, { ...found.body, escalations }, found.version);
        return true;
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
      if (e.notifiedAt || !(await claim(gapId, e.cause))) continue;
      const error = await post(gap.issueId ?? gap.workOrderKey, `Catena: a limit was reached on ${gap.assetKey}. ${e.text}`);
      if (error) sent = false;
      await mark(gapId, e.cause, { sendingAt: null, ...(error ? { notifyError: error } : { notifiedAt: now().toISOString(), notifyError: null }) });
    }
    return sent;
  };
}
