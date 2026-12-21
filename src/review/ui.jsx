import React, { useEffect, useState } from 'react';
import {
  Button, Heading, Inline, Label, Link, Lozenge, SectionMessage, Select, Stack, Text, Textfield, User, UserPicker,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { REASONS, REASONS_FOR } from './review.js';
import { labelOf, words } from '../rules/label.js';
import { siteTimes } from '../rules/time.js';

const options = (values, label = (v) => v) => values.map((v) => ({ label: label(v), value: v }));

const ITEM_STATE = { accepted: 'success', rejected: 'removed', submitted: 'inprogress' };

const accountLabel = (p) => {
  if (!p.accountId) return `${p.name} (no account, cannot submit)`;
  return p.leftOut ? `${p.name} (linked, but not on the open field record, so cannot submit to it)` : `${p.name} (linked)`;
};

const Item = ({ item, record, canReview, run, busy, time }) => {
  const [reason, setReason] = useState(null);
  const s = item.submitted;
  const decided = item.decision;
  const state = decided ? `${decided.decision}ed` : s ? 'submitted' : item.required ? 'required' : 'optional';
  const decide = (decision) => run('decide', { itemId: item.id, decision, reason: reason?.value, version: record.version });
  return (
    <Stack space="space.050">
      <Text>{item.label}</Text>
      <Inline>
        <Lozenge appearance={ITEM_STATE[state] ?? 'default'}>{state}</Lozenge>
      </Inline>
      {decided?.simulated ? <Text>Demo: own evidence</Text> : null}
      {item.checks.map((c, i) => <Text key={i}>{time(`${c.level === 'reject' ? 'Rejected' : 'Flagged'} (${c.code}): ${c.text}`)}</Text>)}
      {s?.value != null ? <Text>{`${s.value} ${s.unit} (allowed ${item.range})`}</Text> : null}
      {s?.text ? <Text>{s.text}</Text> : null}
      {s?.certificate ? <Text>{`${s.certificate.number}, ${s.certificate.issuer}, expires ${s.certificate.expires}`}</Text> : null}
      {item.url ? <Link href={item.url} openNewTab>View file</Link> : null}
      {canReview && s && decided?.decision !== 'accept' ? (
        <Stack space="space.050">
          <Select
            placeholder="Reason to reject"
            value={reason}
            onChange={setReason}
            options={(REASONS_FOR[item.kind] ?? []).map((value) => ({ value, label: REASONS[value] }))}
          />
          <Inline space="space.100">
            <Button isDisabled={busy} onClick={() => decide('accept')}>Accept</Button>
            <Button isDisabled={busy || !reason} onClick={() => decide('reject')}>Reject</Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
};

const Gap = ({ gap, canEdit, run, busy, time }) => {
  const [value, setValue] = useState('');
  const send = (name, limitId, extra) => run(name, { gapId: gap.id, limitId, ...extra });
  return (
    <Stack space="space.050">
      <Text>{`${labelOf(gap.type)}: ${gap.actual} (open since ${time(gap.openedAt)})`}</Text>
      <Inline>
        <Lozenge appearance={gap.state === 'reached' ? 'removed' : gap.state === 'warning' ? 'moved' : 'default'}>{gap.state}</Lozenge>
      </Inline>
      {gap.escalations.map((e) => (
        <Stack key={e.cause} space="space.050">
          <Text>{time(`Escalated ${e.at}: ${e.text}`)}</Text>
          {e.notifyError ? <Text>{`Not sent to the work order yet: ${e.notifyError}. It will be tried again.`}</Text> : null}
        </Stack>
      ))}
      {gap.limits.map((l) => (
        <Stack key={l.id} space="space.050">
          <Text>{time(l.text ?? l.label)}</Text>
          {canEdit && l.type === 'condition' ? (
            <Inline space="space.050">
              <Button isDisabled={busy} onClick={() => send('attest', l.id, { answer: 'yes' })}>Yes</Button>
              <Button isDisabled={busy} appearance="danger" onClick={() => send('attest', l.id, { answer: 'no' })}>No</Button>
            </Inline>
          ) : null}
          {canEdit && l.type === 'counter' ? (
            <Inline space="space.050">
              <Textfield aria-label={`Reading for ${l.label}`} onChange={(e) => setValue(e.target.value)} />
              <Button isDisabled={busy || !value} onClick={() => send('addReading', l.id, { value })}>Record</Button>
            </Inline>
          ) : null}
          {canEdit && l.type === 'event' && !l.closes ? (
            <Inline><Button isDisabled={busy} onClick={() => send('addEvent', l.id, {})}>It happened</Button></Inline>
          ) : null}
        </Stack>
      ))}
    </Stack>
  );
};

export const ReviewSection = ({ drawings, timeZone }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(true);
  const [type, setType] = useState(null);
  const [actual, setActual] = useState('');
  const [number, setNumber] = useState(null);
  const [note, setNote] = useState('');

  const run = async (name, payload = {}) => {
    setBusy(true);
    try {
      const reply = await invoke(name, payload);
      setError(reply.error ?? null);
      // After a refusal the screen is read again, so it never shows something that has since changed.
      setData(reply.error ? await invoke('reviewLoad') : reply);
    } catch (e) {
      setError(e.message || 'That did not work. Reload the page.');
    }
    setBusy(false);
  };
  useEffect(() => { run('reviewLoad'); }, []);

  if (!data) return <Text>{error ?? 'Loading the review...'}</Text>;
  const { record, canEdit } = data;
  const canReview = canEdit && record?.status === 'submitted';
  const time = (text) => siteTimes(text, timeZone);
  return (
    <Stack space="space.200">
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      {data.truncated ? <SectionMessage appearance="warning"><Text>Not every record could be listed.</Text></SectionMessage> : null}
      {canEdit && (data.people || []).length ? (
        <Stack space="space.100">
          <Heading size="small">Portal accounts</Heading>
          <Text>
            {record ? 'A field record is already open. Linking someone now does not add them to it.'
              : 'Link everyone who will send evidence before you open the field record. Nobody can be added to it afterwards.'}
          </Text>
          {data.people.map((p) => (p.accountId && !data.isAdmin ? (
            <Text key={p.id}>{`${accountLabel(p)}. A project administrator can change it.`}</Text>
          ) : (
            <UserPicker
              key={p.id}
              name={`account-${p.id}`}
              label={accountLabel(p)}
              defaultValue={p.accountId ?? undefined}
              onChange={(user) => user?.id && run('setAccount', { personId: p.id, accountId: user.id })}
            />
          )))}
        </Stack>
      ) : null}
      <Heading size="small">Review</Heading>
      {record && record.status !== 'accepted' ? (
        <Inline><Button isDisabled={busy} onClick={() => run('reviewLoad')}>Check for new evidence</Button></Inline>
      ) : null}
      {record ? (
        <Stack space="space.100">
          <Text>{`Revision ${record.revision}, ${record.status}, outcome: ${labelOf(record.outcome)}`}</Text>
          {canEdit && ['open', 'returned'].includes(record.status) ? (
            <Select
              placeholder="Change outcome"
              options={options(data.outcomes, labelOf)}
              onChange={(o) => run('setOutcome', { outcome: o.value, version: record.version })}
            />
          ) : null}
          {record.checks.map((c, i) => <Text key={i}>{time(c.text)}</Text>)}
          {record.items.map((item) => (
            <Item key={`${item.id}-${record.revision}`} item={item} record={record} canReview={canReview} run={run} busy={busy} time={time} />
          ))}
          {canReview ? (
            <Inline space="space.100" shouldWrap>
              <Button isDisabled={busy} appearance="primary" onClick={() => run('close', { version: record.version })}>Close the work</Button>
              <Button isDisabled={busy} onClick={() => run('returnRevision', { version: record.version })}>
                {`Return as rev ${record.revision + 1}`}
              </Button>
            </Inline>
          ) : null}
        </Stack>
      ) : <Text>No field record is open for this work order.</Text>}
      {data.canOpenRecord ? (
        <Select
          placeholder="Open a field record for the outcome"
          options={options(data.outcomes, labelOf)}
          onChange={(o) => run('openFieldRecord', { outcome: o.value })}
        />
      ) : null}

      <Heading size="small">Gaps on the asset</Heading>
      {data.gaps.length ? data.gaps.map((g, i) => (g.hidden
        ? <Text key={i}>{`An open ${words(g.type)} exists on this asset, on a work order you cannot see or that no longer exists.`}</Text>
        : <Gap key={g.id} gap={g} canEdit={canEdit} run={run} busy={busy} time={time} />)) : <Text>None open.</Text>}
      {canEdit ? (
        <Stack space="space.100">
          <Select placeholder="Gap type" value={type} onChange={setType} options={options(data.gapTypes, labelOf)} />
          <Label labelFor="actual">Actual state</Label>
          <Textfield id="actual" onChange={(e) => setActual(e.target.value)} />
          <Inline>
            <Button isDisabled={busy || !type || !actual.trim()} onClick={() => run('openGap', { type: type.value, actual })}>Record a gap</Button>
          </Inline>
        </Stack>
      ) : null}

      <Heading size="small">As-built updates owed</Heading>
      {data.updates.length ? null : <Text>None owed.</Text>}
      {data.updates.map((u) => (
        <Stack key={`${u.number}-${u.changedDate}`}>
          <Text>{`${u.title}: ${u.note} (${u.status === 'open' ? `due ${u.dueDate}` : `closed by Rev ${u.closedBy.revision}`})`}</Text>
          <User accountId={u.accountId} />
        </Stack>
      ))}
      {canEdit ? (
        <Stack space="space.100">
          <Select placeholder="Drawing that changed" value={number} onChange={setNumber} options={options(drawings.map((d) => d.number))} />
          <Label labelFor="note">What changed</Label>
          <Textfield id="note" onChange={(e) => setNote(e.target.value)} />
          <Inline>
            <Button isDisabled={busy || !number || !note.trim()} onClick={() => run('fieldChange', { number: number.value, note })}>
              Record a field change
            </Button>
          </Inline>
        </Stack>
      ) : null}
    </Stack>
  );
};
