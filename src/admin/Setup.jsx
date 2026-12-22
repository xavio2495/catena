import React, { useState } from 'react';
import { Box, Button, ButtonGroup, Heading, Inline, LinkButton, Lozenge, Stack, Text, xcss } from '@forge/react';
import { Person } from '../ui/parts.jsx';
import { siteTimes } from '../rules/time.js';
import { AddDrawings } from './AddDrawings.jsx';
import { Message } from './message.jsx';
import { Spaces } from './Spaces.jsx';
import { STEPS } from './steps.js';

const page = xcss({ maxWidth: '720px' });
const row = xcss({ paddingBlock: 'space.100', paddingInline: 'space.200' });
const card = xcss({
  padding: 'space.200', borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.large',
});

const MARK = {
  done: ['success', 'Done'], marked: ['success', 'Marked done'], skipped: ['default', 'Skipped'], now: ['inprogress', 'Now'], todo: ['default', 'To do'],
};

const External = ({ href, primary, children }) => (
  <LinkButton href={href} target="_blank" appearance={primary ? 'primary' : 'default'}>{children}</LinkButton>
);

const Drawings = ({ overview, call, run, busy, message }) => {
  const [own, setOwn] = useState(!overview.demo.demoMode);
  return (
    <Stack space="space.150">
      {own ? <AddDrawings call={call} run={run} busy={busy} /> : <Text>Start with a small example site, or with your own drawing register.</Text>}
      {overview.demo.demoMode ? (
        <Inline space="space.100">
          {own ? null : <Button appearance="primary" isDisabled={busy} onClick={() => run('loadDemo')}>Load demo site</Button>}
          <Button appearance="subtle" onClick={() => setOwn(!own)}>{own ? 'Use the demo site instead' : 'Use my own drawings'}</Button>
        </Inline>
      ) : null}
      {message('loadDemo', 'upload')}
    </Stack>
  );
};

const Graph = ({ overview, run, busy, message }) => {
  const { graph, steps } = overview;
  if (graph) {
    return (
      <Stack space="space.150">
        <Text>{siteTimes(`Connected on ${graph.connectedAt}. ${graph.count} drawing(s) in the graph.`)}</Text>
        {graph.error ? <Message appearance="error" lines={[`The last write failed: ${graph.error}.`]} /> : null}
        {graph.error ? null : <Text>After an app update, write the drawings again so Rovo finds them by everything Catena now sends.</Text>}
        <Inline><Button appearance={graph.error ? 'primary' : 'default'} isDisabled={busy} onClick={() => run('publish')}>Write to graph</Button></Inline>
        {message('publish')}
      </Stack>
    );
  }
  return (
    <Stack space="space.150">
      <Text>Open Catena in the list, then Connections, then Connect.</Text>
      <Inline space="space.100">
        <External href={overview.connectUrl} primary>Open Atlassian Administration</External>
        {steps.graph === 'skipped' ? null : (
          <Button appearance="subtle" isDisabled={busy} onClick={() => run('chooseStep', { step: 'graph', done: true })}>Skip for now</Button>
        )}
      </Inline>
      <Text>Without it, Rovo cannot find your drawings.</Text>
      {message('chooseStep')}
    </Stack>
  );
};

const Procedure = ({ overview }) => {
  const { state, reason, name } = overview.procedure;
  if (state === 'found') return <Text>{`Found: ${name}.`}</Text>;
  if (state === 'stale') return <Message appearance="warning" lines={['The space has more than 1,000 pages, so Catena could not check them all. Give the procedures a space of their own with the key CATENA.']} />;
  return (
    <Stack space="space.150">
      <Text>Confluence needs a space with the key CATENA and a published page with "impairment" in its title.</Text>
      {reason ? <Message appearance="warning" lines={[reason]} /> : null}
      <Inline><External href="/wiki" primary>Open Confluence</External></Inline>
    </Stack>
  );
};

const Rule = ({ overview, run, busy, message }) => {
  const { ruleRanAt, ruleMarked } = overview;
  const mark = (done) => run('chooseStep', { step: 'rule', done });
  return (
    <Stack space="space.150">
      {ruleRanAt ? <Text>{siteTimes(`Seen working on ${ruleRanAt}.`)}</Text> : null}
      {!ruleRanAt && ruleMarked ? (
        <Inline space="space.050" alignBlock="center" shouldWrap>
          <Text>Marked done by</Text><Person id={ruleMarked.by} /><Text>{siteTimes(`on ${ruleMarked.at}. Not seen working yet.`)}</Text>
        </Inline>
      ) : null}
      <Text>Choose the status that means work may start, for example In progress. Add "Catena: release to field" to every transition into it, and leave "Customers can make this transition" off.</Text>
      <Inline space="space.100">
        <External href="/secure/admin/workflows/ListWorkflows.jspa" primary={!ruleRanAt && !ruleMarked}>Open workflows</External>
        {ruleRanAt ? null : (
          <Button appearance="subtle" isDisabled={busy} onClick={() => mark(!ruleMarked)}>{ruleMarked ? 'Not done after all' : 'Mark as done'}</Button>
        )}
      </Inline>
      {message('chooseStep')}
    </Stack>
  );
};

const Order = (props) => {
  const { overview, openTab } = props;
  const [first] = overview.projects;
  if (!first) {
    return (
      <Stack space="space.150">
        <Text>Choose the service project that holds your work orders.</Text>
        <Spaces {...props} />
      </Stack>
    );
  }
  return (
    <Stack space="space.150">
      <Text>{`Open a work order in ${first.name}, choose "Catena work pack" and enter ${overview.demo.demoMode ? 'asset CV-3' : 'its asset'}.`}</Text>
      <Inline space="space.100">
        <External href={`/browse/${first.key}`} primary>{`Open ${first.key}`}</External>
        {overview.people ? null : <Button appearance="subtle" onClick={() => openTab('Contractors')}>Add a contractor first</Button>}
      </Inline>
    </Stack>
  );
};

const BODY = { drawings: Drawings, graph: Graph, procedure: Procedure, rule: Rule, order: Order };

// One step is open at a time: the first that is not finished, unless the administrator opened another.
export const Setup = ({ overview, current, ...rest }) => {
  const [opened, setOpened] = useState(null);
  // Finishing a step moves on by itself.
  const shown = opened && opened.at === current ? opened.id : current;
  return (
    <Box xcss={page}>
      <Stack space="space.100">
        {STEPS.map(({ id, title }, i) => {
          const isOpen = id === shown;
          const state = id === current ? 'now' : overview.steps[id];
          const [appearance, word] = MARK[state];
          const Body = BODY[id];
          return (
            <Box key={id} xcss={isOpen ? card : row}>
              <Stack space="space.150">
                <Inline spread="space-between" alignBlock="center">
                  <Inline space="space.150" alignBlock="center">
                    <Heading as="h3" size="small">{`${i + 1}. ${title}`}</Heading>
                    <Lozenge appearance={appearance}>{word}</Lozenge>
                  </Inline>
                  {id === current && isOpen ? null : (
                    // A button takes no accessible name of its own here, so the group around it names the step.
                    <ButtonGroup label={`Step ${i + 1}, ${title}`}>
                      <Button appearance="subtle" onClick={() => setOpened({ id: isOpen ? current : id, at: current })}>{isOpen ? 'Hide' : 'Show'}</Button>
                    </ButtonGroup>
                  )}
                </Inline>
                {isOpen ? <Body overview={overview} {...rest} /> : null}
              </Stack>
            </Box>
          );
        })}
      </Stack>
    </Box>
  );
};
