import React, { useEffect, useState } from 'react';
import {
  Button, DatePicker, DynamicTable, Heading, Inline, Label, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition,
  Select, Stack, Text, Textfield,
} from '@forge/react';
import { labelOf } from '../rules/label.js';
import { Message } from './message.jsx';

const option = (value) => (value ? { label: labelOf(value), value } : null);
let nextKey = 0;
const withKey = (certificate) => ({ ...certificate, key: ++nextKey });

const Certificate = ({ certificate: c, n, types, change, remove }) => (
  <Stack space="space.050">
    <Heading as="h3" size="small">{`Certificate ${n}`}</Heading>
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

const PersonDialog = ({ person, roles, types, busy, error, save, cancel }) => {
  const [form, setForm] = useState({
    name: person?.name ?? '', role: person?.role ?? '', certificates: (person?.certificates ?? [{}]).map(withKey),
  });
  const set = (part) => setForm((f) => ({ ...f, ...part }));
  const setCertificates = (apply) => setForm((f) => ({ ...f, certificates: apply(f.certificates) }));
  const send = () => save({ name: form.name, role: form.role, certificates: form.certificates.map(({ key, ...c }) => c) });
  return (
    <Modal onClose={cancel}>
      <ModalHeader><ModalTitle>{person ? `Edit ${person.name}` : 'Add a contractor'}</ModalTitle></ModalHeader>
      <ModalBody>
        <Stack space="space.200">
          <Stack space="space.050">
            <Label labelFor="person-name">Name</Label>
            <Textfield id="person-name" defaultValue={form.name} onChange={(e) => set({ name: e.target.value })} />
            <Label labelFor="person-role">Role</Label>
            <Select inputId="person-role" defaultValue={option(form.role)} options={roles.map(option)} onChange={(o) => set({ role: o?.value })} />
          </Stack>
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
          <Inline><Button onClick={() => setCertificates((all) => [...all, withKey({})])}>Add a certificate</Button></Inline>
          {error ? <Message appearance="error" lines={[error]} /> : null}
        </Stack>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" isDisabled={busy} onClick={cancel}>Cancel</Button>
        <Button appearance="primary" isDisabled={busy} onClick={send}>Save</Button>
      </ModalFooter>
    </Modal>
  );
};

const RemoveDialog = ({ person, busy, error, confirm, cancel }) => (
  <Modal onClose={cancel}>
    <ModalHeader><ModalTitle>{`Remove ${person.name}?`}</ModalTitle></ModalHeader>
    <ModalBody>
      <Stack space="space.100">
        <Text>They and their certificates can no longer be chosen for a work order.</Text>
        {error ? <Message appearance="error" lines={[error]} /> : null}
      </Stack>
    </ModalBody>
    <ModalFooter>
      <Button appearance="subtle" isDisabled={busy} onClick={cancel}>Cancel</Button>
      <Button appearance="danger" isDisabled={busy} onClick={confirm}>Remove</Button>
    </ModalFooter>
  </Modal>
);

const head = { cells: ['Name', 'Role', 'Certificates', 'Actions'].map((content) => ({ key: content, content })) };

export const Contractors = ({ call, overview, patch }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // The open dialog keeps the version the person was opened at, so a change made meanwhile is noticed.
  const [dialog, setDialog] = useState(null);

  const take = (reply) => {
    setError(reply.ok ? null : reply.error);
    if (reply.ok) setData(reply.result);
    return reply.ok;
  };
  useEffect(() => {
    // After saving a person here, the list is already the newest.
    if (data?.version === overview.peopleVersion) return undefined;
    let current = true;
    call('people').then((reply) => { if (current) take(reply); });
    return () => { current = false; };
  }, [overview.peopleVersion]);

  const open = (kind, person) => { setError(null); setDialog({ kind, person, version: data.version }); };
  const close = () => { setError(null); setDialog(null); };
  const send = async (name, payload) => {
    setBusy(true);
    const reply = await call(name, payload);
    if (take(reply)) {
      setDialog(null);
      patch({ people: reply.result.people.length, peopleVersion: reply.result.version });
    } else {
      // After a refusal the list is read again, so opening the person once more works on what is stored now.
      const latest = await call('people');
      if (latest.ok) setData(latest.result);
    }
    setBusy(false);
  };

  const row = (p) => ({
    key: p.id,
    cells: [
      { key: 'name', content: <Text>{p.name}</Text> },
      { key: 'role', content: <Text>{labelOf(p.role)}</Text> },
      { key: 'certificates', content: (
        <Stack space="space.050">
          {p.certificates.map((c) => <Text key={`${c.type}-${c.number}`}>{`${labelOf(c.type)} ${c.number}, ${c.issuer}, until ${c.expires}`}</Text>)}
          {p.certificates.length ? null : <Text>None</Text>}
        </Stack>
      ) },
      { key: 'actions', content: (
        <Inline space="space.050" shouldWrap>
          <Button appearance="subtle" isDisabled={busy} onClick={() => open('edit', p)}>{`Edit ${p.name}`}</Button>
          <Button appearance="subtle" isDisabled={busy} onClick={() => open('remove', p)}>{`Remove ${p.name}`}</Button>
        </Inline>
      ) },
    ],
  });

  return (
    <Stack space="space.200">
      <Text>Kept in Catena only, never in the Teamwork Graph. Every evidence check uses these certificates as they are now.</Text>
      {data ? <Inline><Button appearance="primary" isDisabled={busy} onClick={() => open('edit', null)}>Add a contractor</Button></Inline> : null}
      {error && !dialog ? <Message appearance="error" lines={[error]} /> : null}
      {!data && !error ? <Text>Loading the contractors...</Text> : null}
      {data && !data.people.length ? <Text>No contractors are recorded.</Text> : null}
      {data?.people.length ? <DynamicTable label="Contractors" head={head} rows={data.people.map(row)} rowsPerPage={20} /> : null}
      <ModalTransition>
        {dialog?.kind === 'edit' ? (
          <PersonDialog
            person={dialog.person}
            roles={data.roles}
            types={data.types}
            busy={busy}
            error={error}
            save={(fields) => send('savePerson', { id: dialog.person?.id ?? null, version: dialog.version, ...fields })}
            cancel={close}
          />
        ) : null}
        {dialog?.kind === 'remove' ? (
          <RemoveDialog person={dialog.person} busy={busy} error={error} cancel={close}
            confirm={() => send('removePerson', { id: dialog.person.id, version: dialog.version })} />
        ) : null}
      </ModalTransition>
    </Stack>
  );
};
