import React, { useEffect, useState } from 'react';
import { Button, Heading, Stack, Text, User } from '@forge/react';
import { invoke } from '@forge/bridge';
import { siteTimes } from '../rules/time.js';
import { Problem, Row, Small } from '../ui/parts.jsx';

// Read only once it is on screen.
export const NotifyList = ({ timeZone, visible }) => {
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
  useEffect(() => { if (visible && !data) run('checklist'); }, [visible]);

  return (
    <Stack space="space.100">
      <Heading as="h3" size="xsmall">{data ? `Told ${data.items.filter((i) => i.at).length} of ${data.items.length}` : 'Who has been told'}</Heading>
      {data || error ? null : <Text>Loading...</Text>}
      {(data?.items ?? []).map((item) => (
        <Stack key={item.name} space="space.025">
          <Row>
            <Text>{item.name}</Text>
            {!item.at && data.canEdit ? <Button spacing="compact" onClick={() => run('tick', { name: item.name })}>Told</Button> : null}
            {!item.at && !data.canEdit ? <Small>not told yet</Small> : null}
          </Row>
          {item.at ? <Small>{siteTimes(`Told ${item.at}`, timeZone)}</Small> : null}
          {item.by ? <User accountId={item.by} /> : null}
        </Stack>
      ))}
      <Problem text={error} />
    </Stack>
  );
};
