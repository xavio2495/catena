import React, { useEffect, useState } from 'react';
import { Box, Button, Popup, Stack, Text, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import { siteTimes } from '../rules/time.js';

const inside = xcss({ padding: 'space.200', maxWidth: '280px' });

// A small "Demo" button that names what is simulated on this screen. Renders nothing outside demo mode.
// A screen that already knows the demo status passes it, which saves a call.
export const DemoBanner = ({ simulated = [], timeZone, status }) => {
  const [asked, setAsked] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!status) invoke('demoStatus').then(setAsked).catch(() => setAsked({ failed: true })); }, []);

  const clock = status ?? asked;
  if (clock?.failed) return <Text>Could not check whether this is demo mode.</Text>;
  if (!clock?.demoMode) return null;
  return (
    <Popup
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom-end"
      role="dialog"
      label="What is simulated in demo mode"
      content={() => (
        <Box xcss={inside}>
          <Stack space="space.100">
            {clock.demoTime ? <Text>{siteTimes(`The app clock was moved ahead to ${clock.demoTime}.`, timeZone)}</Text> : null}
            <Text>{simulated.length ? `Simulated: ${simulated.join('; ')}.` : 'This site runs in demo mode.'}</Text>
          </Stack>
        </Box>
      )}
      trigger={() => (
        <Button appearance="discovery" spacing="compact" isSelected={open} onClick={() => setOpen(!open)}>
          {clock.demoTime ? 'Demo, clock moved' : 'Demo'}
        </Button>
      )}
    />
  );
};
