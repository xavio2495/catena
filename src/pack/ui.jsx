import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, CheckboxGroup, Heading, Inline, Label, Link, Lozenge, Stack, Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield, xcss,
} from '@forge/react';
import { invoke, rovo, view } from '@forge/bridge';
import { Off } from './Off.jsx';
import { EvidenceTab, GapsTab, useReview } from '../review/ui.jsx';
import { NotifyList } from '../desk/NotifyList.jsx';
import { DemoBanner } from '../demo/Banner.jsx';
import { DrawingLink } from '../demo/DrawingLink.jsx';
import { demoDetails } from '../demo/details.js';
import { labelOf } from '../rules/label.js';
import { STATE_LABEL } from '../rules/release.js';
import { siteTimes } from '../rules/time.js';
import { Person, Problem, Reveal, Row, Small, TabBody } from '../ui/parts.jsx';
import { Chain, Lines } from './Chain.jsx';
import { askPrompt, chainOf, closedOf, othersLine, sourceLine } from './chain.js';

const SOURCE = { none: 'default', stale: 'moved', incomplete: 'moved', 'not-connected': 'removed' };
const TABS = ['pack', 'evidence', 'gaps', 'details'];
const SIMULATED = ['the second person who approves', 'a second reviewer, when you review your own evidence'];

const verdict = (tone) => xcss({ backgroundColor: `color.background.${tone}`, borderRadius: 'radius.small', padding: 'space.150' });
const VERDICT = { success: verdict('success'), warning: verdict('warning'), danger: verdict('danger') };

const Field = ({ id, label, value, onChange, placeholder }) => (
  <Stack>
    <Label labelFor={id}>{label}</Label>
    <Textfield id={id} defaultValue={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  </Stack>
);

const Details = ({ data, run, busy, problem, suggested }) => {
  const saved = data.details;
  const [form, setForm] = useState({
    assetKey: saved?.assetKey ?? '',
    start: saved?.local.start ?? '',
    end: saved?.local.end ?? '',
    timeZone: saved?.timeZone ?? '',
    people: saved?.people ?? [],
  });
  // What the form was filled in from. Saving is refused when someone else has saved since.
  const [opened, setOpened] = useState(saved?.updatedAt ?? null);
  const save = async () => {
    const reply = await run('saveDetails', { ...form, updatedAt: opened });
    if (reply) setOpened(reply.details.updatedAt);
  };
  // The text fields keep their own text, so filling them in means drawing them again.
  const [fills, setFills] = useState(0);
  const [fillError, setFillError] = useState(null);
  // Only into an empty field: it never replaces what someone typed or saved.
  useEffect(() => {
    if (!suggested || form.assetKey) return;
    setForm((f) => (f.assetKey ? f : { ...f, assetKey: suggested }));
    setFills((n) => n + 1);
  }, [suggested]);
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
    <Stack space="space.150">
      <Field key={`asset-${fills}`} id="asset" label="Asset" placeholder="CV-3" value={form.assetKey} onChange={set('assetKey')} />
      {suggested && !saved && form.assetKey === suggested ? <Small>From Jira Assets, through the Teamwork Graph</Small> : null}
      <Field key={`start-${fills}`} id="start" label="Start, site time" placeholder="YYYY-MM-DD HH:MM" value={form.start} onChange={set('start')} />
      <Field key={`end-${fills}`} id="end" label="End, site time" placeholder="YYYY-MM-DD HH:MM" value={form.end} onChange={set('end')} />
      <Field key={`zone-${fills}`} id="zone" label="Time zone" placeholder="Europe/London" value={form.timeZone} onChange={set('timeZone')} />
      <Stack>
        <Label labelFor="people">People</Label>
        {data.choices.length ? (
          <CheckboxGroup
            name="people"
            options={data.choices.map((p) => ({ value: p.id, label: `${p.name}, ${labelOf(p.role)}` }))}
            value={form.people}
            onChange={set('people')}
          />
        ) : <Text>No contractor records yet. A Jira administrator adds them on the Catena setup page.</Text>}
      </Stack>
      <Problem text={problem ?? fillError} />
      <Inline space="space.100" rowSpace="space.100" shouldWrap>
        <Button appearance="primary" isDisabled={busy} onClick={save}>Save and assemble</Button>
        {data.demoMode ? <Button appearance="subtle" isDisabled={busy} onClick={fill}>Fill in demo details</Button> : null}
      </Inline>
    </Stack>
  );
};

