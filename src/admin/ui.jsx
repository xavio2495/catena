import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, FilePicker, Heading, Inline, Label, Lozenge, SectionMessage, Spinner, Stack, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { DemoBanner } from '../demo/Banner.jsx';
import { DrawingLink } from '../demo/DrawingLink.jsx';
import { ClearDemo } from './ClearDemo.jsx';
import { Contractors } from './Contractors.jsx';
import { siteTimes } from '../rules/time.js';

const call = async (name, payload = {}) => {
  try {
    return await invoke(name, payload);
  } catch (error) {
    return { ok: false, error: `The call did not reach the app (${error.name})` };
  }
};

// What happened after a load or a publish, in words.
function describe({ ok, error, result }) {
  if (!ok) return { appearance: 'error', lines: [error] };
  if (result.errors?.length) return { appearance: 'error', lines: ['Nothing was loaded.', ...result.errors] };
  const graph = result.published ?? (result.ok === undefined ? null : result);
  const lines = [];
  if (result.loaded !== undefined) lines.push(`Register saved: ${result.loaded} drawing(s) read.`);
  for (const d of result.superseded ?? []) lines.push(`${d.number} Rev ${d.revision} superseded by Rev ${d.by}.`);
  for (const item of result.closed ?? []) lines.push(`As-built item closed: ${item.title}, by Rev ${item.by.revision}.`);
  if (result.note) lines.push(result.note);
  if (graph && !graph.ok) return { appearance: 'warning', lines: [...lines, `Graph write failed: ${graph.error}. Use "Write register to graph" to retry.`] };
  if (graph) lines.push(`Written to the graph: ${graph.count} drawing(s).`);
  if (result.offsetMs !== undefined) {
    lines.push(result.demoTime ? siteTimes(`Demo time is now ${result.demoTime}.`) : 'The clock is back to real time.');
    lines.push('Reload any work order that is already open.');
  }
  return { appearance: 'success', lines };
}

const Message = ({ appearance, lines }) => (
  <SectionMessage appearance={appearance}>
    {lines.map((line) => <Text key={line}>{line}</Text>)}
  </SectionMessage>
);

const Status = ({ overview }) => {
  const { connection, drawings, superseded, checklist, assetSource } = overview;
  return (
    <Stack space="space.100">
      <Heading size="medium">Connector status</Heading>
      {connection ? (
        <Stack>
          <Text>{siteTimes(`Connected since ${connection.connectedAt}`)}</Text>
          <Text>{siteTimes(`Last sync: ${connection.lastSyncAt ?? 'never'}. Drawings in the graph: ${connection.count ?? 0}`)}</Text>
          {connection.error ? <Text>Last error: {connection.error}</Text> : null}
        </Stack>
      ) : (
        <Text>Not connected. Open Atlassian Administration, Apps, Connected apps, Catena, Connections, then Connect.</Text>
      )}
      <Text>Register: {drawings ?? 'not readable'} drawing(s), {superseded ?? 0} superseded. Assets from: {assetSource}.</Text>
      <Heading size="medium">Setup checklist</Heading>
      {checklist.map((line) => (
        <Inline key={line.label} space="space.100">
          <Lozenge appearance={line.ok === null ? 'moved' : line.ok ? 'success' : 'removed'}>
            {line.ok === null ? 'check by hand' : line.ok ? 'done' : 'to do'}
          </Lozenge>
          <Text>{line.label}{line.fix ? `. ${line.fix}` : ''}</Text>
        </Inline>
      ))}
    </Stack>
  );
};

