import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, FilePicker, Heading, Inline, Label, Link, Lozenge, SectionMessage, Spinner, Stack, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';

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
  for (const item of result.closed ?? []) lines.push(`As-built item closed: ${item.title} (${item.by.number} Rev ${item.by.revision}).`);
  if (graph && !graph.ok) return { appearance: 'warning', lines: [...lines, `Graph write failed: ${graph.error}. Use "Write register to graph" to retry.`] };
  if (graph) lines.push(`Written to the graph: ${graph.count} drawing(s).`);
  if (result.note) lines.push(result.note);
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
          <Text>Connected since {connection.connectedAt}</Text>
          <Text>Last sync: {connection.lastSyncAt ?? 'never'}. Drawings in the graph: {connection.count ?? 0}</Text>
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

const App = () => {
  const [overview, setOverview] = useState(null);
  const [message, setMessage] = useState(null);
  const [drawingList, setDrawingList] = useState(null);
  const [busy, setBusy] = useState(false);
  const [issueKey, setIssueKey] = useState('');
  const [assetKey, setAssetKey] = useState('');
  const issue = issueKey.trim().toUpperCase();

  const refresh = async () => setOverview(await call('overview'));
  useEffect(() => { refresh(); }, []);
  // While the database is being created, look again until it is there.
  useEffect(() => {
    if (!overview?.result?.settingUp) return undefined;
    const timer = setTimeout(refresh, 15000);
    return () => clearTimeout(timer);
  }, [overview]);

  const run = async (name, payload) => {
    setBusy(true);
    setMessage(describe(await call(name, payload)));
    await refresh();
    setBusy(false);
  };

  const upload = async (files) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 400_000) {
      setMessage({ appearance: 'error', lines: ['The file is larger than 400 KB.'] });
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

  if (!overview) return <Spinner label="Loading" />;
  return (
    <Stack space="space.200">
      {overview.result?.settingUp ? <Message appearance="information" lines={['Setting up the database. This page checks again by itself.']} /> : null}
      {overview.ok ? <Status overview={overview.result} /> : <Message appearance="error" lines={[overview.error]} />}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={busy} onClick={() => run('loadDemo')}>Load demo site</Button>
        <Button isDisabled={busy} onClick={() => run('publish')}>Write register to graph</Button>
      </Inline>
      <FilePicker
        label="Upload a drawing register (CSV)"
        description="Columns: number, title, revision, status, issued date, url, asset keys"
        onChange={upload}
      />
      {message ? <Message {...message} /> : null}

      <Heading size="medium">Work order drawings</Heading>
      <Label labelFor="issue">Work item key</Label>
      <Textfield id="issue" value={issueKey} onChange={(e) => setIssueKey(e.target.value)} />
      <Label labelFor="asset">Asset key, for example CV-3</Label>
      <Textfield id="asset" value={assetKey} onChange={(e) => setAssetKey(e.target.value)} />
      <Inline space="space.100">
        <Button isDisabled={busy} onClick={() => run('linkWorkOrder', { issueKey: issue, assetKey: assetKey.trim().toUpperCase() })}>Link drawings</Button>
        <Button isDisabled={busy} onClick={readDrawings}>Show linked drawings</Button>
      </Inline>
      {drawingList && !drawingList.ok ? <Message appearance="error" lines={[drawingList.error]} /> : null}
      {drawingList?.ok ? (
        <Stack space="space.100">
          <Text>Drawings: {drawingList.result.state}. Source: {drawingList.result.source}, {drawingList.result.at}</Text>
          {drawingList.result.error ? <Message appearance="warning" lines={[drawingList.result.error]} /> : null}
          {drawingList.result.items.map((d) => (
            <Link key={d.id} href={d.url} openNewTab>{d.displayName}</Link>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
