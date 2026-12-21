import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, CheckboxGroup, Heading, Inline, Label, Link, Lozenge, SectionMessage, Stack, Text, TextArea, Textfield, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { ReviewSection } from '../review/ui.jsx';
import { NotifyList } from '../desk/NotifyList.jsx';
import { DemoBanner } from '../demo/Banner.jsx';
import { DrawingLink } from '../demo/DrawingLink.jsx';
import { STATE_LABEL } from '../rules/release.js';
import { siteTimes } from '../rules/time.js';

const STATE = { found: 'success', none: 'default', stale: 'moved', 'not-connected': 'removed' };
const VERDICT = {
  pass: ['success', 'Ready to release'],
  overridden: ['warning', 'Released by override'],
  blocked: ['error', 'Release is blocked'],
};

const Field = ({ id, label, value, onChange, placeholder }) => (
  <Stack>
    <Label labelFor={id}>{label}</Label>
    <Textfield id={id} defaultValue={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  </Stack>
);

const Details = ({ data, run, busy }) => {
  const saved = data.details;
  const [form, setForm] = useState({
    assetKey: saved?.assetKey ?? '',
    start: saved?.local.start ?? '',
    end: saved?.local.end ?? '',
    timeZone: saved?.timeZone ?? '',
    people: saved?.people ?? [],
  });
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  return (
    <Stack space="space.100">
      <Heading size="small">Work order details</Heading>
      <Field id="asset" label="Asset key" placeholder="CV-3" value={form.assetKey} onChange={set('assetKey')} />
      <Field id="start" label="Start (site time)" placeholder="YYYY-MM-DD HH:MM" value={form.start} onChange={set('start')} />
      <Field id="end" label="End (site time)" placeholder="YYYY-MM-DD HH:MM" value={form.end} onChange={set('end')} />
      <Field id="zone" label="Site time zone" placeholder="Europe/London" value={form.timeZone} onChange={set('timeZone')} />
      <Label labelFor="people">People</Label>
      {data.choices.length ? (
        <CheckboxGroup
          name="people"
          options={data.choices.map((p) => ({ value: p.id, label: `${p.name} (${p.role})` }))}
          value={form.people}
          onChange={set('people')}
        />
      ) : <Text>There are no contractor records yet. A Jira administrator can load the demo ones on the Catena setup page.</Text>}
      <Inline>
        <Button isDisabled={busy} onClick={() => run('saveDetails', form)}>Save and assemble</Button>
      </Inline>
    </Stack>
  );
};

const Override = ({ result, run, busy }) => {
  const [reason, setReason] = useState('');
  return (
    <Stack space="space.100">
      <Label labelFor="reason">Override reason (admin, recorded with your name)</Label>
      <TextArea id="reason" defaultValue={reason} onChange={(e) => setReason(e.target.value)} />
      <Inline>
        <Button
          appearance="warning"
          isDisabled={busy || !reason.trim()}
          onClick={() => run('override', { reason, covers: result.blocks.map((b) => b.id) })}
        >
          Override the problems listed above
        </Button>
      </Inline>
    </Stack>
  );
};

const Sources = ({ data, run, busy, time }) => {
  const state = Object.fromEntries(data.result.sources.map((s) => [s.link, s]));
  const head = (link, title) => (
    <Stack>
      <Inline space="space.100" alignBlock="center">
        <Heading size="small">{title}</Heading>
        <Lozenge appearance={STATE[state[link]?.state]}>{STATE_LABEL[state[link]?.state] ?? 'not checked'}</Lozenge>
      </Inline>
      {state[link]?.source ? <Text>{time(`Source: ${state[link].source}${state[link].at ? `, ${state[link].at}` : ''}`)}</Text> : null}
    </Stack>
  );
  return (
    <Stack space="space.100">
      {head('drawings', 'Drawings')}
      {data.drawings.map((d) => (
        <Inline key={d.number} space="space.100" alignBlock="center">
          <DrawingLink url={d.url} label={`${d.number} Rev ${d.revision}`} issuedDate={d.issuedDate} />
          <Text>{d.title ?? ''}</Text>
          {data.canEdit && d.currentRevision && d.currentRevision !== d.revision ? (
            <Button isDisabled={busy} onClick={() => run('swapDrawing', { number: d.number })}>{`Swap to Rev ${d.currentRevision}`}</Button>
          ) : null}
        </Inline>
      ))}
      {head('procedure', 'Procedure')}
      {data.procedure.map((p) => (
        <Inline key={p.id} space="space.100" alignBlock="center">
          {p.url ? <Link href={p.url} openNewTab>{p.name}</Link> : <Text>{p.name}</Text>}
          <Text>{`linked version ${p.linkedVersion ?? '?'}`}</Text>
          {data.canEdit && p.currentVersion && p.currentVersion !== p.linkedVersion ? (
            <Button isDisabled={busy} onClick={() => run('relinkProcedure', { id: p.id })}>{`Link version ${p.currentVersion}`}</Button>
          ) : null}
        </Inline>
      ))}
      {head('people', 'People')}
      {data.people.map((p) => <Text key={p.id}>{`${p.name}, ${p.role}`}</Text>)}
      {head('gaps', 'Open gaps on the asset')}
    </Stack>
  );
};

// Shown beside the pack, never part of the verdict.
const GraphReadBack = ({ pack, time }) => {
  const [graph, setGraph] = useState(null);
  useEffect(() => {
    let current = true;
    setGraph(null);
    invoke('graph')
      .catch(() => ({ state: 'not-connected', items: [], error: 'The graph could not be read.' }))
      .then((reply) => { if (current) setGraph(reply); });
    return () => { current = false; };
  }, [pack]);

  if (!graph) return <Text>Reading the drawing links from the Teamwork Graph...</Text>;
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Heading size="small">Teamwork Graph links</Heading>
        <Lozenge appearance={STATE[graph.state]}>{STATE_LABEL[graph.state] ?? graph.state}</Lozenge>
      </Inline>
      <Text>{time(`Source: ${graph.source ?? 'Catena register'}${graph.at ? `, ${graph.at}` : ''}. This does not change the release result.`)}</Text>
      {[graph.writeError, graph.error].filter(Boolean).map((e) => <Text key={e}>{e}</Text>)}
      {graph.items.map((d) => <DrawingLink key={d.id} url={d.url} label={d.displayName} />)}
    </Stack>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(true);

  const run = async (name, payload = {}) => {
    setBusy(true);
    try {
      const reply = await invoke(name, payload);
      setError(reply.error ?? null);
      if (!reply.error) setData(reply);
    } catch (e) {
      setError(e.message || 'The pack could not be loaded. Reload the page.');
    }
    setBusy(false);
  };
  useEffect(() => { run('load'); }, []);

  if (!data) return <Text>{error ?? 'Assembling the pack...'}</Text>;
  const [appearance, title] = VERDICT[data.result.verdict];
  const time = (text) => siteTimes(text, data.details?.timeZone);
  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <DemoBanner simulated={['the second person who approves', 'a second reviewer, when you review your own evidence']} timeZone={data.details?.timeZone} />
      <SectionMessage appearance={appearance} title={title}>
        {data.result.blocks.map((b) => <Text key={b.id}>{time(b.text)}</Text>)}
        {data.result.warnings.map((w) => <Text key={w.id}>{time(`Check: ${w.text}`)}</Text>)}
      </SectionMessage>
      {data.override ? (
        <Inline space="space.100">
          <Text>Last override:</Text>
          <User accountId={data.override.by} />
          <Text>{`${time(data.override.at)}: ${data.override.reason}`}</Text>
        </Inline>
      ) : null}
      {data.assembledAt ? (
        <Inline space="space.100">
          <Text>{time(`Assembled ${data.assembledAt} by`)}</Text>
          <User accountId={data.assembledBy} />
        </Inline>
      ) : null}
      <Sources data={data} run={run} busy={busy} time={time} />
      <GraphReadBack pack={data} time={time} />
      {data.isAdmin && data.result.blocks.length ? <Override result={data.result} run={run} busy={busy} /> : null}
      <ReviewSection drawings={data.drawings} timeZone={data.details?.timeZone} />
      <NotifyList timeZone={data.details?.timeZone} />
      {data.canEdit ? <Details data={data} run={run} busy={busy} /> : null}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
