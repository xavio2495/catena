import { UserError } from '../errors.js';
import { participants } from '../participants.js';
import { isRequestKey } from './checks.js';

export const REFUSED = 'not your request';

// The account comes from the signed Forge context; a request key is only trusted after the
// product confirms this account may see that request.
export function createAccess({ api, route }) {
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

  async function canSee(accountId, key) {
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

  async function authorise(context) {
    const accountId = context?.accountId;
    const key = context?.extension?.request?.key;
    const seen = await canSee(accountId, key);
    if (!seen) throw new UserError(REFUSED);
    return { accountId, key, ...seen };
  }

  return { canSee, authorise };
}
