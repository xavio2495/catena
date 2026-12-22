import React from 'react';
import { Link, SectionMessage, Text } from '@forge/react';
import { siteTimes } from '../rules/time.js';
import { stillLines } from './steps.js';

export const Message = ({ appearance, lines, still }) => (
  <SectionMessage appearance={appearance}>
    {lines.map((line) => <Text key={line}>{line}</Text>)}
    {(still ? stillLines(still) : []).map(({ text, keys, more }) => (
      <Text key={text}>
        {text}
        {keys.flatMap((key, i) => [i ? ', ' : ' ', <Link key={key} href={`/browse/${key}`} openNewTab>{key}</Link>])}
        {more ? ` and ${more} more` : null}
      </Text>
    ))}
  </SectionMessage>
);

// What an action did, in words. result is what the action itself returned.
export function describe({ ok, error, result }) {
  if (!ok) return { appearance: 'error', lines: [error] };
  if (result.errors?.length) return { appearance: 'error', lines: ['Nothing was loaded.', ...result.errors] };
  if (result.offsetMs !== undefined) {
    return { appearance: 'success', lines: [
      result.demoTime ? siteTimes(`The app clock is now ${result.demoTime}.`) : 'The clock is back to real time.',
      'Reload any work order that is already open.',
    ] };
  }
  const graph = result.published ?? result;
  const { still } = result;
  const lines = [];
  if (result.loaded !== undefined) lines.push(`${result.loaded} drawing(s) saved.`);
  for (const d of result.superseded ?? []) lines.push(`${d.number} Rev ${d.revision} superseded by Rev ${d.by}.`);
  for (const item of result.closed ?? []) lines.push(`As-built item closed: ${item.title}, by Rev ${item.by.revision}.`);
  if (graph.ok) return { appearance: 'success', still, lines: [...lines, `${graph.count} drawing(s) written to the graph.`] };
  // Without a connection there is nothing to write to, and the graph step already says so.
  if (graph.notConnected) return { appearance: 'success', still, lines };
  return { appearance: 'warning', still, lines: [...lines, `Not written to the graph: ${graph.error}.`] };
}
