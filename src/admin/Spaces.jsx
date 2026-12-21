import React, { useEffect, useState } from 'react';
import { Button, Inline, Label, Select, Stack, Text } from '@forge/react';
import { Message } from './message.jsx';

// The service projects Catena works in, and turning it on for another.
export const Spaces = ({ overview, call, run, busy, message }) => {
  const [found, setFound] = useState(null);
  const [error, setError] = useState(null);
  const [chosen, setChosen] = useState(null);

  useEffect(() => {
    let current = true;
    call('serviceProjects').then((reply) => {
      if (!current) return;
      setError(reply.ok ? null : reply.error);
      if (reply.ok) setFound(reply.result);
    });
    return () => { current = false; };
  }, []);

  const on = overview.projects;
  const options = (found?.projects ?? []).filter((p) => !on.some((x) => x.id === p.id))
    .map((p) => ({ value: p.id, label: `${p.name} (${p.key})${p.teamManaged ? ', team-managed: the release rule does not work there' : ''}` }));
  const picked = options.find((o) => o.value === chosen);
  const turnOn = async () => { await run('turnOnProject', { id: chosen }); setChosen(null); };
  return (
    <Stack space="space.150">
      {on.map((p) => (
        <Inline key={p.id} space="space.150" alignBlock="center">
          <Text>{`${p.name} (${p.key})`}</Text>
          <Button appearance="subtle" isDisabled={busy} onClick={() => run('turnOffProject', { id: p.id })}>{`Turn off for ${p.key}`}</Button>
        </Inline>
      ))}
      {error ? <Message appearance="error" lines={[error]} /> : null}
      {!found && !error ? <Text>Loading your service projects...</Text> : null}
      {found && !found.projects.length ? <Text>There is no service project yet. Create one in Jira first.</Text> : null}
      {options.length ? (
        <Stack space="space.100">
          <Label labelFor="service-project">Service project</Label>
          <Select key={on.length} inputId="service-project" options={options} placeholder="Choose a service project" onChange={(o) => setChosen(o?.value ?? null)} />
          <Inline><Button appearance={on.length ? 'default' : 'primary'} isDisabled={busy || !picked} onClick={turnOn}>Turn on Catena</Button></Inline>
        </Stack>
      ) : null}
      {found?.more ? <Text>Only the first 100 service projects are listed. For another one, use "Turn on for this space" in the work pack panel of a work order there.</Text> : null}
      {message('turnOnProject', 'turnOffProject')}
    </Stack>
  );
};

export const SpacesTab = (props) => (
  <Stack space="space.200">
    <Text>Catena works only in these service projects. Turning one off deletes nothing.</Text>
    {props.overview.projects.length ? null : <Text>It is not turned on anywhere.</Text>}
    <Spaces {...props} />
  </Stack>
);
