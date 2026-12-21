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

const toProject = ({ id, key, name, simplified }) => ({ id: String(id), key, name, teamManaged: simplified === true });

export async function serviceProjects() {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/search?typeKey=service_desk&orderBy=name&maxResults=100`);
  if (!response.ok) throw new Refused(`Your service projects could not be read (status ${response.status})`);
  const { values, isLast } = await response.json();
  return { projects: values.map(toProject), more: isLast === false };
}

// Read from Jira by id, so neither the name nor the kind of project is taken from the browser.
export async function readServiceProject(id) {
  const response = await api.asUser().requestJira(route`/rest/api/3/project/${id}`);
  if (!response.ok) throw new Refused(`The project could not be read (status ${response.status})`);
  const project = await response.json();
  if (project.projectTypeKey !== 'service_desk') throw new Refused('Catena works in service projects only');
  return toProject(project);
}

export async function canEdit(issueKey) {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?permissions=EDIT_ISSUES&issueKey=${issueKey}`);
  return hasPermission(response, 'EDIT_ISSUES');
}

export const requestGraph = (query, variables) => api.asUser().requestTeamworkGraph(query, variables);
