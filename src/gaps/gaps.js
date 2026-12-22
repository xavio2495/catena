// Gap records: what differs from an asset's approved state, and the limits on it.
import { randomUUID } from 'node:crypto';
import { evaluateGap } from '../rules/limits.js';

export const GAP_TYPES = ['impairment', 'bypass', 'temporary-repair', 'temporary-change'];
export const CLOSURES = ['restored', 'replaced', 'made-permanent', 'accepted-as-is'];

export async function openGap(store, { rowId = randomUUID(), type, assetKey, issueId, workOrderKey, timeZone, recorded, actual, accountId, at, limits }) {
  const id = `GAP-${rowId}`;
  await store.save('gap', id, {
    type, assetKey, issueId, workOrderKey, timeZone, recorded, actual, limits,
    status: 'open', openedAt: at, openedBy: accountId,
    attestations: [], readings: [], events: [], escalations: [],
  }, 0);
  return id;
}

// Documents limits close on register issues, which are read here rather than copied into the gap.
export function evaluate(gap, register, at) {
  const issued = (register?.drawings ?? []).filter((d) => d.status === 'issued')
    .map((d) => ({ number: d.number, issuedAt: d.issuedDate }));
  return evaluateGap({ ...gap, issued }, at);
}

// One escalation per cause. Returns the gap with any new ones, or null when there is nothing new.
export function escalate(gap, result, at) {
  if (!result.escalate) return null;
  const reached = result.limits.filter((l) => l.state === 'reached');
  const causes = reached.length ? reached : [{ ...result.decidedBy, id: 'unreadable' }];
  const known = new Set((gap.escalations ?? []).map((e) => e.cause));
  const added = causes.filter((c) => !known.has(c.id)).map((c) => ({ cause: c.id, text: c.text, at }));
  return added.length ? { ...gap, escalations: [...(gap.escalations ?? []), ...added] } : null;
}
