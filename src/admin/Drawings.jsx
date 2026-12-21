import React, { useEffect, useState } from 'react';
import { Button, DynamicTable, Inline, Label, Link, Lozenge, Stack, Text, Textfield } from '@forge/react';
import { demoId } from '../demo/register.js';
import { AddDrawings } from './AddDrawings.jsx';
import { Message } from './message.jsx';
import { visible } from './steps.js';

const head = { cells: ['Number', 'Revision', 'Title', 'State', 'Issued'].map((content) => ({ key: content, content })) };
// A demo drawing has no page of its own to open.
const row = (d) => ({
  key: `${d.number}-${d.revision}`,
  cells: [
    { key: 'number', content: demoId(d.url) ? <Text>{d.number}</Text> : <Link href={d.url} openNewTab>{d.number}</Link> },
    { key: 'revision', content: <Text>{d.revision}</Text> },
    { key: 'title', content: <Text>{d.title}</Text> },
    { key: 'state', content: <Lozenge appearance={d.status === 'issued' ? 'success' : 'default'}>{d.status}</Lozenge> },
    { key: 'issued', content: <Text>{d.issuedDate}</Text> },
  ],
});

export const Drawings = ({ overview, call, run, busy, message }) => {
  const [drawings, setDrawings] = useState(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let current = true;
    call('drawings').then((reply) => {
      if (!current) return;
      setError(reply.ok ? null : reply.error);
      if (reply.ok) setDrawings(reply.result);
    });
    return () => { current = false; };
  }, [overview.registerVersion]);

  const { items, note } = visible(drawings ?? [], search);
  const { graph } = overview;
  return (
    <Stack space="space.200">
      <Inline space="space.100">
        <Button appearance={adding ? 'default' : 'primary'} onClick={() => setAdding(!adding)}>{adding ? 'Close' : 'Add drawings'}</Button>
        {graph && (graph.error || graph.count !== overview.drawings) ? <Button isDisabled={busy} onClick={() => run('publish')}>Write to graph</Button> : null}
      </Inline>
      {adding ? <AddDrawings call={call} run={run} busy={busy} /> : null}
      {message('upload', 'publish')}
      {error ? <Message appearance="error" lines={[error]} /> : null}
      {!drawings && !error ? <Text>Loading the drawings...</Text> : null}
      {drawings && !drawings.length ? <Text>No drawings are loaded.</Text> : null}
      {drawings?.length ? (
        <Stack space="space.100">
          <Label labelFor="drawing-search">Search by number or title</Label>
          <Textfield id="drawing-search" onChange={(e) => setSearch(e.target.value)} />
          {note ? <Text>{note}</Text> : null}
          {items.length ? <DynamicTable label="Drawings" head={head} rows={items.map(row)} rowsPerPage={20} /> : null}
        </Stack>
      ) : null}
    </Stack>
  );
};
