// The Evidence and Gaps tabs of the work order panel. They share one read, made when either is first opened.
import React, { useEffect, useState } from 'react';
import {
  Button, ButtonGroup, CheckboxGroup, Heading, Inline, Label, Link, Lozenge, Select, Stack, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { REASONS, REASONS_FOR } from './review.js';
import { labelOf, words } from '../rules/label.js';
import { Accounts } from './Accounts.jsx';
import { Card, Person, Problem, Reveal, Row, Small } from '../ui/parts.jsx';

const options = (values, label = (v) => v) => values.map((v) => ({ label: label(v), value: v }));

const ITEM_STATE = { accepted: 'success', rejected: 'removed', submitted: 'inprogress' };
const GAP_STATE = { reached: 'removed', warning: 'moved' };
const RECORD_STATE = { accepted: 'success', submitted: 'inprogress', checking: 'inprogress', rejected: 'removed', returned: 'moved' };
const CHANGES_VERDICT = ['takeOver', 'close', 'openGap'];

export function useReview({ wanted, version, onVerdict }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // key says which of several equal buttons was pressed, so its message shows beside it.
  const run = async (name, payload = {}, key = name) => {
    setBusy(true);
    let done = false;
    try {
      const reply = await invoke(name, payload);
      done = !reply.error;
      setError(reply.error ? { key, text: reply.error } : null);
      // After a refusal the screen is read again, so it never shows something that has since changed.
      setData(reply.error ? await invoke('reviewLoad') : reply);
    } catch (e) {
      setError({ key, text: e.message || 'That did not work. Reload the page.' });
    }
    setBusy(false);
    // Also after a failure: the work can be closed even when closing one of its gaps then failed.
    // Closed work also names the as-built updates it owes, and one can still be recorded then.
    if (CHANGES_VERDICT.includes(name) || (name === 'fieldChange' && data?.record?.status === 'accepted')) onVerdict();
    return done;
  };
  // Read again when the work order details change: its gaps and people depend on them.
  const [read, setRead] = useState(null);
  useEffect(() => {
    if (!wanted || read === version) return;
    setRead(version);
    run('reviewLoad');
  }, [wanted, version]);

  const problem = (...keys) => <Problem text={error && keys.includes(error.key) ? error.text : null} />;
  return { data, busy, run, problem, failed: Boolean(error) };
}

const Waiting = ({ review }) => (review.busy || !review.failed ? <Text>Loading...</Text> : (
  <Stack space="space.100">
    {review.problem('reviewLoad')}
    <Inline><Button onClick={() => review.run('reviewLoad')}>Try again</Button></Inline>
  </Stack>
));

const Item = ({ item, record, canReview, review, time }) => {
  const { run, busy, problem } = review;
  const [reason, setReason] = useState(null);
  const s = item.submitted;
  const decided = item.decision;
  const state = decided ? `${decided.decision}ed` : s ? 'submitted' : item.required ? 'required' : 'optional';
  const key = `decide-${item.id}`;
  const decide = (decision) => run('decide', { itemId: item.id, decision, reason: reason?.value, version: record.version }, key);
  return (
    <Card>
      <Row>
        <Text weight="medium">{item.label}</Text>
        <Lozenge appearance={ITEM_STATE[state] ?? 'default'}>{state}</Lozenge>
      </Row>
      {s?.value != null ? <Text>{`${s.value} ${s.unit} (allowed ${item.range})`}</Text> : null}
      {s?.text ? <Text>{s.text}</Text> : null}
      {s?.certificate ? <Text>{s.certificate.number ? `${s.certificate.number}, ${s.certificate.issuer}, expires ${s.certificate.expires}` : 'Certificate erased: the account was closed'}</Text> : null}
      {item.url ? <Link href={item.url} openNewTab>View file</Link> : null}
      {item.checks.map((c, i) => <Text key={i}>{time(`${c.level === 'reject' ? 'Rejected' : 'Flagged'}: ${c.text}`)}</Text>)}
      {decided?.simulated ? <Small>Demo: own evidence</Small> : null}
      {canReview && s && decided?.decision !== 'accept' ? (
        <Stack space="space.100">
          <ButtonGroup label={item.label}><Button isDisabled={busy} onClick={() => decide('accept')}>Accept</Button></ButtonGroup>
          <Reveal label="Reject...">
            {(close) => (
              <Stack space="space.100">
                <Label labelFor={`why-${item.id}`}>Reason</Label>
                <Select
                  inputId={`why-${item.id}`}
                  value={reason}
                  onChange={setReason}
                  options={(REASONS_FOR[item.kind] ?? []).map((value) => ({ value, label: REASONS[value] }))}
                />
                <Inline><Button isDisabled={busy || !reason} onClick={async () => { if (await decide('reject')) close(); }}>Reject</Button></Inline>
              </Stack>
            )}
          </Reveal>
        </Stack>
      ) : null}
      {problem(key)}
    </Card>
  );
};

const People = ({ review }) => {
  const { data, run, busy, problem } = review;
  const { record, people, isJiraAdmin } = data;
  const list = (
    <Stack space="space.100">
      <Text>{record ? 'Linking someone now does not add them to the open field record.' : 'Link everyone who will send evidence before you open the field record.'}</Text>
      {!record && data.demoMode ? <Small>Demo: if you reported this request, you can link your own account.</Small> : null}
      <Accounts people={people} isAdmin={isJiraAdmin} busy={busy} link={(personId, accountId) => run('setAccount', { personId, accountId })} />
      {problem('setAccount')}
    </Stack>
  );
  // In plain sight while it is the next thing to do.
  return !record && people.some((p) => !p.accountId) ? list : <Reveal label="Portal accounts" closeLabel="Hide accounts">{list}</Reveal>;
};

export const EvidenceTab = ({ review, time }) => {
  const { data, busy, run, problem } = review;
  const [ticked, setTicked] = useState([]);
  const [outcome, setOutcome] = useState(null);
  if (!data) return <Waiting review={review} />;
  const { record, canEdit } = data;
  const canReview = canEdit && record?.status === 'submitted';
  const own = data.gaps.filter((g) => g.own);
  const mayChange = canEdit && ['open', 'returned', 'rejected'].includes(record?.status) && !record.items.some((i) => i.decision?.decision === 'accept');
  const accounts = canEdit && (data.people || []).length ? <People review={review} /> : null;
  if (!record) {
    return (
      <Stack space="space.200">
        <Text>No field record yet.</Text>
        {accounts}
        {data.canOpenRecord ? (
          <Stack space="space.100">
            <Label labelFor="open-record">Outcome of the work</Label>
            <Select inputId="open-record" value={outcome} onChange={setOutcome} options={options(data.outcomes, labelOf)} />
            <Inline>
              <Button appearance="primary" isDisabled={busy || !outcome} onClick={() => run('openFieldRecord', { outcome: outcome.value })}>Open field record</Button>
            </Inline>
          </Stack>
        ) : null}
        {problem('openFieldRecord', 'reviewLoad')}
      </Stack>
    );
  }
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Row>
          <Heading as="h3" size="xsmall">{labelOf(record.outcome)}</Heading>
          <Lozenge appearance={RECORD_STATE[record.status] ?? 'default'}>{record.status}</Lozenge>
        </Row>
        <Small>{`Revision ${record.revision}`}</Small>
        {record.status === 'open' ? <Small>The contractor sends this from Work evidence, on this request in the customer portal.</Small> : null}
      </Stack>
      {record.checks.map((c, i) => <Text key={i}>{time(c.text)}</Text>)}
      {record.items.map((item) => <Item key={`${item.id}-${record.revision}`} item={item} record={record} canReview={canReview} review={review} time={time} />)}
      {canReview && own.length ? (
        <Stack>
          <Text weight="medium">Tick each gap this evidence closes</Text>
          <CheckboxGroup
            name="closes"
            options={own.map((g) => ({ value: g.id, label: `${labelOf(g.type)} on ${g.assetKey}: ${g.actual}` }))}
            value={ticked}
            onChange={setTicked}
          />
        </Stack>
      ) : null}
      {canReview ? (
        <Inline space="space.100" rowSpace="space.100" shouldWrap>
          <Button isDisabled={busy} appearance="primary" onClick={() => run('close', { version: record.version, gapIds: ticked })}>Close the work</Button>
          <Button isDisabled={busy} onClick={() => run('returnRevision', { version: record.version })}>{`Return as rev ${record.revision + 1}`}</Button>
        </Inline>
      ) : null}
      {canEdit && own.some((g) => g.unfinished) ? (
        <Inline><Button appearance="primary" isDisabled={busy} onClick={() => run('close', { version: record.version })}>Finish closing the gaps</Button></Inline>
      ) : null}
      {problem('close', 'returnRevision')}
      {canEdit && record.uploadsUsedUp ? (
        <Inline><Button isDisabled={busy} onClick={() => run('allowUploads', { version: record.version })}>Allow more uploads</Button></Inline>
      ) : null}
      {record.status !== 'accepted' ? <Inline><Button isDisabled={busy} onClick={() => run('reviewLoad')}>Check for new evidence</Button></Inline> : null}
      {mayChange ? (
        <Reveal label="Change outcome">
          {(close) => (
            <Stack>
              <Label labelFor="outcome">New outcome</Label>
              <Select
                inputId="outcome"
                isDisabled={busy}
                options={options(data.outcomes, labelOf)}
                onChange={async (o) => { if (await run('setOutcome', { outcome: o.value, version: record.version })) close(); }}
              />
            </Stack>
          )}
        </Reveal>
      ) : null}
      {problem('allowUploads', 'reviewLoad', 'setOutcome')}
      {accounts}
    </Stack>
  );
};

