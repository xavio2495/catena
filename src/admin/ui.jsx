import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Inline, Lozenge, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { DemoBanner } from '../demo/Banner.jsx';
import { Contractors } from './Contractors.jsx';
import { DemoTools } from './DemoTools.jsx';
import { Drawings } from './Drawings.jsx';
import { Setup } from './Setup.jsx';
import { describe, Message } from './message.jsx';
import { SpacesTab } from './Spaces.jsx';
import { currentStep, finished, merged, STEPS } from './steps.js';

const panel = xcss({ paddingBlockStart: 'space.200' });

const call = async (name, payload = {}) => {
  try {
    return await invoke(name, payload);
  } catch (error) {
    return { ok: false, error: `The call did not reach the app (${error.name}). Try again.` };
  }
};

const Status = ({ overview, current }) => {
  const { graph, drawings, procedure, steps } = overview;
  if (current) return <Text>{`${finished(steps)} of ${STEPS.length} steps done`}</Text>;
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text>{`${drawings} drawings`}</Text>
      <Lozenge appearance={graph ? 'success' : 'default'}>{graph ? 'Graph connected' : 'Graph skipped'}</Lozenge>
      <Lozenge appearance="success">{`Procedure ${procedure.state}`}</Lozenge>
    </Inline>
  );
};

const App = () => {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState(null);
  // A tab reads its data when it is first opened, and keeps what was typed there afterwards.
  const [seen, setSeen] = useState([]);
  const openTab = (name) => { setSeen((all) => [...all, shown, name]); setTab(name); };

  const patch = (next) => setOverview((old) => merged(old, next));
  const refresh = async () => {
    setBusy(true);
    const reply = await call('overview');
    setError(reply.ok ? null : reply.error);
    // A new object even after a failure, so the look for the database goes on.
    setOverview((old) => (reply.ok ? merged(old, reply.result) : old && { ...old }));
    setBusy(false);
  };
  useEffect(() => { refresh(); }, []);
  // While the database is being created, look again until it is there.
  useEffect(() => {
    if (!overview?.settingUp) return undefined;
    const timer = setTimeout(refresh, 15000);
    return () => clearTimeout(timer);
  }, [overview]);
  // With setup finished, a demo goes on from the Demo tab. Kept as a choice, so clearing the demo does not move the page away.
  useEffect(() => {
    if (overview?.ready && overview.demo.demoMode && !currentStep(overview.steps) && [null, 'Setup'].includes(tab)) setTab('Demo');
  }, [overview]);

  const run = async (name, payload) => {
    setBusy(true);
    setMessage(null);
    const reply = await call(name, payload);
    // Moving the clock changes nothing but the clock; every other action answers with the new overview.
    if (reply.ok && name === 'setClock') patch({ demo: { ...overview.demo, ...reply.result } });
    else if (reply.ok) patch(reply.result.overview);
    const said = name === 'setClock' || !reply.ok ? reply : { ok: true, result: reply.result.result };
    // For these the page itself shows what changed.
    if (!['chooseStep', 'turnOnProject', 'turnOffProject'].includes(name) || !reply.ok) setMessage({ name, ...describe(said) });
    setBusy(false);
    // A refused upload answers, with errors in it.
    return reply.ok && !reply.result.result?.errors?.length;
  };
  // Each message shows beside the buttons that caused it.
  const messageFor = (...names) => (names.includes(message?.name) ? <Message {...message} /> : null);

  if (!overview) return error ? <Stack space="space.100"><Message appearance="error" lines={[error]} /><Inline><Button isDisabled={busy} onClick={refresh}>Try again</Button></Inline></Stack> : <Spinner label="Loading" />;
  if (overview.settingUp) return <Message appearance="information" lines={['Getting ready. This takes a few minutes after installing, and the page moves on by itself.']} />;
  if (!overview.ready) {
    return (
      <Stack space="space.100">
        <Message appearance="error" lines={['The Catena database did not answer.']} />
        <Inline><Button isDisabled={busy} onClick={refresh}>Try again</Button></Inline>
      </Stack>
    );
  }

  const current = currentStep(overview.steps);
  const shared = { overview, call, run, busy, message: messageFor, refresh, patch, openTab };
  const tabs = [
    ...(current ? [['Setup', <Setup key="setup" current={current} {...shared} />]] : []),
    ['Drawings', <Drawings key="drawings" {...shared} />],
    ['Contractors', <Contractors key="contractors" {...shared} />],
    ['Spaces', <SpacesTab key="spaces" {...shared} />],
    ...(overview.demo.demoMode ? [['Demo', <DemoTools key="demo" {...shared} />]] : []),
  ];
  const names = tabs.map(([name]) => name);
  const shown = names.includes(tab) ? tab : names[0];
  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Status overview={overview} current={current} />
        <Inline space="space.100" alignBlock="center">
          <Button appearance="subtle" isDisabled={busy} onClick={refresh}>Check again</Button>
          <DemoBanner status={overview.demo} simulated={['the demo site data (drawings, assets, people)', 'the clock, when moved']} />
        </Inline>
      </Inline>
      {error ? <Message appearance="error" lines={[error]} /> : null}
      <Tabs id="catena-setup" selected={names.indexOf(shown)} onChange={(index) => openTab(names[index])}>
        <TabList>{names.map((name) => <Tab key={name}>{name}</Tab>)}</TabList>
        {tabs.map(([name, content]) => <TabPanel key={name}><Box xcss={panel}>{name === shown || seen.includes(name) ? content : <Text>Loading...</Text>}</Box></TabPanel>)}
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(<App />);
