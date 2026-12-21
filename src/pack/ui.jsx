import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, CheckboxGroup, Heading, Inline, Label, Link, Lozenge, SectionMessage, Stack, Text, TextArea, Textfield, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { Off } from './Off.jsx';
import { ReviewSection } from '../review/ui.jsx';
import { NotifyList } from '../desk/NotifyList.jsx';
import { DemoBanner } from '../demo/Banner.jsx';
import { DrawingLink } from '../demo/DrawingLink.jsx';
import { demoDetails } from '../demo/details.js';
import { labelOf } from '../rules/label.js';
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
  // The text fields keep their own text, so filling them in means drawing them again.
  const [fills, setFills] = useState(0);
  const [fillError, setFillError] = useState(null);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const fill = async () => {
    try {
      const { demoTime } = await invoke('demoStatus');
      setForm(demoDetails(data.choices, demoTime ? Date.parse(demoTime) : Date.now()));
      setFills((n) => n + 1);
      setFillError(null);
    } catch {
      setFillError('The app clock could not be read, so nothing was filled in. Try again.');
    }
  };
  return (
    <Stack space="space.100">
      <Heading size="small">Work order details</Heading>
      {data.demoMode ? (
        <Stack space="space.050">
          <Inline><Button isDisabled={busy} onClick={fill}>Fill in demo details</Button></Inline>
          <Text>{fillError ?? 'Demo: fills in asset CV-3, one technician, one fire watch and a 24 hour window from now. Nothing is saved until you press Save.'}</Text>
        </Stack>
      ) : null}
      <Field key={`asset-${fills}`} id="asset" label="Asset key" placeholder="CV-3" value={form.assetKey} onChange={set('assetKey')} />
      <Field key={`start-${fills}`} id="start" label="Start (site time)" placeholder="YYYY-MM-DD HH:MM" value={form.start} onChange={set('start')} />
      <Field key={`end-${fills}`} id="end" label="End (site time)" placeholder="YYYY-MM-DD HH:MM" value={form.end} onChange={set('end')} />
      <Field key={`zone-${fills}`} id="zone" label="Site time zone" placeholder="Europe/London" value={form.timeZone} onChange={set('timeZone')} />
      <Label labelFor="people">People</Label>
      {data.choices.length ? (
        <CheckboxGroup
          name="people"
          options={data.choices.map((p) => ({ value: p.id, label: `${p.name} (${labelOf(p.role)})` }))}
          value={form.people}
          onChange={set('people')}
        />
      ) : <Text>There are no contractor records yet. A Jira administrator can add them on the Catena setup page.</Text>}
      <Inline>
        <Button isDisabled={busy} onClick={() => run('saveDetails', { ...form, updatedAt: saved?.updatedAt ?? null })}>Save and assemble</Button>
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
          onClick={() => run('override', { reason, covers: result.blocks.map((b) => b.key) })}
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
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Heading size="small">{title}</Heading>
        <Lozenge appearance={STATE[state[link]?.state]}>{STATE_LABEL[state[link]?.state] ?? 'not checked'}</Lozenge>
      </Inline>
      {state[link]?.source ? <Text>{time(`Source: ${state[link].source}${state[link].at ? `, ${state[link].at}` : ''}`)}</Text> : null}
    </Stack>
  );
  // Offered only when the source was read in full; the server checks again.
  const drop = (kind, id) => (data.canEdit && state[kind]?.state === 'found' ? (
    <Stack space="space.050">
      <Text>{kind === 'procedure' ? 'This page was not found. It may have been renamed or deleted.' : 'No revision of this drawing is issued now.'}</Text>
      <Inline><Button isDisabled={busy} onClick={() => run('dropLink', { kind, id })}>Drop this link</Button></Inline>
    </Stack>
  ) : null);
  return (
    <Stack space="space.100">
      {head('drawings', 'Drawings')}
      {data.drawings.map((d) => (
        <DrawingLink key={d.number} url={d.url} label={[`${d.number} Rev ${d.revision}`, d.title].filter(Boolean).join(', ')} issuedDate={d.issuedDate}>
          {data.canEdit && d.currentRevision && d.currentRevision !== d.revision ? (
            <Button isDisabled={busy} onClick={() => run('swapDrawing', { number: d.number })}>{`Swap to Rev ${d.currentRevision}`}</Button>
          ) : d.currentRevision ? null : drop('drawings', d.number.toUpperCase())}
        </DrawingLink>
      ))}
      {head('procedure', 'Procedure')}
      {data.procedure.map((p) => (
        <Stack key={p.id} space="space.050">
          {p.url ? <Link href={p.url} openNewTab>{p.name}</Link> : <Text>{p.name}</Text>}
          <Text>{`linked version ${p.linkedVersion ?? '?'}`}</Text>
          {data.canEdit && p.currentVersion && p.currentVersion !== p.linkedVersion ? (
            <Inline><Button isDisabled={busy} onClick={() => run('relinkProcedure', { id: p.id })}>{`Link version ${p.currentVersion}`}</Button></Inline>
          ) : null}
          {p.currentVersion ? null : drop('procedure', p.id)}
        </Stack>
      ))}
      {data.dropped.map((d) => (
        <Stack key={`${d.id}-${d.at}`}>
          <Text>{time(`Link dropped on ${d.at}: ${d.label}`)}</Text>
          <User accountId={d.by} />
        </Stack>
      ))}
      {head('people', 'People')}
      {data.people.map((p) => <Text key={p.id}>{`${p.name}, ${labelOf(p.role)}`}</Text>)}
      {head('gaps', 'Open gaps on the asset')}
    </Stack>
  );
};

