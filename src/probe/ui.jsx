import React, { useState } from 'react';
import ForgeReconciler, { Button, CodeBlock, Heading, Inline, Label, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [issueKey, setIssueKey] = useState('');
  const [number, setNumber] = useState('FP-201');
  const [output, setOutput] = useState('Nothing run yet');
  const [busy, setBusy] = useState(false);

  const run = async (name, payload = {}) => {
    setBusy(true);
    try {
      setOutput(JSON.stringify({ call: name, ...(await invoke(name, payload)) }, null, 2));
    } catch (error) {
      setOutput(`${name}: the call did not reach the app (${error.name})`);
    }
    setBusy(false);
  };
  const button = (label, name, payload) => (
    <Button isDisabled={busy} onClick={() => run(name, payload)}>{label}</Button>
  );
  const key = issueKey.trim().toUpperCase();

  return (
    <Stack space="space.200">
      <Heading size="medium">Graph</Heading>
      <Inline space="space.100">
        {button('Connector status', 'status')}
        {button('Write 3 drawings', 'publish')}
        {button('Read stored objects', 'stored')}
      </Inline>
      <Label labelFor="issue">Work item key</Label>
      <Textfield id="issue" value={issueKey} onChange={(e) => setIssueKey(e.target.value)} />
      <Label labelFor="number">Drawing number (FP-105, FP-201 or FP-202)</Label>
      <Textfield id="number" value={number} onChange={(e) => setNumber(e.target.value)} />
      <Inline space="space.100">
        {button('Link drawing to work item', 'link', { issueKey: key, number: number.trim().toUpperCase() })}
        {button('Read linked drawings', 'read', { issueKey: key })}
      </Inline>
      <Heading size="medium">Other checks</Heading>
      <Inline space="space.100">
        {button('Assets', 'assets')}
        {button('Confluence pages', 'confluence')}
        {button('Validator: allow', 'validator', { allow: true })}
        {button('Validator: block', 'validator', { allow: false })}
      </Inline>
      <Text>Raw result</Text>
      <CodeBlock language="json" text={output} />
    </Stack>
  );
};

ForgeReconciler.render(<App />);
