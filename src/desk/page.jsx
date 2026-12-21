import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Label, Link, Lozenge, SectionMessage, Stack, Tab, TabList, TabPanel, Tabs, Text, Textfield, User, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { Off } from '../pack/Off.jsx';
import { DemoBanner } from '../demo/Banner.jsx';
import { labelOf } from '../rules/label.js';
import { siteTimes } from '../rules/time.js';
import { Card, Problem, Reveal, Row, Small, TabBody } from '../ui/parts.jsx';
import { byUrgency, headline, limitAt, listNote, lostNote, matching, timeLeft, unread } from './list.js';

const GAP_STATE = { reached: 'removed', warning: 'moved', met: 'success' };
const RECORD_STATE = { submitted: 'inprogress', checking: 'inprogress', rejected: 'removed', returned: 'moved' };
const verdict = (tone) => xcss({ backgroundColor: `color.background.${tone}`, borderRadius: 'radius.small', padding: 'space.150' });
const TONE = { success: verdict('success'), warning: verdict('warning'), danger: verdict('danger') };
const narrow = xcss({ maxWidth: '360px' });

const order = (key) => <Link href={`/browse/${key}`} openNewTab>{key}</Link>;
const place = (r) => [r.zone, r.building, r.site].filter(Boolean).join(', ');

const Asset = (r, detail) => (
  <Stack space="space.025">
    <Text weight="medium">{[r.assetKey, r.name].filter(Boolean).join(' ')}</Text>
    {detail ? <Text>{detail}</Text> : null}
    {place(r) ? <Small>{place(r)}</Small> : null}
  </Stack>
);

// columns: [key, heading, what the cell shows for a row]
const Table = ({ label, columns, rows, rowKey }) => (
  <DynamicTable
    label={label}
    head={{ cells: columns.map(([key, content]) => ({ key, content })) }}
    rows={rows.map((r) => ({ key: rowKey(r), cells: columns.map(([key, , cell]) => ({ key, content: cell(r) })) }))}
    rowsPerPage={20}
  />
);

const Limit = (g, now) => {
  const at = limitAt(g);
  return (
    <Stack space="space.025">
      <Text>{timeLeft(at, now) ?? 'No date'}</Text>
      {at ? <Small>{siteTimes(at, g.timeZone)}</Small> : null}
      {g.why ? <Small>{siteTimes(g.why, g.timeZone)}</Small> : null}
      {g.unsent ? <Small>{`${g.unsent} escalation(s) not yet sent to the work order`}</Small> : null}
    </Stack>
  );
};