// Shown beside the pack, never part of the verdict.
const GraphReadBack = ({ pack, time }) => {
  const [graph, setGraph] = useState(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let current = true;
    setGraph(null);
    invoke('graph')
      .catch(() => ({ state: 'not-connected', items: [], error: 'The graph could not be read.' }))
      .then((reply) => { if (current) setGraph(reply); });
    return () => { current = false; };
  }, [pack, reads]);

  if (!graph) return <Text>Reading the drawing links from the Teamwork Graph...</Text>;
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Heading size="small">Teamwork Graph links</Heading>
        <Lozenge appearance={STATE[graph.state]}>{STATE_LABEL[graph.state] ?? graph.state}</Lozenge>
      </Inline>
      <Text>{time(`Source: ${graph.source ?? 'Catena register'}${graph.at ? `, ${graph.at}` : ''}. This does not change the release result.`)}</Text>
      {[graph.writeError, graph.error].filter(Boolean).map((e) => <Text key={e}>{e}</Text>)}
      {graph.items.map((d) => <DrawingLink key={d.id} url={d.url} label={d.displayName} />)}
      {graph.state === 'found' || !pack.details ? null : (
        <Stack space="space.050">
          <Text>New links can take a moment to appear in the graph.</Text>
          <Inline><Button onClick={() => setReads((n) => n + 1)}>Read again</Button></Inline>
        </Stack>
      )}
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
  if (data.off) return <Off data={data} run={run} busy={busy} error={error} />;
  const [appearance, title] = VERDICT[data.result.verdict];
  const time = (text) => siteTimes(text, data.details?.timeZone);
  const details = data.canEdit ? <Details data={data} run={run} busy={busy} /> : null;
  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <DemoBanner simulated={['the second person who approves', 'a second reviewer, when you review your own evidence']} timeZone={data.details?.timeZone} />
      <SectionMessage appearance={appearance} title={title}>
        {data.result.blocks.map((b) => <Text key={b.id}>{time(b.text)}</Text>)}
        {data.result.warnings.map((w) => <Text key={w.id}>{time(`Check: ${w.text}`)}</Text>)}
      </SectionMessage>
      {data.approvalUnread ? <Text>The approval could not be read just now, so the last reading is shown. Open the pack again in a minute.</Text> : null}
      {data.details ? null : details}
      {data.override ? (
        <Stack>
          <Text>{`Last override, ${time(data.override.at)}: ${data.override.reason}`}</Text>
          <User accountId={data.override.by} />
        </Stack>
      ) : null}
      {data.assembledAt ? (
        <Stack>
          <Text>{time(`Assembled ${data.assembledAt} by`)}</Text>
          <User accountId={data.assembledBy} />
        </Stack>
      ) : null}
      <Sources data={data} run={run} busy={busy} time={time} />
      <GraphReadBack pack={data} time={time} />
      {data.isAdmin && data.result.blocks.length ? <Override result={data.result} run={run} busy={busy} /> : null}
      {/* Loaded again when the details change: its gaps and people depend on them. */}
      <ReviewSection key={data.details?.updatedAt} drawings={data.drawings} timeZone={data.details?.timeZone} />
      <NotifyList timeZone={data.details?.timeZone} />
      {data.details ? details : null}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
