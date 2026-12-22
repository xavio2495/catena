import React from 'react';
import { Button, Heading, Inline, Stack, Text } from '@forge/react';
import { siteTimes } from '../rules/time.js';
import { ClearDemo } from './ClearDemo.jsx';

const Part = ({ title, text, children }) => (
  <Stack space="space.100">
    <Heading as="h3" size="small">{title}</Heading>
    <Text>{text}</Text>
    {children}
  </Stack>
);

export const DemoTools = ({ overview, call, run, busy, message, refresh }) => {
  const { demoTime } = overview.demo;
  const go = (name, payload) => () => run(name, payload);
  return (
    <Stack space="space.400">
      <Part title="Demo site" text="Twelve drawings, ten assets and two contractors for a made-up building.">
        <Inline><Button isDisabled={busy} onClick={go('loadDemo')}>Load demo site</Button></Inline>
        {message('loadDemo')}
      </Part>
      <Part title="New revisions" text="Issue Rev D, then check a work order again: release is blocked. Rev E closes an as-built update recorded on an earlier day.">
        <Inline space="space.100" shouldWrap>
          <Button isDisabled={busy} onClick={go('issueDemo', { revision: 'D' })}>Issue FP-201 Rev D</Button>
          <Button isDisabled={busy} onClick={go('issueDemo', { revision: 'E' })}>Issue FP-201 Rev E</Button>
        </Inline>
        {message('issueDemo')}
      </Part>
      <Part title="Clock" text={demoTime ? siteTimes(`Moved ahead to ${demoTime}.`) : 'Real time. Move it ahead to see limits and due dates pass.'}>
        <Inline space="space.100" shouldWrap>
          <Button isDisabled={busy} onClick={go('setClock', { hours: 8 })}>Forward 8 hours</Button>
          <Button isDisabled={busy} onClick={go('setClock', { hours: 24 })}>Forward 1 day</Button>
          <Button isDisabled={busy} onClick={go('setClock', { hours: 168 })}>Forward 7 days</Button>
          <Button isDisabled={busy || !demoTime} onClick={go('setClock', { hours: 0 })}>Back to real time</Button>
        </Inline>
        {message('setClock')}
      </Part>
      <Part title="Clear demo data" text="Takes out everything the demo added. Your own data stays.">
        <ClearDemo call={call} isDisabled={busy} onDone={refresh} />
      </Part>
    </Stack>
  );
};
