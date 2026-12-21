// The hourly run. Anything it could not look at makes the whole run fail, so it is never reported as done.
import { escalate, evaluate } from './gaps.js';
import { retireTag } from '../review/retire.js';

export async function sweepGaps(store, at, notify = async () => true) {
  const gaps = await store.list('gap');
  const register = (await store.get('register', 'main'))?.body;
  let escalated = 0;
  const failed = [];
  for (const { id, version, body } of gaps.items) {
    try {
      const next = body.status === 'closed' ? null : escalate(body, evaluate(body, register, at), at);
      if (next) {
        await store.save('gap', id, next, version);
        escalated += 1;
      }
      // Also retries anything an earlier run could not send.
      if ((next ?? body).escalations?.some((e) => !e.notifiedAt) && !(await notify(id))) failed.push(id);
    } catch (error) {
      // A clash with someone's edit is picked up by the next run.
      console.error('Gap not evaluated', { id, name: error.name });
      failed.push(id);
    }
  }

  // Tags whose last open item closed since the work order was accepted, for example on a register load.
  const records = await store.list('evidence');
  for (const { id, body } of records.items) {
    // Finished records only add up, so one with nothing left to retire costs no query.
    if (body.status !== 'accepted' || !body.tag || body.retired?.includes(body.tag.nonce)) continue;
    try {
      await retireTag(store, id);
    } catch (error) {
      console.error('Tag not retired', { id, name: error.name });
      failed.push(id);
    }
  }

  if (gaps.truncated || records.truncated || failed.length) {
    throw new Error(`Gap run incomplete: ${failed.length} failed${gaps.truncated || records.truncated ? ', list cut short' : ''}`);
  }
  return { escalated };
}