const Override = ({ result, run, busy, problem }) => {
  const [reason, setReason] = useState('');
  return (
    <Reveal label="Override...">
      {(close) => (
        <Stack space="space.100">
          <Label labelFor="reason">Reason, recorded with your name</Label>
          <TextArea id="reason" defaultValue={reason} onChange={(e) => setReason(e.target.value)} />
          <Problem text={problem} />
          <Inline>
            <Button
              appearance="warning"
              isDisabled={busy || !reason.trim()}
              onClick={async () => { if (await run('override', { reason, covers: result.blocks.map((b) => b.key) })) close(); }}
            >
              Override the problems listed above
            </Button>
          </Inline>
        </Stack>
      )}
    </Reveal>
  );
};

// Read after the pack is on screen and kept apart from it, so it never holds up the verdict or changes it.
const useGraph = (data) => {
  const [graph, setGraph] = useState(null);
  const [reads, setReads] = useState(0);
  // Only a change to the linked drawings can change what the graph shows.
  const linked = data?.details ? JSON.stringify([data.details.assetKey, data.drawings.map((d) => [d.number, d.revision])]) : null;
  useEffect(() => {
    if (!linked) return undefined;
    let current = true;
    setGraph(null);
    invoke('graph')
      .catch(() => {
        const failed = { state: 'not-connected', items: [], error: 'The graph could not be read.' };
        return { ...failed, shared: { state: 'not-connected', errors: ['They could not be read'] } };
      })
      .then((reply) => { if (current) setGraph(reply); });
    return () => { current = false; };
  }, [linked, reads]);
  return { graph, again: () => setReads((n) => n + 1) };
};

// What Jira Assets says about this work order. Read apart from the pack, like the graph.
const useAssets = (ready) => {
  const [assets, setAssets] = useState(null);
  const read = () => {
    setAssets(null);
    invoke('assets').then(setAssets, () => setAssets({ state: 'not-connected', items: [], orders: [], errors: ['Jira Assets could not be read'] }));
  };
  useEffect(() => { if (ready) read(); }, [ready]);
  return { assets, again: read };
};

// Opens the Catena agent in Rovo Chat. ask stays null, and the button away, until Rovo says it is on and the page names its work order.
const useAsk = () => {
  const [key, setKey] = useState(null);
  const [failed, setFailed] = useState(null);
  useEffect(() => {
    const check = async () => {
      if (await rovo.isEnabled() === true) setKey((await view.getContext())?.extension?.issue?.key);
    };
    check().catch(() => {});
  }, []);
  const ask = async (tone) => {
    setFailed(null);
    try {
      await rovo.open({ type: 'forge', agentName: 'Catena assistant', agentKey: 'catena-assistant', prompt: askPrompt(key, tone) });
    } catch {
      setFailed('Rovo Chat could not be opened.');
    }
  };
  return { ask: askPrompt(key) ? ask : null, failed };
};

// A list that was read shows where it came from. Any other state shows as a word beside the heading.
const Linked = ({ title, state, source, timeZone, note, children }) => {
  const from = state === 'not-connected' ? null : sourceLine(source, timeZone);
  return (
    <Stack space="space.075">
      <Row>
        <Heading as="h3" size="xsmall">{title}</Heading>
        {state === 'found' ? null : <Lozenge appearance={SOURCE[state] ?? 'default'}>{STATE_LABEL[state] ?? state}</Lozenge>}
      </Row>
      {children}
      {from ? <Small>{[from, note].filter(Boolean).join(', ')}</Small> : null}
    </Stack>
  );
};

