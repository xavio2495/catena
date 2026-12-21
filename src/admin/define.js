import api, { route } from '@forge/api';
import { ConflictError, StorageError } from '../storage/documents.js';
import { needsConsent } from '../errors.js';
import { checkPayload, hasPermission, Refused } from './guards.js';

// Messages from these are written for users; anything else is only named in the log.
const SHOWN = [Refused, ConflictError, StorageError, RangeError];

export function adminDefine(resolver) {
  return (name, fields, run) => {
    resolver.define(name, async ({ payload, context }) => {
      const started = Date.now();
      try {
        const admin = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
        if (!(await hasPermission(admin, 'ADMINISTER'))) throw new Refused('Jira administrators only');
        const result = await run(checkPayload(payload, fields), context);
        return { ok: true, ms: Date.now() - started, result };
      } catch (error) {
        if (needsConsent(error)) throw error;
        if (SHOWN.some((type) => error instanceof type)) return { ok: false, error: error.message };
        console.error('Admin call failed', { call: name, error: error.name });
        return { ok: false, error: `${error.name}: the call failed` };
      }
    });
  };
}

export async function readIssue(issueKey) {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`);
  if (!response.ok) throw new Refused(`Work item not readable (status ${response.status})`);
  return response.json();
}

export async function siteUrl() {
  const response = await api.asUser().requestJira(route`/rest/api/3/serverInfo`);
  const { baseUrl } = response.ok ? await response.json() : {};
  if (!URL.canParse(baseUrl ?? '')) throw new Refused(`The address of this Jira site could not be read (status ${response.status}), so nothing was loaded`);
  return new URL(baseUrl).origin;
}

export async function canEdit(issueKey) {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?permissions=EDIT_ISSUES&issueKey=${issueKey}`);
  return hasPermission(response, 'EDIT_ISSUES');
}

export const requestGraph = (query, variables) => api.asUser().requestTeamworkGraph(query, variables);