const TakeOver = ({ gapId, review }) => {
  const { run, busy, problem } = review;
  const [reason, setReason] = useState('');
  const key = `take-${gapId}`;
  return (
    <Reveal label="Take over...">
      <Stack space="space.100">
        <Label labelFor={key}>Reason</Label>
        <Textfield id={key} onChange={(e) => setReason(e.target.value)} />
        <Inline><Button isDisabled={busy || !reason.trim()} onClick={() => run('takeOver', { gapId, reason }, key)}>Take over to this work order</Button></Inline>
        {problem(key)}
      </Stack>
    </Reveal>
  );
};

const Gap = ({ gap, canEdit, review, time }) => {
  const { run, busy, problem } = review;
  const [value, setValue] = useState('');
  const key = `gap-${gap.id}`;
  const send = (name, limitId, extra) => run(name, { gapId: gap.id, limitId, ...extra }, key);
  const past = gap.takeovers.length + gap.escalations.length;
  return (
    <Card>
      <Row>
        <Text weight="medium">{`${labelOf(gap.type)} on ${gap.assetKey}`}</Text>
        <Lozenge appearance={GAP_STATE[gap.state] ?? 'default'}>{gap.state}</Lozenge>
      </Row>
      <Text>{gap.actual}</Text>
      <Small>{`${gap.own ? 'This work order' : gap.workOrderKey}, since ${time(gap.openedAt)}`}</Small>
      {gap.limits.map((l) => (
        <Row key={l.id}>
          <Text>{time(l.text ?? l.label)}</Text>
          {canEdit && l.type === 'condition' ? (
            <ButtonGroup label={`${labelOf(gap.type)} on ${gap.assetKey}: ${l.label}`}>
              <Button spacing="compact" isDisabled={busy} onClick={() => send('attest', l.id, { answer: 'yes' })}>Yes</Button>
              <Button spacing="compact" isDisabled={busy} onClick={() => send('attest', l.id, { answer: 'no' })}>No</Button>
            </ButtonGroup>
          ) : null}
          {canEdit && l.type === 'counter' ? (
            <Inline space="space.050">
              <Textfield aria-label={`Reading for ${l.label}`} onChange={(e) => setValue(e.target.value)} />
              <Button isDisabled={busy || !value} onClick={() => send('addReading', l.id, { value })}>Record</Button>
            </Inline>
          ) : null}
          {canEdit && l.type === 'event' && !l.closes ? <Button spacing="compact" isDisabled={busy} onClick={() => send('addEvent', l.id, {})}>It happened</Button> : null}
        </Row>
      ))}
      {gap.escalations.filter((e) => e.notifyError).map((e) => <Text key={e.cause}>{`Not sent to the work order yet: ${e.notifyError}. It will be tried again.`}</Text>)}
      {problem(key)}
      {past ? (
        <Reveal label={`History (${past})`} closeLabel="Hide history">
          <Stack space="space.075">
            {gap.takeovers.map((t) => (
              <Stack key={t.at}><Text>{`Taken over from ${t.from.workOrderKey} ${time(t.at)}: ${t.reason}`}</Text><Person id={t.by} /></Stack>
            ))}
            {gap.escalations.map((e) => <Text key={e.cause}>{time(`Escalated ${e.at}: ${e.text}`)}</Text>)}
          </Stack>
        </Reveal>
      ) : null}
      {gap.canTakeOver ? <TakeOver gapId={gap.id} review={review} /> : null}
    </Card>
  );
};

