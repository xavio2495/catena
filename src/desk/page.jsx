import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, Link, Lozenge, SectionMessage, Stack, Text, Textfield, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { DemoBanner } from '../demo/Banner.jsx';

const where = (r) => [r.assetKey, r.name, r.zone, r.building, r.site].filter(Boolean).join(', ');
const order = (key) => <Link href={`/browse/${key}`} openNewTab>{key}</Link>;

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(true);

  const run = async (name, payload = {}) => {
    setBusy(true);
    try {
      setData(await invoke(name, payload));
      setError(null);
    } catch (e) {
      setError(e.message || 'The register could not be loaded. Reload the page.');
    }
    setBusy(false);
  };
  useEffect(() => { run('deskLoad'); }, []);

  if (!data) return <Text>{error ?? 'Loading...'}</Text>;
  const wanted = filter.trim().toLowerCase();
  const match = (rows) => rows.filter((r) => where(r).toLowerCase().includes(wanted));
  const gaps = match(data.gaps);
  const inField = match(data.inField);
  const updates = match(data.updates);

  return (
    <Stack space="space.200">
      <DemoBanner />
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {data.cut.length ? (
        <SectionMessage appearance="warning"><Text>{`This register is incomplete: the list of ${data.cut.join(' and ')} was cut short.`}</Text></SectionMessage>
      ) : null}
      <Label labelFor="filter">Filter by site, building, zone or asset</Label>
      <Textfield id="filter" onChange={(e) => setFilter(e.target.value)} />

      <Heading size="medium">{`Open gaps (${gaps.length})`}</Heading>
      {gaps.length ? null : <Text>None found.</Text>}
      {gaps.map((g) => (
        <Stack key={g.id} space="space.050">
          <Inline space="space.100" alignBlock="center">
            {order(g.workOrderKey)}
            <Text>{`${where(g)}: ${g.type}, ${g.actual}`}</Text>
            <Lozenge appearance={g.state === 'reached' ? 'removed' : g.state === 'warning' ? 'moved' : 'default'}>{g.state}</Lozenge>
          </Inline>
          {g.why ? <Text>{g.why}</Text> : null}
          {g.next ? <Text>{`Next limit: ${g.next.dueAt}`}</Text> : null}
          {g.unsent ? <Text>{`${g.unsent} escalation(s) not yet sent to the work order.`}</Text> : null}
          {g.reconfirm.map((label) => <Text key={label}>{`Confirm at handover: ${label}`}</Text>)}
          {g.lastHandover ? (
            <Inline space="space.050">
              <Text>{`Acknowledged ${g.lastHandover.at} by`}</Text>
              <User accountId={g.lastHandover.by} />
            </Inline>
          ) : null}
        </Stack>
      ))}
      {data.failed ? <Text>{`${data.failed} could not be acknowledged. Check you may edit their work orders, then try again.`}</Text> : null}
      <Inline>
        <Button isDisabled={busy || !gaps.length} onClick={() => run('acknowledge', { gapIds: gaps.map((g) => g.id) })}>
          Shift handover: acknowledge the gaps listed
        </Button>
      </Inline>

      <Heading size="medium">Packs in the field</Heading>
      {inField.length ? null : <Text>None found.</Text>}
      {inField.map((r) => (
        <Inline key={r.workOrderKey} space="space.100">
          {order(r.workOrderKey)}
          <Text>{`${where(r)}: ${r.outcome}, ${r.status}`}</Text>
        </Inline>
      ))}

      <Heading size="medium">As-built updates owed</Heading>
      {updates.length ? null : <Text>None found.</Text>}
      {updates.map((u) => (
        <Inline key={`${u.workOrderKey}-${u.title}`} space="space.100">
          {order(u.workOrderKey)}
          <Text>{`${u.title}, due ${u.dueDate}`}</Text>
          {u.overdue ? <Lozenge appearance="removed">overdue</Lozenge> : null}
        </Inline>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
