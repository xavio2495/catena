import { saveAsset } from '../assets/index.js';
import { DEMO_ASSETS } from '../demo/assets.js';
import { loadDemoPeople } from '../demo/people.js';
import { atSite, DEMO_REGISTER, DEMO_REV_D, demoId, demoRevE } from '../demo/register.js';
import { listProjects, turnOff, turnOn } from '../projects.js';
import { loadRegister } from '../register/loadRegister.js';
import { oneDrawing, readTitleBlock } from '../register/titleBlock.js';
import { Refused } from './guards.js';

// Every handler here runs only after the caller was confirmed as a Jira administrator.
export function createAdmin({
  store, connector, setupState, siteUrl, readServiceProject, readPages, setUpDatabase, demoMode, clearJob, clearPreview, readStillOn, readFile, now = () => new Date(),
}) {
  // shortcut: dates are UTC, so a site ahead of UTC cannot load a drawing issued "today" for a few hours
  const today = () => now().toISOString().slice(0, 10);
  const drawings = async () => (await store.get('register', 'main'))?.body.drawings ?? [];

  async function load(csv) {
    const { replaced, ...result } = await loadRegister(store, csv, today());
    if (result.errors.length) return result;
    // The register is saved at this point: a graph failure is reported separately and can be retried.
    const [published, still] = await Promise.all([
      connector.publishRegister(), replaced.length ? readStillOn(replaced) : null,
    ]);
    return { ...result, published, still };
  }

  // procedure is left out after an action: nothing on this page can change it, and it costs two Confluence calls.
  async function overview({ withProcedure = true } = {}) {
    const [connection, choices] = await Promise.all([connector.status(), setupState.read()]);
    let stored = null;
    let settingUp = false;
    try {
      const [register, people, hasPack, projects] = await Promise.all([store.get('register', 'main'), store.get('people', 'main'), store.has('pack'), listProjects(store)]);
      stored = { register, people, hasPack, projects };
    } catch (error) {
      console.error('Overview read failed', { name: error.name, code: error.code });
      try {
        await setUpDatabase();
        settingUp = true;
      } catch (queueError) {
        console.error('Database setup could not be queued', { name: queueError.name });
      }
    }
    const drawingList = stored?.register?.body.drawings ?? [];
    const procedure = withProcedure ? await readPages() : null;
    const done = (ok) => (ok ? 'done' : 'todo');
    return {
      ready: stored !== null,
      settingUp,
      graph: connection && { connectedAt: connection.connectedAt, count: connection.count ?? 0, error: connection.error ?? null },
      drawings: drawingList.length,
      superseded: drawingList.filter((d) => d.status === 'superseded').length,
      registerVersion: stored?.register?.version ?? 0,
      people: stored?.people?.body.people?.length ?? 0,
      peopleVersion: stored?.people?.version ?? 0,
      projects: (stored?.projects ?? []).map(({ id, key, name }) => ({ id, key, name })),
      ruleRanAt: choices.ruleRanAt,
      ruleMarked: choices.ruleMarked,
      ...(procedure && { procedure: { state: procedure.state, reason: procedure.reason ?? null, name: procedure.items?.[0]?.name ?? null } }),
      // A step the app cannot check is "marked", never "done".
      steps: {
        drawings: done(drawingList.length),
        graph: connection || !choices.graphSkipped ? done(connection && !connection.error) : 'skipped',
        ...(procedure && { procedure: done(procedure.state === 'found') }),
        rule: choices.ruleRanAt ? 'done' : choices.ruleMarked ? 'marked' : 'todo',
        order: done(stored?.hasPack && stored.projects.length),
      },
    };
  }

  const listDrawings = async () => (await drawings()).map(({ number, title, revision, status, issuedDate, url }) => ({ number, title, revision, status, issuedDate, url }));

  async function turnOnProject({ id }, accountId) {
    const { key, name } = await readServiceProject(id);
    await turnOn(store, { id, key, name }, { by: accountId, at: new Date().toISOString() });
    return { ok: true };
  }

  async function turnOffProject({ id }) {
    await turnOff(store, id);
    return { ok: true };
  }

  // done is what the administrator says, so it is kept with who said it and when.
  async function chooseStep({ step, done }, accountId) {
    if (step === 'graph') await setupState.choose({ graphSkipped: done });
    else await setupState.choose({ ruleMarked: done ? { by: accountId, at: new Date().toISOString() } : null });
    return { ok: true };
  }

  // Reads and saves nothing. The admin confirms by sending the returned CSV through upload, which checks it again.
  async function previewPdf({ file, url, assetKeys }) {
    const bytes = await readFile(file);
    if (!bytes) throw new Refused('The PDF did not arrive. Choose it again');
    const { drawings: read, errors, csv, found } = await readTitleBlock(bytes, { url, assetKeys }, today());
    return { drawing: errors.length ? null : read[0], errors, csv, found };
  }

  // Many CAD files draw their text as lines or label nothing, so a person can type what the PDF does not say.
  async function previewTyped({ url, assetKeys, ...row }) {
    const { drawings: read, errors, csv } = oneDrawing(row, { url, assetKeys }, today());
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
    return loaded;
  }

  return { overview, loadDemo, previewClear, clearDemo, clearStatus: clearJob.status, issueDemo, upload: load, previewPdf, previewTyped, publish: connector.publishRegister, listDrawings, chooseStep, turnOnProject, turnOffProject };
}