const Graph = ({ graph, again, timeZone }) => (
  <Linked title="Teamwork Graph" state={graph?.state ?? 'reading'} source={graph ?? undefined} timeZone={timeZone} note="not part of the release check">
    {graph?.state === 'found' && graph.items.some((d) => d.inPack) ? <Text>{`Pack drawings found: ${graph.items.filter((d) => d.inPack).length}`}</Text> : null}
    {(graph?.items ?? []).filter((d) => !d.inPack).map((d) => <DrawingLink key={d.id} url={d.url} label={d.earlier ? `${d.displayName} (earlier revision)` : d.displayName} />)}
    {graph?.connected === false ? null : [graph?.writeError, graph?.error].filter(Boolean).map((e) => <Text key={e}>{e}</Text>)}
    {graph && graph.connected !== false && graph.state !== 'found' ? <Inline><Button spacing="compact" onClick={again}>Read again</Button></Inline> : null}
  </Linked>
);

// A link can outlast the pack it came from, so this says "linked to", never "uses".
const Shared = ({ graph, again, timeZone }) => {
  const shared = graph?.shared;
  const items = shared?.items ?? [];
  const errors = shared?.errors ?? [];
  const list = (drawings) => drawings.map((d) => `${d.number} Rev ${d.revision}${d.superseded ? ', superseded' : ''}`).join('; ');
  return (
    <Linked title="Also on these drawings" state={shared?.state ?? 'reading'} source={shared} timeZone={timeZone} note="work orders you can see">
      {items.map((order) => (
        <Stack key={order.key}>
          <Link href={`/browse/${order.key}`} openNewTab>{[order.key, order.summary].filter(Boolean).join(' ')}</Link>
          {order.drawings.length ? <Small>{`Linked to ${list(order.drawings)} (Teamwork Graph)`}</Small> : null}
          {order.stored.length ? <Small>{`Linked to ${list(order.stored)} (Catena's own links)`}</Small> : null}
          {order.drawings.length || order.stored.length ? null : <Small>Linked to a drawing in this pack (Catena's own links)</Small>}
        </Stack>
      ))}
      {shared?.maybeOld ? <Small>A link may be from before a change to that work order's pack.</Small> : null}
      {shared?.finished ? <Small>{`Finished work orders left out: ${shared.finished}`}</Small> : null}
      {shared?.partial ? <Text>There are too many links to look at all of them, so some work orders may be missing.</Text> : null}
      {errors.map((text) => <Text key={text}>{`Some work orders may be missing. ${text}.`}</Text>)}
      {errors.length && (graph.state === 'found' || graph.connected === false) ? <Inline><Button spacing="compact" onClick={again}>Read again</Button></Inline> : null}
    </Linked>
  );
};

const Assets = ({ assets, again, timeZone }) => {
  const items = assets?.items ?? [];
  const errors = assets?.errors ?? [];
  return (
    <Linked title="Jira Assets" state={assets?.state ?? 'reading'} source={assets ?? undefined} timeZone={timeZone} note="not part of the release check">
      {items.map((a) => <Text key={a.objectKey || a.label}>{[a.label, a.objectKey].filter(Boolean).join(', ')}</Text>)}
      {assets?.orders.length ? <Text weight="medium">Other open work on it</Text> : null}
      {(assets?.orders ?? []).map((o) => <Link key={o.key} href={`/browse/${o.key}`} openNewTab>{[o.key, o.summary].filter(Boolean).join(' ')}</Link>)}
      {assets?.finished ? <Small>{`Finished work orders left out: ${assets.finished}`}</Small> : null}
      {errors.map((text) => <Text key={text}>{`${text}.`}</Text>)}
      {errors.length ? <Inline><Button spacing="compact" onClick={again}>Read again</Button></Inline> : null}
    </Linked>
  );
};

const PackTab = ({ data, closed, graph, again, assets, run, busy, time, problem }) => {
  const timeZone = data.details.timeZone;
  const from = (link) => {
    const source = data.result.sources.find((s) => s.link === link);
    return { source, state: source?.state ?? 'not checked', timeZone };
  };
  return (
    <Stack space="space.250">
      <Linked title="Drawings" {...from('drawings')}>
        {data.drawings.map((d) => (
          <DrawingLink key={d.number} url={d.url} label={[`${d.number} Rev ${d.revision}`, d.title].filter(Boolean).join(', ')} issuedDate={d.issuedDate} />
        ))}
      </Linked>
      <Linked title="Procedure" {...from('procedure')}>
        {data.procedure.map((p) => (
          <Stack key={p.id}>
            {p.url ? <Link href={p.url} openNewTab>{p.name}</Link> : <Text>{p.name}</Text>}
            <Small>{`version ${p.linkedVersion ?? '?'}`}</Small>
          </Stack>
        ))}
      </Linked>
      <Linked title="People" {...from('people')}>
        {data.people.map((p) => <Text key={p.id}>{`${p.name}, ${labelOf(p.role)}`}</Text>)}
      </Linked>
      <Graph graph={graph} again={again} timeZone={timeZone} />
      <Shared graph={graph} again={again} timeZone={timeZone} />
      <Assets {...assets} timeZone={timeZone} />
      {!closed && data.isAdmin && data.result.blocks.length ? <Override result={data.result} run={run} busy={busy} problem={problem} /> : null}
      {data.override || data.dropped.length || data.assembledAt ? (
        <Reveal label="History" closeLabel="Hide history">
          <Stack space="space.100">
            {data.assembledAt ? <Stack><Text>{time(`Assembled ${data.assembledAt}`)}</Text><Person id={data.assembledBy} /></Stack> : null}
            {data.override ? <Stack><Text>{time(`Override ${data.override.at}: ${data.override.reason}`)}</Text><Person id={data.override.by} /></Stack> : null}
            {data.dropped.map((d) => (
              <Stack key={`${d.id}-${d.at}`}><Text>{time(`Link dropped ${d.at}: ${d.label}`)}</Text><Person id={d.by} /></Stack>
            ))}
          </Stack>
        </Reveal>
      ) : null}
    </Stack>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const [demo, setDemo] = useState(null);
  const [record, setRecord] = useState({ evidence: null });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(true);
  const [tab, setTab] = useState('pack');

  const run = async (name, payload = {}) => {
    setBusy(true);
    let done = null;
    try {
      const reply = await invoke(name, payload);
      setError(reply.error ? { name, text: reply.error } : null);
      // Before the pack itself, or the demo button would ask for its status again.
      if (reply.demo) setDemo(reply.demo);
      if (Object.hasOwn(reply, 'evidence')) setRecord({ evidence: reply.evidence, closedAt: reply.closedAt, owedUpdates: reply.owedUpdates });
      if (!reply.error) {
        setData(reply);
        done = reply;
      }
    } catch (e) {
      setError({ name, text: e.message || 'The pack could not be loaded. Reload the page.' });
    }
    setBusy(false);
    return done;
  };
  useEffect(() => { run('load'); }, []);
  const { graph, again } = useGraph(data);
  const assets = useAssets(Boolean(data && !data.off));
  const { ask, failed } = useAsk();
  const onReview = tab === 'evidence' || tab === 'gaps';
  // Closing work or moving a gap can change the verdict above the tabs.
  const review = useReview({ wanted: Boolean(data?.details) && onReview, version: data?.details?.updatedAt, onVerdict: () => run('load') });

  if (!data) return error ? <Problem text={error.text} /> : <Text>Assembling the pack...</Text>;
  if (data.off) return <Off data={data} run={run} busy={busy} error={error?.text} />;
  const time = (text) => siteTimes(text, data.details?.timeZone);
  const problem = (...names) => (error && names.includes(error.name) ? error.text : null);
  const badge = <DemoBanner status={demo} simulated={SIMULATED} timeZone={data.details?.timeZone} />;
  const form = <Details data={data} run={run} busy={busy} problem={problem('saveDetails')} suggested={assets.assets?.suggested} />;

  if (!data.details) {
    return (
      <Stack space="space.200">
        <Row><Heading as="h2" size="small">{data.canEdit ? 'Add the work details' : 'No work details yet'}</Heading>{badge}</Row>
        <Problem text={problem('load')} />
        {data.canEdit ? form : <Text>Someone who can edit this work order has to add them.</Text>}
      </Stack>
    );
  }

  const closed = record.evidence === 'accepted' ? closedOf({ ...record, openGaps: data.openGaps }, data.details.timeZone) : null;
  const chain = chainOf(data);
  const { general, rows } = chain;
  const { title, tone } = closed ?? chain;
  const waiting = review.data ? review.data.record?.status : record.evidence;
  const fix = (f) => (f.tab ? setTab(f.tab) : run(f.call, f.payload));
  const inAssets = assets.assets?.items ?? [];
  // An asset under a name no drawing uses may well be the same one, so only a known other asset counts.
  const otherAsset = inAssets.some((a) => a.key) && !inAssets.some((a) => a.key === data.details.assetKey);
  const others = closed ? null : othersLine(graph?.shared);
  // Reads everything on this page again. What is typed in the Details form stays.
  const checkAgain = () => {
    run('load');
    again();
    assets.again();
    if (review.data) review.run('reviewLoad');
  };
  const lines = { time, busy, fix, canEdit: data.canEdit };
  return (
    <Stack space="space.200">
      <Box xcss={VERDICT[tone]}>
        <Stack space="space.075">
          <Row>
            <Heading as="h2" size="small">{title}</Heading>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              {badge}
              {ask ? <Button appearance="subtle" spacing="compact" onClick={() => ask(tone)}>Ask Catena</Button> : null}
              <Button spacing="compact" isDisabled={busy} onClick={checkAgain}>Check again</Button>
            </Inline>
          </Row>
          {closed?.at ? <Text>{closed.at}</Text> : null}
          {(closed?.left ?? []).map((text) => <Inline key={text}><Lozenge appearance="moved">{text}</Lozenge></Inline>)}
        </Stack>
      </Box>
      <Problem text={problem('load')} />
      <Problem text={failed} />
      {!closed && general.length ? <Stack space="space.075"><Lines lines={general} {...lines} /></Stack> : null}
      {closed ? null : <Chain rows={rows} {...lines} />}
      {!closed && otherAsset ? (
        <Row>
          <Text weight="medium">{`Jira Assets shows ${inAssets.map((a) => a.label).join(', ')}`}</Text>
          <Lozenge appearance="moved">{`This pack is for ${data.details.assetKey}`}</Lozenge>
        </Row>
      ) : null}
      {others ? <Text weight="medium">{others}</Text> : null}
      <Problem text={problem('swapDrawing', 'relinkProcedure', 'dropLink')} />
      {data.canEdit && waiting === 'submitted' && tab !== 'evidence' ? (
        <Row><Text weight="medium">Evidence to review</Text><Button spacing="compact" onClick={() => setTab('evidence')}>Review</Button></Row>
      ) : null}
      {waiting === 'unknown' ? <Text>Could not check for new evidence. Open the Evidence tab.</Text> : null}
      <Tabs id="catena-pack" selected={TABS.indexOf(tab)} onChange={(i) => setTab(TABS[i])}>
        <TabList><Tab>Pack</Tab><Tab>Evidence</Tab><Tab>Gaps</Tab><Tab>Details</Tab></TabList>
        <TabPanel>
          <TabBody><PackTab data={data} closed={Boolean(closed)} graph={graph} again={again} assets={assets} run={run} busy={busy} time={time} problem={problem('override')} /></TabBody>
        </TabPanel>
        <TabPanel><TabBody><EvidenceTab review={review} time={time} /></TabBody></TabPanel>
        <TabPanel>
          <TabBody>
            <Stack space="space.300">
              <GapsTab review={review} drawings={data.drawings} time={time} />
              <NotifyList visible={tab === 'gaps'} timeZone={data.details.timeZone} />
            </Stack>
          </TabBody>
        </TabPanel>
        <TabPanel>
          <TabBody>
            {data.canEdit ? form : (
              <Stack space="space.050">
                <Text>{`Asset ${data.details.assetKey}`}</Text>
                <Text>{`${data.details.local.start} to ${data.details.local.end} (${data.details.timeZone})`}</Text>
              </Stack>
            )}
          </TabBody>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(<App />);
