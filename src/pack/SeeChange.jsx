import React, { useState } from 'react';
import {
  Box, Button, Heading, Image, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition, Stack, Text, xcss,
} from '@forge/react';
import { demoSheet } from '../demo/DrawingLink.jsx';
import { Row, Small } from '../ui/parts.jsx';

// Two share a line. Without room for both, each takes the full width under the other.
const half = xcss({ width: '45%', minWidth: '300px', flexGrow: '1' });

const Sheet = ({ number, revision, issuedDate, url, children }) => {
  const { isDemo, picture, alt } = demoSheet(url, `${number} Rev ${revision}`);
  let body = <Text>The register holds no file address for this revision.</Text>;
  if (picture) body = <Image src={picture} alt={alt} width="100%" />;
  else if (isDemo) body = <Text>Demo drawing, no picture.</Text>;
  else if (url) body = <Link href={url} openNewTab>{`Open ${number} Rev ${revision}`}</Link>;
  return (
    <Box xcss={half}>
      <Stack space="space.100">
        <Row><Heading as="h2" size="small">{`Rev ${revision}`}</Heading>{children}</Row>
        <Small>{[issuedDate ? `Issued ${issuedDate}` : 'No issue date in the register', isDemo ? 'demo drawing, not for use' : null].filter(Boolean).join(', ')}</Small>
        {body}
      </Stack>
    </Box>
  );
};

// The revision in the pack beside the one that replaced it. Only shows them; "Use Rev" is what changes the pack.
export const SeeChange = ({ drawing: d }) => {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Stack>
      <Button spacing="compact" onClick={() => setOpen(true)}>See change</Button>
      <ModalTransition>
        {open ? (
          <Modal onClose={close} width={1400}>
            <ModalHeader><ModalTitle>{[d.number, d.title].filter(Boolean).join(', ')}</ModalTitle></ModalHeader>
            <ModalBody>
              <Inline space="space.300" rowSpace="space.300" shouldWrap>
                <Sheet number={d.number} revision={d.revision} issuedDate={d.issuedDate} url={d.url}><Lozenge appearance="removed">in this pack</Lozenge></Sheet>
                <Sheet number={d.number} revision={d.currentRevision} issuedDate={d.currentIssuedDate} url={d.currentUrl}><Lozenge appearance="success">current</Lozenge></Sheet>
              </Inline>
            </ModalBody>
            <ModalFooter><Button appearance="primary" onClick={close}>Close</Button></ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};
