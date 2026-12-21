import React from 'react';
import { Button, Inline, SectionMessage, Stack, Text } from '@forge/react';
import { OFF } from '../projects.js';

// Shown instead of any data in a project where Catena is off.
export const Off = ({ data, run, busy, error }) => (
  <Stack space="space.150">
    <Text>{OFF}</Text>
    {data.canTurnOn ? (
      <Inline><Button appearance="primary" isDisabled={busy} onClick={() => run('turnOn')}>Turn on for this space</Button></Inline>
    ) : null}
    {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
  </Stack>
);
