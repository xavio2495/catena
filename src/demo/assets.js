const valve = (n) => ({ key: `CV-${n}`, name: `Zone ${n} control valve`, type: 'control-valve', zone: `Zone ${n}` });
const SITE = 'Demo site';

const ASSETS = [
  ...[1, 2, 3, 4, 5, 6].map(valve),
  { key: 'FP-1', name: 'Fire pump', type: 'fire-pump', zone: 'Pump room' },
  { key: 'FS-1', name: 'Flow switch 1', type: 'flow-switch', zone: 'Zone 1' },
  { key: 'FS-2', name: 'Flow switch 2', type: 'flow-switch', zone: 'Zone 2' },
  { key: 'HY-1', name: 'Yard hydrant', type: 'hydrant', zone: 'Yard' },
];

export const DEMO_ASSETS = ASSETS.map((a) => ({ ...a, site: SITE, building: a.zone === 'Yard' ? 'Yard' : 'Building A' }));
