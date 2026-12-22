// Small pieces every Catena screen shares, so the same thing looks the same everywhere.
import React, { useState } from 'react';
import { Box, Button, Inline, SectionMessage, Stack, Text, User, xcss } from '@forge/react';

export const Small = ({ children }) => <Text size="small" color="color.text.subtle">{children}</Text>;

// Whoever did something. A closed account has a label in place of its id.
export const Person = ({ id }) => (id?.startsWith('closed:') ? <Text>A closed account</Text> : <User accountId={id} />);

export const Problem = ({ text }) => (text ? <SectionMessage appearance="error"><Text>{text}</Text></SectionMessage> : null);

// One thing on the left, its state or button on the right. Wraps when the panel is too narrow.
export const Row = ({ children }) => (
  <Inline space="space.100" rowSpace="space.050" alignBlock="center" spread="space-between" shouldWrap>{children}</Inline>
);

const card = xcss({
  borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small', padding: 'space.150',
});
export const Card = ({ children }) => <Box xcss={card}><Stack space="space.100">{children}</Stack></Box>;

const below = xcss({ paddingBlockStart: 'space.150' });
// The content of a tab, clear of the line under the tab names.
export const TabBody = ({ children }) => <Box xcss={below}>{children}</Box>;

// Keeps a form or a detail behind one button. children gets a function that closes it again.
export const Reveal = ({ label, children, closeLabel = 'Cancel' }) => {
  const [open, setOpen] = useState(false);
  // A form that closes itself takes its focused button with it, so this button is drawn anew and takes the focus.
  const [closes, setCloses] = useState(0);
  const close = () => {
    setOpen(false);
    setCloses((n) => n + 1);
  };
  // One button for both, so keyboard focus stays where it was.
  return (
    <Stack space="space.100">
      <Inline><Button key={closes} autoFocus={closes > 0} isSelected={open} onClick={() => setOpen(!open)}>{open ? closeLabel : label}</Button></Inline>
      {!open ? null : typeof children === 'function' ? children(close) : children}
    </Stack>
  );
};
