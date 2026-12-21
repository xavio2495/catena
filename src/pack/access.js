import { UserError } from '../errors.js';

export const REFUSED = 'You do not have permission to do this on this work order.';

// Every resolver on the work order starts here. The issue and account come from the signed Forge context only.
export function createIssueAccess({ api, route }) {
  return async function authorise(context, permission) {
    const accountId = context?.accountId;
    const issueId = String(context?.extension?.issue?.id ?? '');
    const issueKey = context?.extension?.issue?.key;
    if (!accountId || !/^\d+$/.test(issueId) || !/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey ?? '')) throw new UserError(REFUSED);
    const res = await api.asUser().requestJira(
      route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=BROWSE_PROJECTS,EDIT_ISSUES,ADMINISTER_PROJECTS`,
    );
    if (!res.ok) throw new UserError(REFUSED);
    const { permissions } = await res.json();
    const may = (name) => permissions?.[name]?.havePermission === true;
    if (!may(permission)) throw new UserError(REFUSED);
    return { accountId, issueId, issueKey, canEdit: may('EDIT_ISSUES'), isAdmin: may('ADMINISTER_PROJECTS') };
  };
}