const RecordGap = ({ review }) => {
  const { data, run, busy, problem } = review;
  const [type, setType] = useState(null);
  const [actual, setActual] = useState('');
  return (
    <Reveal label="Record a gap">
      {(close) => (
        <Stack space="space.100">
          <Label labelFor="gap-type">Type</Label>
          <Select inputId="gap-type" value={type} onChange={setType} options={options(data.gapTypes, labelOf)} />
          <Label labelFor="actual">Actual state</Label>
          <Textfield id="actual" placeholder="Valve closed for repair" onChange={(e) => setActual(e.target.value)} />
          {problem('openGap')}
          <Inline>
            <Button
              appearance="primary"
              isDisabled={busy || !type || !actual.trim()}
              onClick={async () => { if (await run('openGap', { type: type.value, actual })) { setType(null); setActual(''); close(); } }}
            >
              Save the gap
            </Button>
          </Inline>
        </Stack>
      )}
    </Reveal>
  );
};

const FieldChange = ({ review, drawings }) => {
  const { run, busy, problem } = review;
  const [number, setNumber] = useState(null);
  const [note, setNote] = useState('');
  return (
    <Reveal label="Record a field change">
      {(close) => (
        <Stack space="space.100">
          <Label labelFor="changed">Drawing</Label>
          <Select inputId="changed" value={number} onChange={setNumber} options={options(drawings.map((d) => d.number))} />
          <Label labelFor="note">What changed</Label>
          <Textfield id="note" placeholder="Two heads moved" onChange={(e) => setNote(e.target.value)} />
          {problem('fieldChange')}
          <Inline>
            <Button
              isDisabled={busy || !number || !note.trim()}
              onClick={async () => { if (await run('fieldChange', { number: number.value, note })) { setNumber(null); setNote(''); close(); } }}
            >
              Save the change
            </Button>
          </Inline>
        </Stack>
      )}
    </Reveal>
  );
};

