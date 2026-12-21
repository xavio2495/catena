import React, { useEffect, useState } from 'react';
import { Button, Inline, Label, SectionMessage, Select, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const status = (p) => {
  if (!p.accountId) return `${p.name}: no account, cannot send evidence`;
  return p.leftOut ? `${p.name}: linked, but not on the open field record` : `${p.name}: linked`;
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
        <Text key={p.id}>{`${status(p)}. A project administrator can change it.`}</Text>
      ) : (
        <Stack key={p.id}>
          <Label labelFor={`account-${p.id}`}>{status(p)}</Label>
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
