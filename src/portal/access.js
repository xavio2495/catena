import { UserError } from '../errors.js';
import { isRequestKey } from './checks.js';

export const REFUSED = 'not your request';

// The account comes from the signed Forge context; a request key is only trusted after the
// product confirms this account may see that request.
export function createAccess({ api, route }) {
  async function canSee(accountId, key) {
    if (!accountId || !isRequestKey(key)) return null;
    const path = route`/rest/servicedeskapi/request/${key}`;
    let res = await api.asUser().requestJira(path);
    let viaApp = false;
    if (res.status === 401) {
      // Unverified portal accounts cannot act as themselves; fall back to "is the reporter".
      res = await api.asApp().requestJira(path);
      viaApp = true;
    }
    if (!res.ok) return null;
    const request = await res.json();
    if (viaApp && request.reporter?.accountId !== accountId) return null;
    return { request, viaApp };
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
