import React, { useState } from 'react';
import { Button, FilePicker, Heading, Inline, Label, Stack, Text, Textfield } from '@forge/react';
import { Message } from './message.jsx';

// Pick a PDF, check what was read from it, then save.
const PdfUpload = ({ call, isDisabled, save, cancel }) => {
  const [url, setUrl] = useState('');
  const [assetKeys, setAssetKeys] = useState('');
  const [preview, setPreview] = useState(null);
  const [reading, setReading] = useState(false);
  // A changed field makes the shown values out of date.
  const edit = (set) => (e) => { set(e.target.value); setPreview(null); };

  const read = async (files) => {
    const file = files?.[0];
    setPreview(null);
    if (!file) return;
    if (file.size > 340_000) return setPreview({ errors: ['The PDF is larger than 340 KB. Add the drawing by CSV instead.'] });
    if (!url.trim() || !assetKeys.trim()) return setPreview({ errors: ['Enter the URL and asset keys first, then choose the file.'] });
    setReading(true);
    const reply = await call('previewPdf', { pdf: file.data, url: url.trim(), assetKeys: assetKeys.trim() });
    setPreview(reply.ok ? reply.result : { errors: [reply.error] });
    setReading(false);
  };

  const d = preview?.drawing;
  return (
    <Stack space="space.100">
      <Heading as="h4" size="small">One drawing from a PDF</Heading>
      <Label labelFor="pdf-url">Drawing URL (https)</Label>
      <Textfield id="pdf-url" defaultValue={url} onChange={edit(setUrl)} />
      <Label labelFor="pdf-assets">Asset keys, separated with ;</Label>
      <Textfield id="pdf-assets" defaultValue={assetKeys} onChange={edit(setAssetKeys)} />
      <FilePicker label="Drawing PDF" description="One sheet with a text layer, up to 340 KB" onChange={read} />
      {reading ? <Text>Reading the PDF...</Text> : null}
      {preview?.errors.length ? <Message appearance="error" lines={['Nothing was saved.', ...preview.errors]} /> : null}
      {d ? (
        <Message appearance="information" lines={['Read from the PDF. Check it before saving.',
          `Number: ${d.number}`, `Title: ${d.title}`, `Revision: ${d.revision}`, `Issued: ${d.issuedDate}`, `Asset keys: ${d.assetKeys.join(', ')}`]}
        />
      ) : null}
      <Inline space="space.100">
        {d ? <Button appearance="primary" isDisabled={isDisabled} onClick={() => save(preview.csv)}>Save this drawing</Button> : null}
        <Button appearance="subtle" onClick={cancel}>Back to CSV</Button>
      </Inline>
    </Stack>
  );
};

export const AddDrawings = ({ call, run, busy }) => {
  const [asPdf, setAsPdf] = useState(false);
  const [error, setError] = useState(null);

  const upload = async (files) => {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 400_000) return setError('The file is larger than 400 KB.');
    setError(null);
    await run('upload', { csv: new TextDecoder().decode(Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))) });
  };

  if (asPdf) return <PdfUpload call={call} isDisabled={busy} save={(csv) => run('upload', { csv })} cancel={() => setAsPdf(false)} />;
  return (
    <Stack space="space.100">
      <FilePicker
        label="Drawing register (CSV)"
        description="Columns: number, title, revision, status, issued date, url, asset keys"
        onChange={upload}
      />
      {error ? <Message appearance="error" lines={[error]} /> : null}
      <Inline><Button appearance="subtle" isDisabled={busy} onClick={() => setAsPdf(true)}>Add one drawing from a PDF instead</Button></Inline>
    </Stack>
  );
};
