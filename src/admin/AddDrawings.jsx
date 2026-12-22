import React, { useState } from 'react';
import { Button, FilePicker, Heading, Inline, Label, Stack, Text, Textfield } from '@forge/react';
import { Message } from './message.jsx';

const VALUES = [['number', 'Drawing number'], ['title', 'Title'], ['revision', 'Revision'], ['date', 'Issue date, like 2026-03-04']];

// Pick a PDF or type the details, check them, then save.
const OneDrawing = ({ call, isDisabled, save, cancel }) => {
  const [url, setUrl] = useState('');
  const [assetKeys, setAssetKeys] = useState('');
  const [typed, setTyped] = useState(null); // null until the person has to type
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  // A changed field makes the shown values out of date.
  const edit = (set) => (e) => { set(e.target.value); setPreview(null); };
  const type = (key) => edit((value) => setTyped((t) => ({ ...t, [key]: value })));
  const ready = url.trim() && assetKeys.trim();

  const check = async (name, payload) => {
    setPreview(null);
    if (!ready) return setPreview({ errors: ['Enter the URL and asset keys first.'] });
    setChecking(true);
    const reply = await call(name, { ...payload, url: url.trim(), assetKeys: assetKeys.trim() });
    const result = reply.ok ? reply.result : { errors: [reply.error] };
    setPreview(result);
    if (!typed && !result.drawing) setTyped({ number: '', title: '', revision: '', date: '', ...result.found });
    setChecking(false);
  };
  const read = (files) => {
    const file = files?.[0];
    if (!file) return setPreview(null);
    if (file.size <= 340_000) return check('previewPdf', { pdf: file.data });
    setPreview({ errors: ['The PDF is larger than 340 KB, so it was not read. Type its details instead.'] });
    setTyped((t) => t ?? {});
  };

  const d = preview?.drawing;
  return (
    <Stack space="space.100">
      <Heading as="h4" size="small">One drawing</Heading>
      <Label labelFor="pdf-url">Drawing URL (https)</Label>
      <Textfield id="pdf-url" defaultValue={url} onChange={edit(setUrl)} />
      <Label labelFor="pdf-assets">Asset keys, separated with ;</Label>
      <Textfield id="pdf-assets" defaultValue={assetKeys} onChange={edit(setAssetKeys)} />
      {typed ? null : <FilePicker label="Drawing PDF" description="One sheet, up to 340 KB. What it does not say, you can type." onChange={read} />}
      {checking ? <Text>Checking...</Text> : null}
      {preview?.errors.length ? <Message appearance="error" lines={['Nothing was saved.', ...preview.errors]} /> : null}
      {typed ? VALUES.map(([key, label]) => (
        <Stack key={key} space="space.050">
          <Label labelFor={`typed-${key}`}>{label}</Label>
          <Textfield id={`typed-${key}`} defaultValue={typed[key] ?? ''} onChange={type(key)} />
        </Stack>
      )) : null}
      {d ? (
        <Message appearance="information" lines={[typed ? 'Typed by you. Check it before saving.' : 'Read from the PDF. Check it before saving.',
          `Number: ${d.number}`, `Title: ${d.title}`, `Revision: ${d.revision}`, `Issued: ${d.issuedDate}`, `Asset keys: ${d.assetKeys.join(', ')}`]}
        />
      ) : null}
      <Inline space="space.100">
        {d ? <Button appearance="primary" isDisabled={isDisabled} onClick={() => save(preview.csv)}>Save this drawing</Button> : null}
        {typed && !d ? (
          <Button
            appearance="primary"
            isDisabled={checking || VALUES.some(([key]) => !typed[key]?.trim())}
            onClick={() => check('previewTyped', Object.fromEntries(VALUES.map(([key]) => [key, typed[key].trim()])))}
          >
            Check
          </Button>
        ) : null}
        {typed ? null : <Button onClick={() => setTyped({})}>Type the details</Button>}
        <Button appearance="subtle" onClick={cancel}>Back to CSV</Button>
      </Inline>
    </Stack>
  );
};

export const AddDrawings = ({ call, run, busy }) => {
  const [single, setSingle] = useState(false);
  const [error, setError] = useState(null);

  const upload = async (files) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 400_000) return setError('The file is larger than 400 KB.');
    setError(null);
    await run('upload', { csv: new TextDecoder().decode(Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))) });
  };

  if (single) return <OneDrawing call={call} isDisabled={busy} save={(csv) => run('upload', { csv })} cancel={() => setSingle(false)} />;
  return (
    <Stack space="space.100">
      <FilePicker
        label="Drawing register (CSV)"
        description="Columns: number, title, revision, status, issued date, url, asset keys"
        onChange={upload}
      />
      {error ? <Message appearance="error" lines={[error]} /> : null}
      <Inline><Button appearance="subtle" isDisabled={busy} onClick={() => setSingle(true)}>Add one drawing instead</Button></Inline>
    </Stack>
  );
};
