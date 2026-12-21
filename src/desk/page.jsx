import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, Link, Lozenge, SectionMessage, Stack, Text, Textfield, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { Off } from '../pack/Off.jsx';
import { DemoBanner } from '../demo/Banner.jsx';
import { labelOf } from '../rules/label.js';
import { siteTimes } from '../rules/time.js';
import { listNote, lostNote, matching, unread, where } from './list.js';

const order = (key) => <Link href={`/browse/${key}`} openNewTab>{key}</Link>;

const ListHeading = ({ data, name, title, all, shown }) => {
  const note = listNote(data, name, all.length, shown.length);
  return (
    <Stack space="space.050">
      <Heading size="medium">{unread(data, name) ? title : `${title} (${shown.length})`}</Heading>
      {note ? <Text>{note}</Text> : null}
    </Stack>
  );
};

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
  if (data.off) return <Off data={data} />;
  const lost = lostNote(data.lost);
  const gaps = matching(data.gaps, filter);
  const inField = matching(data.inField, filter);
  const updates = matching(data.updates, filter);

  return (
    <Stack space="space.200">
      <DemoBanner />
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {data.cut.length ? (
        <SectionMessage appearance="warning"><Text>{`This register is incomplete: the list of ${data.cut.join(' and ')} was cut short.`}</Text></SectionMessage>
      ) : null}
      {lost ? <SectionMessage appearance="warning"><Text>{lost}</Text></SectionMessage> : null}
      {data.unplaced.length ? (
        <SectionMessage appearance="warning">
          <Text>{`No site details could be found for ${data.unplaced.join(', ')}, so a site, building or zone filter hides them.`}</Text>
        </SectionMessage>
      ) : null}
      <Label labelFor="filter">Filter by site, building, zone or asset</Label>
      <Textfield id="filter" onChange={(e) => setFilter(e.target.value)} />

      <ListHeading data={data} name="gaps" title="Open gaps" all={data.gaps} shown={gaps} />
      {gaps.map((g) => (
        <Stack key={g.id} space="space.050">
          <Inline space="space.100" alignBlock="center">
            {order(g.workOrderKey)}
            <Text>{`${where(g)}: ${labelOf(g.type)}, ${g.actual}`}</Text>
            <Lozenge appearance={g.state === 'reached' ? 'removed' : g.state === 'warning' ? 'moved' : 'default'}>{g.state}</Lozenge>
          </Inline>
          {g.why ? <Text>{siteTimes(g.why)}</Text> : null}
          {g.next ? <Text>{siteTimes(`Next limit: ${g.next.dueAt}`)}</Text> : null}
          {g.unsent ? <Text>{`${g.unsent} escalation(s) not yet sent to the work order.`}</Text> : null}
          {g.reconfirm.map((label) => <Text key={label}>{`Confirm at handover: ${label}`}</Text>)}
          {g.lastHandover ? (
            <Inline space="space.050">
              <Text>{siteTimes(`Acknowledged ${g.lastHandover.at} by`)}</Text>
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

      <ListHeading data={data} name="field records" title="Packs in the field" all={data.inField} shown={inField} />
      {inField.map((r) => (
        <Inline key={r.workOrderKey} space="space.100">
          {order(r.workOrderKey)}
          <Text>{`${where(r)}: ${labelOf(r.outcome)}, ${r.status}`}</Text>
        </Inline>
      ))}

      <ListHeading data={data} name="as-built updates" title="As-built updates owed" all={data.updates} shown={updates} />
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
