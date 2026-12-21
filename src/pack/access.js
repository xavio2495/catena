import { UserError } from '../errors.js';
import { OFF, enabledIds, issueFacts, turnOn } from '../projects.js';

export const REFUSED = 'You do not have permission to do this on this work order.';

export class OffError extends UserError {
  constructor(canTurnOn) {
    super(OFF);
    this.canTurnOn = canTurnOn;
  }
}

// For the call that opens a screen: an off project is an answer to show, not an error.
export const orOff = (open) => async (request) => {
  try {
    return await open(request);
  } catch (error) {
    if (error instanceof OffError) return { off: true, canTurnOn: error.canTurnOn };
    throw error;
  }
};

async function permissionsOf(res) {
  if (!res.ok) throw new UserError(REFUSED);
  const { permissions } = await res.json();
  return (name) => permissions?.[name]?.havePermission === true;
}

// The issue and account come from the signed Forge context only.
async function identify({ api, route }, context) {
  const accountId = context?.accountId;
  const issueId = String(context?.extension?.issue?.id ?? '');
  const issueKey = context?.extension?.issue?.key;
  if (!accountId || !/^\d+$/.test(issueId) || !/^[A-Z][A-Z0-9_]*-\d+$/.test(issueKey ?? '')) throw new UserError(REFUSED);
  const [may, facts] = await Promise.all([
    api.asUser().requestJira(
      route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=BROWSE_PROJECTS,EDIT_ISSUES,ADMINISTER_PROJECTS,ADMINISTER`,
    ).then(permissionsOf),
    issueFacts(api.asUser(), route, issueId).catch(() => null),
  ]);
  if (!facts) throw new UserError(REFUSED);
  return { may, project: facts.project, who: { accountId, issueId, issueKey, requester: facts.requester } };
}

// Every resolver on the work order starts here, so none of them can work in a project that is off.
export function createIssueAccess({ api, route, store }) {
  return async function authorise(context, permission) {
    const [{ may, project, who }, on] = await Promise.all([identify({ api, route }, context), enabledIds(store)]);
    if (!may(permission)) throw new UserError(REFUSED);
    if (!on.has(project.id)) throw new OffError(may('ADMINISTER'));
    return { ...who, on, canEdit: may('EDIT_ISSUES'), isAdmin: may('ADMINISTER_PROJECTS'), isJiraAdmin: may('ADMINISTER') };
  };
}

export function createTurnOn({ api, route, store, now }) {
  return async function turnOnHere(context) {
    const { may, project, who } = await identify({ api, route }, context);
    if (!may('BROWSE_PROJECTS') || !may('ADMINISTER')) throw new UserError(REFUSED);
    await turnOn(store, project, { by: who.accountId, at: now().toISOString() });
  };
}

// The same for a page of a project, such as the desk. Returns the ids of the projects that are on.
export function createProjectAccess({ api, route, store }) {
  return async function authorise(context) {
    const id = String(context?.extension?.project?.id ?? '');
    if (!context?.accountId || !/^\d+$/.test(id)) throw new UserError(REFUSED);
    const [may, on] = await Promise.all([
      api.asUser().requestJira(route`/rest/api/3/mypermissions?projectId=${id}&permissions=BROWSE_PROJECTS`).then(permissionsOf),
      enabledIds(store),
    ]);
    if (!may('BROWSE_PROJECTS')) throw new UserError(REFUSED);
    if (!on.has(id)) throw new OffError(false);
    return on;
  };
}
