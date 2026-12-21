import React, { useEffect, useState } from 'react';
import { Button, Heading, Inline, Stack, Text, User } from '@forge/react';
import { invoke } from '@forge/bridge';
import { siteTimes } from '../rules/time.js';

export const NotifyList = ({ timeZone }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const run = async (name, payload = {}) => {
    try {
      const reply = await invoke(name, payload);
      setError(reply.error ?? null);
      if (!reply.error) setData(reply);
    } catch (e) {
      setError(e.message || 'The notify list could not be loaded.');
    }
  };
  useEffect(() => { run('checklist'); }, []);

  if (!data) return error ? <Text>{error}</Text> : null;
  return (
    <Stack space="space.100">
      <Heading size="small">Notify</Heading>
      {error ? <Text>{error}</Text> : null}
      {data.items.map((item) => (
        <Inline key={item.name} space="space.100" alignBlock="center">
          <Text>{item.name}</Text>
          {item.at ? <Text>{siteTimes(`told ${item.at}, recorded by`, timeZone)}</Text> : null}
          {item.by ? <User accountId={item.by} /> : null}
          {!item.at && data.canEdit ? <Button onClick={() => run('tick', { name: item.name })}>Told</Button> : null}
        </Inline>
      ))}
    </Stack>
  );
};
