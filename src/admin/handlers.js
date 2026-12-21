import { findAsset, ASSET_SOURCE, saveAsset } from '../assets/index.js';
import { DEMO_ASSETS } from '../demo/assets.js';
import { loadDemoPeople } from '../demo/people.js';
import { atSite, DEMO_REGISTER, DEMO_REV_D, demoId, demoRevE } from '../demo/register.js';
import { readLinkedDesigns } from '../graph/links.js';
import { PROCEDURE_SPACE } from '../pack/sources.js';
import { loadRegister } from '../register/loadRegister.js';
import { readTitleBlock } from '../register/titleBlock.js';
import { Refused } from './guards.js';

// Every handler here runs only after the caller was confirmed as a Jira administrator.
export function createAdmin({
  store, connector, requestGraph, readIssue, canEdit, siteUrl, readPages, setUpDatabase, demoMode, clearJob, clearPreview, now = () => new Date(),
}) {
  // shortcut: dates are UTC, so a site ahead of UTC cannot load a drawing issued "today" for a few hours
  const today = () => now().toISOString().slice(0, 10);
  const drawings = async () => (await store.get('register', 'main'))?.body.drawings ?? [];

  async function load(csv) {
    const result = await loadRegister(store, csv, today());
    if (result.errors.length) return result;
    // The register is saved at this point: a graph failure is reported separately and can be retried.
    return { ...result, published: await connector.publishRegister() };
  }

  async function overview() {
    const connection = await connector.status();
    let register = null;
    let asset = null;
    let people = null;
    let settingUp = false;
    try {
      register = await drawings();
      asset = await findAsset(store, DEMO_ASSETS[0].key);
      people = (await store.get('people', 'main'))?.body.people ?? [];
    } catch (error) {
      console.error('Overview read failed', { name: error.name, code: error.code });
      try {
        await setUpDatabase();
        settingUp = true;
      } catch (queueError) {
        console.error('Database setup could not be queued', { name: queueError.name });
      }
    }
    const procedure = await readPages();
    // ok is null where the app cannot tell, so the line is never shown as done.
    const check = (label, ok, fix) => ({ label, ok, fix: ok ? null : fix });
    return {
      connection,
      settingUp,
      drawings: register?.length ?? null,
      superseded: register?.filter((d) => d.status === 'superseded').length ?? null,
      assetSource: ASSET_SOURCE,
      checklist: [
        check('Database ready', register !== null, 'This takes a few minutes after installing. The page checks again by itself, or use "Check again"'),
        check('Graph connector connected', Boolean(connection), 'Atlassian Administration > Apps > Connected apps > Catena > Connections > Connect'),
        check('Drawing register loaded', Boolean(register?.length), 'Use "Load demo site" or upload a register CSV'),
        check('Register written to the graph', Boolean(connection?.count) && !connection.error, 'Use "Write register to graph"'),
        check('Demo assets indexed', asset?.state === 'found', 'Use "Load demo site" (demo only)'),
        check('Contractor records loaded', Boolean(people?.length), 'Add them under "Contractors", or use "Load demo site"'),
        check('Procedure page found in Confluence', procedure.state === 'found', [procedure.reason,
          `Confluence needs a space with the key ${PROCEDURE_SPACE} and in it a published page with "impairment" in its title`,
        ].filter(Boolean).join(' ')),
        check('Workflow validator added', null, 'Add "Catena: release to field" to every transition into the release status, '
          + 'from every status that can reach it: one path without it skips the check. On each of them leave '
          + '"Customers can make this transition" off, because Jira skips the rules when it is on'),
        check('Request type present', null, 'The service project needs a request type for work orders'),
      ],
    };
  }

  // Reads and saves nothing. The admin confirms by sending the returned CSV through upload, which checks it again.
  async function previewPdf({ pdf, url, assetKeys }) {
    const { drawings: read, errors, csv } = await readTitleBlock(Buffer.from(pdf, 'base64'), { url, assetKeys }, today());
    return { drawing: errors.length ? null : read[0], errors, csv };
  }

  // A register holding any drawing that is not a demo one is a real register and is left untouched.
  async function refuseRealRegister() {
    if ((await drawings()).some((d) => !demoId(d.url))) {
      throw new Refused('This register already has drawings that are not demo data, so demo data was not loaded');
    }
  }

  // Stands in for the drawing office in a demo. Rev E is dated today on the app clock.
  async function issueDemo({ revision }) {
    if (!demoMode) throw new Refused('Demo revisions can only be issued in demo mode');
    await refuseWhileClearing();
    await refuseRealRegister();
    return load(atSite(revision === 'D' ? DEMO_REV_D : demoRevE(today()), await siteUrl()));
  }

  // Loading while the demo is being cleared would lose part of what was loaded.
  async function refuseWhileClearing() {
    if ((await clearJob.status()).state === 'running') throw new Refused('Demo data is being cleared. Wait until that has finished');
  }

  // Which work orders lose their Catena records, so the administrator sees them before confirming.
  async function previewClear() {
    if (!demoMode) throw new Refused('Demo data can only be cleared in demo mode');
    return { workOrders: await clearPreview() };
  }

  async function clearDemo({ workOrders }) {
    if (!demoMode) throw new Refused('Demo data can only be cleared in demo mode');
    return clearJob.start(workOrders);
  }

  async function loadDemo() {
    await refuseWhileClearing();
    const { startedAt } = await clearJob.status();
    await refuseRealRegister();
    const site = await siteUrl();
    await loadDemoPeople(store);
    for (const asset of DEMO_ASSETS) await saveAsset(store, asset);
    const loaded = await load(atSite(DEMO_REGISTER, site));
    if ((await clearJob.status()).startedAt !== startedAt) {
      throw new Refused('Demo data was cleared while it was being loaded, so it is incomplete. Clear it again, then load it');
    }
    return {
      ...loaded,
      note: 'Next: open a work order in the service project, open "Catena work pack" on it and enter asset CV-3.',
    };
  }

  async function linkWorkOrder({ issueKey, assetKey }) {
    if (!(await canEdit(issueKey))) throw new Refused('You cannot edit this work item');
    const asset = await findAsset(store, assetKey);
    if (asset.state !== 'found') throw new Refused(`Asset ${asset.state === 'none' ? 'not found' : 'index not connected'}`);
    const linked = (await drawings()).filter((d) => d.status === 'issued' && d.assetKeys.includes(assetKey.toUpperCase()));
    if (!linked.length) return { ok: true, count: 0, note: 'No issued drawing lists this asset' };
    return connector.link(linked, issueKey);
  }

  async function readWorkOrder({ issueKey }, cloudId) {
    const issue = await readIssue(issueKey);
    return readLinkedDesigns({
      requestGraph,
      cloudId,
      issueId: issue.id,
      expected: (await connector.linkedTo(issueKey)).length,
      now: now(),
    });
  }

  return { overview, loadDemo, previewClear, clearDemo, clearStatus: clearJob.status, issueDemo, upload: load, previewPdf, publish: connector.publishRegister, linkWorkOrder, readWorkOrder };
}
