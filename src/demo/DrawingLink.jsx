import React, { useState } from 'react';
import { Button, Image, Inline, Link, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Stack, Text } from '@forge/react';
import { demoId } from './register.js';
import riserB from './drawings/FP-105-B.svg';
import planC from './drawings/FP-201-C.svg';
import planD from './drawings/FP-201-D.svg';
import planE from './drawings/FP-201-E.svg';

const PICTURES = { 'FP-105-B': riserB, 'FP-201-C': planC, 'FP-201-D': planD, 'FP-201-E': planE };

// A real drawing opens at its own address. A demo drawing has none, so its picture opens here.
// The buttons go below the name: the Jira side panel is too narrow for one row.
export const DrawingLink = ({ url, label, issuedDate, children }) => {
  const [open, setOpen] = useState(false);
  const id = demoId(url);
  const picture = id && Object.hasOwn(PICTURES, id) ? PICTURES[id] : null;
  const close = () => setOpen(false);
  return (
    <Stack space="space.050">
      {url && !id ? <Link href={url} openNewTab>{label}</Link> : <Text>{id && !picture ? `${label} (demo drawing, no picture)` : label}</Text>}
      {picture || children ? (
        <Inline space="space.100" shouldWrap>
          {picture ? <Button onClick={() => setOpen(true)}>View drawing</Button> : null}
          {children}
        </Inline>
      ) : null}
      <ModalTransition>
        {open ? (
          <Modal onClose={close} width="x-large">
            <ModalHeader><ModalTitle>{label}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>{`Demo drawing, not for use.${issuedDate ? ` Issued ${issuedDate} in the register.` : ''}`}</Text>
                <Image src={picture} alt={`${label}, demo drawing, not for use`} width="100%" />
              </Stack>
            </ModalBody>
            <ModalFooter><Button appearance="primary" onClick={close}>Close</Button></ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};