export const GapsTab = ({ review, drawings, time }) => {
  const { data } = review;
  if (!data) return <Waiting review={review} />;
  const { canEdit } = data;
  const closed = data.record?.status === 'accepted';
  return (
    <Stack space="space.300">
      <Stack space="space.150">
        {data.truncated ? <Text>This list was cut short, so some may be missing.</Text> : null}
        {closed && data.gaps.some((g) => g.own && !g.unfinished) ? (
          <Text>This work is closed. A project administrator can take its open gaps over from a new work order for the asset.</Text>
        ) : null}
        {data.gaps.length ? data.gaps.map((g, i) => (g.hidden
          ? (
            <Card key={g.id ?? i}>
              <Text weight="medium">{labelOf(g.type)}</Text>
              <Text>{g.off ? 'Catena is off in the space of that work order. A Jira administrator can turn it on.'
                : `An open ${words(g.type)} on a work order you cannot see or that no longer exists.`}</Text>
              {g.canTakeOver ? <TakeOver gapId={g.id} review={review} /> : null}
            </Card>
          ) : <Gap key={g.id} gap={g} canEdit={canEdit} review={review} time={time} />)) : <Text>No open gaps on this asset.</Text>}
        {review.problem('reviewLoad')}
        {canEdit && !closed ? <RecordGap review={review} /> : null}
      </Stack>
      <Stack space="space.100">
        <Heading as="h3" size="xsmall">As-built updates</Heading>
        {data.updates.length ? null : <Text>None owed.</Text>}
        {data.updates.map((u) => (
          <Stack key={`${u.number}-${u.changedDate}`} space="space.025">
            <Row>
              <Text>{`${u.title}: ${u.note}`}</Text>
              <Lozenge appearance={u.status === 'open' ? 'moved' : 'success'}>{u.status === 'open' ? `due ${u.dueDate}` : `closed by Rev ${u.closedBy.revision}`}</Lozenge>
            </Row>
            <Person id={u.accountId} />
          </Stack>
        ))}
        {canEdit ? <FieldChange review={review} drawings={drawings} /> : null}
      </Stack>
    </Stack>
  );
};
