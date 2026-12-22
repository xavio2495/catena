import React from 'react';
import { Box, Button, ButtonGroup, Inline, Lozenge, Stack, Text, xcss } from '@forge/react';
import { Row } from '../ui/parts.jsx';
import { SeeChange } from './SeeChange.jsx';

const LOZENGE = { success: 'success', warning: 'moved', danger: 'removed' };
const frame = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small' });
const first = xcss({ padding: 'space.100' });
const next = xcss({ padding: 'space.100', borderTopColor: 'color.border', borderTopStyle: 'solid', borderTopWidth: 'border.width' });

export const Lines = ({ lines, time, canEdit, busy, fix }) => lines.map((l, i) => {
  const button = l.fix && (canEdit || l.fix.tab === 'gaps')
    ? <Button spacing="compact" isDisabled={busy} onClick={() => fix(l.fix)}>{l.fix.label}</Button> : null;
  return (
    <Row key={`${l.id}-${i}`}>
      <Text>{time(l.text)}</Text>
      {l.changed ? <ButtonGroup label={l.changed.number}><SeeChange drawing={l.changed} />{button}</ButtonGroup> : button}
    </Row>
  );
});

// The five links of the chain. A link that is fine shows only its name and its word.
export const Chain = ({ rows, ...rest }) => (
  <Box xcss={frame}>
    {rows.map((r, i) => (
      <Box key={r.link} xcss={i ? next : first}>
        <Stack space="space.075">
          <Inline spread="space-between" alignBlock="center">
            <Text weight="medium">{r.name}</Text>
            <Lozenge appearance={LOZENGE[r.tone]}>{r.word}</Lozenge>
          </Inline>
          {r.lines.length ? <Lines lines={r.lines} {...rest} /> : null}
        </Stack>
      </Box>
    ))}
  </Box>
);
