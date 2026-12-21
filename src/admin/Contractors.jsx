import React, { useEffect, useState } from 'react';
import { Button, DatePicker, Heading, Inline, Label, SectionMessage, Select, Stack, Text, Textfield } from '@forge/react';
import { labelOf } from '../rules/label.js';

const option = (value) => (value ? { label: labelOf(value), value } : null);
let nextKey = 0;
const withKey = (certificate) => ({ ...certificate, key: ++nextKey });

const Certificate = ({ certificate: c, n, types, change, remove }) => (
  <Stack space="space.050">
    <Heading size="small">{`Certificate ${n}`}</Heading>
    <Label labelFor={`cert-type-${c.key}`}>Type</Label>
    <Select inputId={`cert-type-${c.key}`} defaultValue={option(c.type)} options={types.map(option)} onChange={(o) => change({ type: o?.value })} />
    <Label labelFor={`cert-number-${c.key}`}>Number</Label>
    <Textfield id={`cert-number-${c.key}`} defaultValue={c.number} onChange={(e) => change({ number: e.target.value })} />
    <Label labelFor={`cert-issuer-${c.key}`}>Issuer</Label>
    <Textfield id={`cert-issuer-${c.key}`} defaultValue={c.issuer} onChange={(e) => change({ issuer: e.target.value })} />
    <Label labelFor={`cert-expires-${c.key}`}>Expiry date</Label>
    <DatePicker placeholder="YYYY-MM-DD" id={`cert-expires-${c.key}`} defaultValue={c.expires} dateFormat="YYYY-MM-DD" onChange={(expires) => change({ expires })} />
    <Inline><Button onClick={remove}>{`Remove certificate ${n}`}</Button></Inline>
  </Stack>
);

const PersonForm = ({ person, roles, types, busy, save, cancel }) => {
  const [form, setForm] = useState({
    name: person?.name ?? '', role: person?.role ?? '', certificates: (person?.certificates ?? [{}]).map(withKey),
  });
  const set = (part) => setForm((f) => ({ ...f, ...part }));
  const setCertificates = (apply) => setForm((f) => ({ ...f, certificates: apply(f.certificates) }));
  const send = () => save({ name: form.name, role: form.role, certificates: form.certificates.map(({ key, ...c }) => c) });
  return (
    <Stack space="space.100">
      <Heading size="small">{person ? `Edit ${person.name}` : 'Add a person'}</Heading>
      <Label labelFor="person-name">Name</Label>
      <Textfield id="person-name" defaultValue={form.name} onChange={(e) => set({ name: e.target.value })} />
      <Label labelFor="person-role">Role</Label>
      <Select inputId="person-role" defaultValue={option(form.role)} options={roles.map(option)} onChange={(o) => set({ role: o?.value })} />
      {form.certificates.map((c, i) => (
        <Certificate
          key={c.key}
          certificate={c}
          n={i + 1}
          types={types}
          change={(part) => setCertificates((all) => all.map((x) => (x.key === c.key ? { ...x, ...part } : x)))}
          remove={() => setCertificates((all) => all.filter((x) => x.key !== c.key))}
        />
      ))}
      <Inline space="space.100" shouldWrap>
        <Button onClick={() => setCertificates((all) => [...all, withKey({})])}>Add a certificate</Button>
        <Button appearance="primary" isDisabled={busy} onClick={send}>Save person</Button>
        <Button isDisabled={busy} onClick={cancel}>Cancel</Button>
      </Inline>
    </Stack>
  );
};

// overview is only a signal: when it changes, the list may have too.
export const Contractors = ({ call, overview, refresh }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // form and removing keep the version the person was opened at, so a change made meanwhile is noticed.
  const [form, setForm] = useState(null);
  const [removing, setRemoving] = useState(null);

  const take = (reply) => {
    setError(reply.ok ? null : reply.error);
    if (reply.ok) setData(reply.result);
    return reply.ok;
  };
  useEffect(() => {
    let current = true;
    call('people').then((reply) => { if (current) take(reply); });
    return () => { current = false; };
  }, [overview]);

  const send = async (name, payload) => {
    setBusy(true);
    if (take(await call(name, payload))) {
      setForm(null);
      setRemoving(null);
      await refresh();
    } else {
      // After a refusal the list is read again, so opening the person once more works on what is stored now.
      const latest = await call('people');
      if (latest.ok) setData(latest.result);
    }
    setBusy(false);
  };

  const problem = error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null;

  return (
    <Stack space="space.100">
      <Heading size="medium">Contractors</Heading>
      <Text>Kept in this app only, never in the Teamwork Graph. Each evidence check uses the certificates as they are here now. The people and accounts on a field record that is already open stay as they were.</Text>
      {form ? null : problem}
      {data && !data.people.length ? <Text>None recorded.</Text> : null}
      {data?.people.map((p) => (
        <Stack key={p.id} space="space.050">
          <Text>{`${p.name}, ${labelOf(p.role)}`}</Text>
          {p.certificates.map((c) => <Text key={`${c.type}-${c.number}`}>{`${labelOf(c.type)}: ${c.number}, ${c.issuer}, expires ${c.expires}`}</Text>)}
          {p.certificates.length ? null : <Text>No certificates.</Text>}
          {removing?.id === p.id ? (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text>{`Remove ${p.name}?`}</Text>
              <Button appearance="danger" isDisabled={busy} onClick={() => send('removePerson', removing)}>Yes, remove</Button>
              <Button isDisabled={busy} onClick={() => setRemoving(null)}>Keep</Button>
            </Inline>
          ) : (
            <Inline space="space.100">
              <Button isDisabled={busy} onClick={() => setForm({ person: p, version: data.version })}>{`Edit ${p.name}`}</Button>
              <Button isDisabled={busy} onClick={() => setRemoving({ id: p.id, version: data.version })}>{`Remove ${p.name}`}</Button>
            </Inline>
          )}
        </Stack>
      ))}
      {form ? (
        <PersonForm
          key={form.person?.id ?? 'new'}
          person={form.person}
          roles={data.roles}
          types={data.types}
          busy={busy}
          save={(fields) => send('savePerson', { id: form.person?.id ?? null, version: form.version, ...fields })}
          cancel={() => { setForm(null); setError(null); }}
        />
      ) : null}
      {form ? problem : null}
      {data && !form ? <Inline><Button isDisabled={busy} onClick={() => setForm({ person: null, version: data.version })}>Add a person</Button></Inline> : null}
    </Stack>
  );
};
