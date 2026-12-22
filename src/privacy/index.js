import api, { privacy, route } from '@forge/api';
import { kvs } from '@forge/kvs';
import fos from '@forge/object-store';
import { store } from '../storage/app.js';
import { createPrivacy } from './report.js';

// Jira shows the e-mail address of an account without a name, and addresses stay in Jira.
async function nameOf(accountId) {
  const res = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
  // Any other answer says nothing about the name, so the old one stays until it can be read.
  if (!res.ok && res.status !== 404) throw Object.assign(new Error('The name was not read'), { status: res.status });
  const name = res.ok ? (await res.json()).displayName : null;
  return name && !name.includes('@') ? name.slice(0, 100) : null;
}

export const reportPersonalData = createPrivacy({ store, kvs, fos, report: privacy.reportPersonalData, nameOf });
