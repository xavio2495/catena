import React, { useEffect, useState } from 'react';
import { Button, Inline, Label, Lozenge, SectionMessage, Select, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { Row, Small } from '../ui/parts.jsx';

const Status = ({ person }) => {
  if (!person.accountId) return <Lozenge appearance="moved">no account</Lozenge>;
  return person.leftOut ? <Lozenge appearance="moved">not on the record</Lozenge> : <Lozenge appearance="success">linked</Lozenge>;
};

// Links the named people to portal accounts, chosen from those who can open this request.
// A user picker does not find portal-only customers, and that is what contractors are.
export const Accounts = ({ people, isAdmin, link, busy }) => {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const load = async () => {
    setList(null);
    setError(null);
    try {
      const reply = await invoke('accounts');
      setList(reply.accounts ?? []);
      setError(reply.error ?? null);
    } catch (e) {
      setList([]);
      setError(e.message || 'The list could not be loaded.');
    }
  };
  useEffect(() => { load(); }, []);
  const options = (list ?? []).map((a) => ({ value: a.id, label: a.name }));

  return (
    <Stack space="space.100">
      {people.map((p) => (p.accountId && !isAdmin ? (
        <Stack key={p.id}>
          <Row><Text weight="medium">{p.name}</Text><Status person={p} /></Row>
          <Small>A Jira administrator can change the account.</Small>
        </Stack>
      ) : (
        <Stack key={p.id}>
          <Row><Label labelFor={`account-${p.id}`}>{p.name}</Label><Status person={p} /></Row>
          <Select
            inputId={`account-${p.id}`}
            placeholder={list ? 'Choose an account' : 'Loading...'}
            isLoading={!list}
            isDisabled={busy || !options.length}
            options={options}
            value={p.accountId ? options.find((o) => o.value === p.accountId) ?? { value: p.accountId, label: p.accountName ?? 'Linked account' } : null}
            onChange={(o) => o && o.value !== p.accountId && link(p.id, o.value)}
          />
        </Stack>
      )))}
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Text>Not listed? Share the request with them first.</Text>}
      <Inline><Button isDisabled={!list} onClick={load}>Reload list</Button></Inline>
    </Stack>
  );
};
