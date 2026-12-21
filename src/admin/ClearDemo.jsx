import React, { useEffect, useState } from 'react';
import {
  Button, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, SectionMessage, Stack, Text,
} from '@forge/react';

const WHAT = [['drawings', 'drawings'], ['assets', 'assets'], ['people', 'people'], ['pack', 'work packs'],
  ['evidence', 'field records'], ['files', 'files'], ['gap', 'gaps'], ['update', 'as-built updates']];
const counts = (removed) => WHAT.filter(([key]) => removed[key]).map(([key, name]) => `${removed[key]} ${name}`).join(', ');

// Asks once, starts the clear and shows how it ended.
export const ClearDemo = ({ call, isDisabled, onDone }) => {
  // null when closed; otherwise the work orders that would lose their records.
  const [asking, setAsking] = useState(null);
  const [looking, setLooking] = useState(false);
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const running = job?.state === 'running';

  const read = async (name, payload) => {
    const reply = await call(name, payload);
    setError(reply.ok ? null : reply.error);
    if (reply.ok) setJob(reply.result);
    // A new object even when the state is the same, so the next look is planned.
    else setJob((j) => (j ? { ...j } : j));
    return reply.ok ? reply.result.state : null;
  };
  const ask = async () => {
    setLooking(true);
    const reply = await call('previewClear');
    setError(reply.ok ? null : reply.error);
    if (reply.ok) setAsking(reply.result.workOrders);
    setLooking(false);
  };
  useEffect(() => { read('clearStatus'); }, []);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setTimeout(async () => {
      const state = await read('clearStatus');
      if (state && state !== 'running') onDone();
    }, 3000);
    return () => clearTimeout(timer);
  }, [job]);

  const { result } = job ?? {};
  return (
    <Stack space="space.100" alignInline="start">
      <Button isDisabled={isDisabled || running || looking} onClick={ask}>Clear demo data</Button>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {running ? <SectionMessage><Text>Clearing the demo data. You can leave this page.</Text></SectionMessage> : null}
      {job?.state === 'done' || job?.state === 'failed' ? (
        <SectionMessage appearance={job.state === 'done' ? 'success' : 'error'} title={job.state === 'done' ? 'Demo data cleared' : 'Not everything was cleared'}>
          {job.error ? <Text>{job.error}</Text> : null}
          {result?.left.length ? <Text>{result.left.join(' ')} Run it again.</Text> : null}
          {result && counts(result.removed) ? <Text>Removed: {counts(result.removed)}.</Text> : null}
          {result?.notes.map((note) => <Text key={note}>{note}</Text>)}
        </SectionMessage>
      ) : null}
      <ModalTransition>
        {asking ? (
          <Modal onClose={() => setAsking(null)}>
            <ModalHeader><ModalTitle>Clear demo data?</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>This removes the demo drawings (from the Teamwork Graph too), assets and people, with the portal accounts linked to them. The clock goes back to real time.</Text>
                <Text>{asking.length
                  ? `These ${asking.length} work order(s) are on a demo asset and lose their work pack, gaps, field record and photos: ${asking.slice(0, 10).join(', ')}${asking.length > 10 ? ` and ${asking.length - 10} more` : ''}. If one of them is real work, cancel.`
                  : 'No work order is on a demo asset.'}</Text>
                <Text>Your own drawings, people and records stay, and so do Jira work items and Confluence pages.</Text>
                <Text>This cannot be undone.</Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setAsking(null)}>Cancel</Button>
              <Button appearance="danger" onClick={() => { read('clearDemo', { workOrders: asking }); setAsking(null); }}>Clear demo data</Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};
