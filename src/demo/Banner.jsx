import React, { useEffect, useState } from 'react';
import { SectionMessage, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { siteTimes } from '../rules/time.js';

// Names what is simulated on this screen. Renders nothing outside demo mode.
export const DemoBanner = ({ simulated = [], timeZone }) => {
  const [clock, setClock] = useState(null);
  useEffect(() => { invoke('demoStatus').then(setClock).catch(() => setClock({ failed: true })); }, []);

  if (clock?.failed) return <Text>Could not check whether this is demo mode.</Text>;
  if (!clock?.demoMode) return null;
  return (
    <SectionMessage appearance="discovery" title={clock.demoTime ? 'Demo mode, showing demo time' : 'Demo mode'}>
      {clock.demoTime ? <Text>{siteTimes(`Demo time is ${clock.demoTime}, ahead of the real clock. Dates and limits on this screen use it.`, timeZone)}</Text> : null}
      {simulated.map((line) => <Text key={line}>{`Simulated: ${line}.`}</Text>)}
    </SectionMessage>
  );
};