const Handover = ({ gaps, busy, failed, acknowledge }) => (
  <Reveal label="Shift handover">
    {(close) => (
      <Card>
        <Heading as="h3" size="xsmall">Shift handover</Heading>
        <Table
          label="Gaps to hand over"
          rows={gaps}
          rowKey={(g) => g.id}
          columns={[
            ['asset', 'Asset', (g) => Asset(g, g.actual)],
            ['confirm', 'Confirm now', (g) => (g.reconfirm.length ? <Stack>{g.reconfirm.map((label) => <Text key={label}>{label}</Text>)}</Stack> : <Text>Nothing</Text>)],
            ['last', 'Last handover', (g) => (g.lastHandover
              ? <Stack space="space.025"><Small>{siteTimes(g.lastHandover.at, g.timeZone)}</Small><User accountId={g.lastHandover.by} /></Stack> : <Text>None</Text>)],
          ]}
        />
        {failed ? <Problem text={`${failed} could not be acknowledged. Check you may edit their work orders, then try again.`} /> : null}
        <Inline>
          <Button appearance="primary" isDisabled={busy || !gaps.length} onClick={async () => { if (await acknowledge()) close(); }}>
            {`Acknowledge ${gaps.length} ${gaps.length === 1 ? 'gap' : 'gaps'}`}
          </Button>
        </Inline>
      </Card>
    )}
  </Reveal>
);

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(true);

  const run = async (name, payload = {}) => {
    setBusy(true);
    let reply = null;
    try {
      reply = await invoke(name, payload);
      setData(reply);
      setError(null);
    } catch (e) {
      setError(e.message || 'The register could not be loaded. Reload the page.');
    }
    setBusy(false);
    return reply;
  };
  useEffect(() => { run('deskLoad'); }, []);

  if (!data) return error ? <Problem text={error} /> : <Text>Loading...</Text>;
  if (data.off) return <Off data={data} />;
  const { text, tone } = headline(data);
  const gaps = byUrgency(matching(data.gaps, filter));
  // Evidence waiting for a reviewer, and updates past their date, come first.
  const inField = matching(data.inField, filter).sort((a, b) => (b.status === 'submitted') - (a.status === 'submitted'));
  const updates = matching(data.updates, filter).sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  const warnings = [
    data.cut.length ? `This register is incomplete: the list of ${data.cut.join(' and ')} was cut short.` : null,
    lostNote(data.lost),
    data.unplaced.length ? `No site details could be found for ${data.unplaced.join(', ')}, so a site, building or zone filter hides them.` : null,
  ].filter(Boolean);
  const tab = (title, name, rows) => `${title} ${unread(data, name) ? '(not read)' : rows.length}`;
  const panel = (name, all, rows, table) => {
    const note = listNote(data, name, all.length, rows.length);
    return <Stack space="space.100">{note ? <Text>{note}</Text> : null}{rows.length ? table : null}</Stack>;
  };

  return (
    <Stack space="space.200">
      <Box xcss={TONE[tone]}>
        <Row><Heading as="h2" size="medium">{text}</Heading><DemoBanner status={data.demo} /></Row>
      </Box>
      <Problem text={error} />
      {warnings.length ? <SectionMessage appearance="warning">{warnings.map((w) => <Text key={w}>{w}</Text>)}</SectionMessage> : null}
      <Box xcss={narrow}>
        <Label labelFor="filter">Filter by site, building, zone or asset</Label>
        <Textfield id="filter" onChange={(e) => setFilter(e.target.value)} />
      </Box>
      <Tabs id="catena-desk">
        <TabList>
          <Tab>{tab('Open gaps', 'gaps', gaps)}</Tab>
          <Tab>{tab('In the field', 'field records', inField)}</Tab>
          <Tab>{tab('As-built owed', 'as-built updates', updates)}</Tab>
        </TabList>
        <TabPanel><TabBody>
          <Stack space="space.200">
            {panel('gaps', data.gaps, gaps, (
              <Table
                label="Open gaps"
                rows={gaps}
                rowKey={(g) => g.id}
                columns={[
                  ['asset', 'Asset', (g) => Asset(g, `${labelOf(g.type)}: ${g.actual}`)],
                  ['state', 'State', (g) => <Lozenge appearance={GAP_STATE[g.state] ?? 'default'}>{g.state}</Lozenge>],
                  ['limit', 'Limit', (g) => Limit(g, data.at)],
                  ['order', 'Work order', (g) => order(g.workOrderKey)],
                ]}
              />
            ))}
            {gaps.length ? (
              <Handover
                gaps={gaps}
                busy={busy}
                failed={data.failed}
                acknowledge={async () => { const reply = await run('acknowledge', { gapIds: gaps.map((g) => g.id) }); return reply && !reply.failed; }}
              />
            ) : null}
          </Stack>
        </TabBody></TabPanel>
        <TabPanel><TabBody>
          {panel('field records', data.inField, inField, (
            <Table
              label="Packs in the field"
              rows={inField}
              rowKey={(r) => r.workOrderKey}
              columns={[
                ['asset', 'Asset', (r) => Asset(r)],
                ['state', 'Evidence', (r) => <Lozenge appearance={RECORD_STATE[r.status] ?? 'default'}>{r.status}</Lozenge>],
                ['outcome', 'Outcome', (r) => <Text>{labelOf(r.outcome)}</Text>],
                ['order', 'Work order', (r) => order(r.workOrderKey)],
              ]}
            />
          ))}
        </TabBody></TabPanel>
        <TabPanel><TabBody>
          {panel('as-built updates', data.updates, updates, (
            <Table
              label="As-built updates owed"
              rows={updates}
              rowKey={(u) => `${u.workOrderKey}-${u.title}`}
              columns={[
                ['title', 'Update', (u) => Asset(u, u.title)],
                ['state', 'State', (u) => <Lozenge appearance={u.overdue ? 'removed' : 'default'}>{u.overdue ? 'overdue' : 'owed'}</Lozenge>],
                ['due', 'Due', (u) => <Text>{u.dueDate}</Text>],
                ['order', 'Work order', (u) => order(u.workOrderKey)],
              ]}
            />
          ))}
        </TabBody></TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(<App />);
