import React, { useState } from 'react';
import { Button, Image, Inline, Link, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Pressable, Stack, Text, xcss } from '@forge/react';
import { demoId } from './register.js';
import riserB from './drawings/FP-105-B.svg';
import planC from './drawings/FP-201-C.svg';
import planD from './drawings/FP-201-D.svg';
import planE from './drawings/FP-201-E.svg';

const PICTURES = { 'FP-105-B': riserB, 'FP-201-C': planC, 'FP-201-D': planD, 'FP-201-E': planE };

// What a screen reader says of a sheet: the note in its title block.
const NOTES = {
  'FP-105-B': 'Main drain pressure range added',
  'FP-201-C': '16 heads in zone 3',
  'FP-201-D': 'One head added in Room 2.04, marked with a red box, 17 heads in zone 3',
  'FP-201-E': 'Two heads moved in Room 2.05, marked with a red box, 17 heads in zone 3',
};

// The picture of a demo drawing, when the address stands for one.
export function demoSheet(url, label) {
  const id = demoId(url);
  const known = id !== null && Object.hasOwn(PICTURES, id);
  return { isDemo: id !== null, picture: known ? PICTURES[id] : null, alt: known ? `${label}, demo drawing, not for use. ${NOTES[id]}` : null };
}

const plain = xcss({ backgroundColor: 'color.background.neutral.subtle', padding: 'space.0', textAlign: 'left' });

// A real drawing opens at its own address. A demo drawing has none, so its picture opens here: a button that looks like the link.
export const DrawingLink = ({ url, label, issuedDate }) => {
  const [open, setOpen] = useState(false);
  const { isDemo, picture, alt } = demoSheet(url, label);
  const close = () => setOpen(false);
  let title = <Text>{isDemo ? `${label} (demo drawing, no picture)` : label}</Text>;
  if (picture) title = <Inline><Pressable xcss={plain} onClick={() => setOpen(true)}><Text color="color.link">{label}</Text></Pressable></Inline>;
  else if (url && !isDemo) title = <Link href={url} openNewTab>{label}</Link>;
  return (
    <Stack>
      {title}
      <ModalTransition>
        {open ? (
          <Modal onClose={close} width="x-large">
            <ModalHeader><ModalTitle>{label}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>{`Demo drawing, not for use.${issuedDate ? ` Issued ${issuedDate} in the register.` : ''}`}</Text>
                <Image src={picture} alt={alt} width="100%" />
              </Stack>
            </ModalBody>
            <ModalFooter><Button appearance="primary" onClick={close}>Close</Button></ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};
