import { UserError } from '../errors.js';
import { participants } from '../participants.js';
import { enabledIds, projectOf } from '../projects.js';
import { isRequestKey } from './checks.js';

export const REFUSED = 'not your request';

// The customer reads the same refusal. Only the panel is told apart, so it can stay empty on a request that is not ours.
export class OffError extends UserError {}

// The account comes from the signed Forge context; a request key is only trusted after the
// product confirms this account may see that request.
export function createAccess({ api, route, store }) {
  // Contractors are usually not the reporter: the request is shared with them. A list that cannot be read refuses.
  async function matchOf(accountId, key, request) {
    if (request.reporter?.accountId === accountId) return 'reporter';
    try {
      return (await participants(api.asApp(), route, key)).some((p) => p?.accountId === accountId) ? 'participant' : null;
    } catch (error) {
      console.error('Participants not read', { name: error.name });
      return null;
    }
  }

  async function ask(accountId, key) {
    if (!accountId || !isRequestKey(key)) return null;
    const path = route`/rest/servicedeskapi/request/${key}`;
    let res = await api.asUser().requestJira(path);
    if (res.status === 401) {
      // Unverified portal accounts cannot act as themselves, so the app reads who the request belongs to.
      res = await api.asApp().requestJira(path);
      if (!res.ok) return null;
      const request = await res.json();
      const viaApp = await matchOf(accountId, key, request);
      return viaApp && { request, viaApp };
    }
    return res.ok ? { request: await res.json(), viaApp: null } : null;
  }

  async function look(accountId, key) {
    const seen = await ask(accountId, key);
    if (!seen) return null;
    // A customer may not be able to read the project, so the app does, once they are known to see the request.
    const [project, on] = await Promise.all([
      projectOf(api.asApp(), route, String(seen.request.issueId)).catch((error) => {
        console.error('Request project not read', { name: error.name });
        return null;
      }),
      enabledIds(store),
    ]);
    return project && { ...seen, off: !on.has(project.id) };
  }

  async function canSee(accountId, key) {
    const seen = await look(accountId, key);
    return seen && !seen.off ? seen : null;
  }

  async function authorise(context) {
    const accountId = context?.accountId;
    const key = context?.extension?.request?.key;
    const seen = await look(accountId, key);
    if (!seen) throw new UserError(REFUSED);
    if (seen.off) throw new OffError(REFUSED);
    return { accountId, key, ...seen };
  }

  return { canSee, authorise };
}