// Pick a PDF, check what was read from it, then save.
const PdfUpload = ({ busy, setBusy, save }) => {
  const [url, setUrl] = useState('');
  const [assetKeys, setAssetKeys] = useState('');
  const [preview, setPreview] = useState(null);
  // A changed field makes the shown values out of date.
  const edit = (set) => (e) => { set(e.target.value); setPreview(null); };

  const read = async (files) => {
    const file = files?.[0];
    setPreview(null);
    if (!file) return;
    if (file.size > 340_000) return setPreview({ errors: ['The PDF is larger than 340 KB. Add the drawing by CSV instead.'] });
    if (!url.trim() || !assetKeys.trim()) return setPreview({ errors: ['Enter the URL and asset keys first, then choose the file.'] });
    setBusy(true);
    const reply = await call('previewPdf', { pdf: file.data, url: url.trim(), assetKeys: assetKeys.trim() });
    setPreview(reply.ok ? reply.result : { errors: [reply.error] });
    setBusy(false);
  };

  return (
    <Stack space="space.100">
      <Heading size="medium">Add one drawing from a PDF</Heading>
      <Label labelFor="pdf-url">Drawing URL (https)</Label>
      <Textfield id="pdf-url" defaultValue={url} onChange={edit(setUrl)} />
      <Label labelFor="pdf-assets">Asset keys, separated with ;</Label>
      <Textfield id="pdf-assets" defaultValue={assetKeys} onChange={edit(setAssetKeys)} />
      <FilePicker label="Drawing PDF" description="One sheet with a text layer, up to 340 KB" onChange={read} />
      {preview?.errors.length ? <Message appearance="error" lines={['Nothing was saved.', ...preview.errors]} /> : null}
      {preview?.drawing ? (
        <Stack space="space.100">
          <Text>Read from the PDF. Check it before saving:</Text>
          {[
            `Number: ${preview.drawing.number}`, `Title: ${preview.drawing.title}`, `Revision: ${preview.drawing.revision}`,
            `Issued: ${preview.drawing.issuedDate}`, `URL: ${preview.drawing.url}`, `Asset keys: ${preview.drawing.assetKeys.join(', ')}`,
          ].map((line) => <Text key={line}>{line}</Text>)}
          <Inline space="space.100">
            <Button appearance="primary" isDisabled={busy} onClick={() => { save(preview.csv); setPreview(null); }}>Save this drawing</Button>
            <Button isDisabled={busy} onClick={() => setPreview(null)}>Cancel</Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
};

const App = () => {
  const [overview, setOverview] = useState(null);
  const [message, setMessage] = useState(null);
  const [drawingList, setDrawingList] = useState(null);
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState({ demoMode: false, moves: 0 });
  const [issueKey, setIssueKey] = useState('');
  const [assetKey, setAssetKey] = useState('');
  const issue = issueKey.trim().toUpperCase();

  const refresh = async () => setOverview(await call('overview'));
  const readClock = async () => {
    const status = await call('demoStatus');
    setClock((c) => ({ demoMode: Boolean(status.demoMode), moves: c.moves + 1 }));
  };
  useEffect(() => { refresh(); readClock(); }, []);
  // While the database is being created, look again until it is there.
  useEffect(() => {
    if (!overview?.result?.settingUp) return undefined;
    const timer = setTimeout(refresh, 15000);
    return () => clearTimeout(timer);
  }, [overview]);

  const run = async (name, payload) => {
    setBusy(true);
    setMessage({ name, appearance: 'information', lines: ['Working...'] });
    setMessage({ name, ...describe(await call(name, payload)) });
    await refresh();
    if (name === 'setClock') await readClock();
    setBusy(false);
  };

  const upload = async (files) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 400_000) {
      setMessage({ name: 'upload', appearance: 'error', lines: ['The file is larger than 400 KB.'] });
      return;
    }
    const csv = new TextDecoder().decode(Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)));
    await run('upload', { csv });
  };

  const readDrawings = async () => {
    setBusy(true);
    setDrawingList(await call('readWorkOrder', { issueKey: issue }));
    setBusy(false);
  };

  const checkAgain = async () => {
    setBusy(true);
    await refresh();
    setBusy(false);
  };
  // Each message shows beside the buttons that caused it: the page is too long for one place.
  const messageFor = (...names) => (names.includes(message?.name) ? <Message {...message} /> : null);
  const notReady = busy || Boolean(overview?.result?.settingUp);

  if (!overview) return <Spinner label="Loading" />;
  return (
    <Stack space="space.200">
      <DemoBanner key={clock.moves} simulated={['the demo site data (drawings, assets, people)', 'the clock, when moved']} />
      {overview.result?.settingUp ? <Message appearance="information" lines={['Setting up the database. This page checks again by itself.']} /> : null}
      {overview.ok ? <Status overview={overview.result} /> : <Message appearance="error" lines={[overview.error]} />}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={notReady} onClick={() => run('loadDemo')}>Load demo site</Button>
        <Button isDisabled={notReady} onClick={() => run('publish')}>Write register to graph</Button>
        <Button isDisabled={busy} onClick={checkAgain}>Check again</Button>
      </Inline>
      {messageFor('loadDemo', 'publish')}
      <FilePicker
        label="Upload a drawing register (CSV)"
        description="Columns: number, title, revision, status, issued date, url, asset keys"
        onChange={upload}
      />
      <PdfUpload busy={busy} setBusy={setBusy} save={(csv) => run('upload', { csv })} />
      {messageFor('upload')}

      {clock.demoMode ? (
        <Stack space="space.100">
          <Heading size="medium">Demo drawing revisions</Heading>
          <Inline space="space.100">
            <Button isDisabled={busy} onClick={() => run('issueDemo', { revision: 'D' })}>Issue FP-201 Rev D</Button>
            <Button isDisabled={busy} onClick={() => run('issueDemo', { revision: 'E' })}>Issue FP-201 Rev E</Button>
          </Inline>
          <Text>Rev E is dated today on the app clock. It closes an as-built item only if the change was made on an earlier day, so you may need to move the clock forward 1 day first.</Text>
          <Heading size="medium">Demo clock</Heading>
          <Inline space="space.100">
            <Button isDisabled={busy} onClick={() => run('setClock', { hours: 8 })}>Forward 8 hours</Button>
            <Button isDisabled={busy} onClick={() => run('setClock', { hours: 24 })}>Forward 1 day</Button>
            <Button isDisabled={busy} onClick={() => run('setClock', { hours: 168 })}>Forward 7 days</Button>
            <Button isDisabled={busy} onClick={() => run('setClock', { hours: 0 })}>Back to real time</Button>
          </Inline>
          {messageFor('issueDemo', 'setClock')}
          <Heading size="medium">Clear demo data</Heading>
          <ClearDemo call={call} isDisabled={notReady} onDone={async () => { await refresh(); await readClock(); }} />
        </Stack>
      ) : null}

      {overview.ok && !overview.result.settingUp ? <Contractors call={call} overview={overview} refresh={refresh} /> : null}

      <Heading size="medium">Work order drawings</Heading>
      <Label labelFor="issue">Work item key</Label>
      <Textfield id="issue" defaultValue={issueKey} onChange={(e) => setIssueKey(e.target.value)} />
      <Label labelFor="asset">Asset key, for example CV-3</Label>
      <Textfield id="asset" defaultValue={assetKey} onChange={(e) => setAssetKey(e.target.value)} />
      <Inline space="space.100">
        <Button isDisabled={busy} onClick={() => run('linkWorkOrder', { issueKey: issue, assetKey: assetKey.trim().toUpperCase() })}>Link drawings</Button>
        <Button isDisabled={busy} onClick={readDrawings}>Show linked drawings</Button>
      </Inline>
      {messageFor('linkWorkOrder')}
      {drawingList && !drawingList.ok ? <Message appearance="error" lines={[drawingList.error]} /> : null}
      {drawingList?.ok ? (
        <Stack space="space.100">
          <Text>Drawings: {drawingList.result.state}. Source: {drawingList.result.source}, {drawingList.result.at}</Text>
          {drawingList.result.error ? <Message appearance="warning" lines={[drawingList.result.error]} /> : null}
          {drawingList.result.items.map((d) => (
            <DrawingLink key={d.id} url={d.url} label={d.displayName} />
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
