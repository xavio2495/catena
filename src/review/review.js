// Review decisions on an evidence record. Pure: each function returns a new record or { error }.
import { fingerprint } from '../rules/proof.js';

// Far above what retakes need, and still a ceiling on what one record can store.
export const MAX_UPLOADS = 50;

export const REASONS = {
  'tag-not-visible': 'The tag cannot be read in the photo. Take it again with the whole tag in frame.',
  'wrong-asset': 'This does not show the asset on the work order.',
  unclear: 'This cannot be made out. Send a clearer one.',
  'out-of-range': 'The value is not acceptable. Check the reading and send it again.',
  'wrong-document': 'This is not the document asked for.',
  incomplete: 'Something required is missing from this item.',
};
export const REASONS_FOR = {
  'photo-with-tag': ['tag-not-visible', 'wrong-asset', 'unclear'],
  reading: ['out-of-range'],
  certificate: ['wrong-document', 'unclear', 'incomplete'],
  'marked-up-drawing': ['wrong-document', 'wrong-asset', 'unclear', 'incomplete'],
  attestation: ['incomplete'],
};

const revisionOf = (record) => record.revision ?? 1;
// An accepted item stays accepted; a rejection only counts for the revision it was made on.
export const decisionFor = (record, itemId) =>
  record.decisions.find((d) => d.itemId === itemId && (d.decision === 'accept' || d.rev === revisionOf(record))) ?? null;

// Work done in demo mode counts for nothing once demo mode is off.
const fromDemo = (decision, claim, demoMode) => !demoMode && Boolean(decision?.simulated || claim?.demoTime);

export function decide(record, recipe, { itemId, decision, reason }, { accountId, at, demoMode }) {
  if (record.status !== 'submitted') return { error: 'There is nothing waiting for review.' };
  const def = recipe.find((r) => r.id === itemId);
  const claim = Object.hasOwn(record.claims, itemId) ? record.claims[itemId] : null;
  const own = accountId === record.submitterId || accountId === claim?.submittedBy;
  if (own && !demoMode) return { error: 'You submitted this evidence, so someone else has to review it.' };
  if (!def || !claim) return { error: 'That item has not been submitted.' };
  const earlier = decisionFor(record, itemId);
  if (earlier?.decision === 'accept' && !fromDemo(earlier, claim, demoMode)) return { error: 'That item is already accepted and locked.' };
  if (decision !== 'accept' && decision !== 'reject') return { error: 'Choose accept or reject.' };
  if (decision === 'accept' && fromDemo(null, claim, demoMode)) {
    return { error: 'This was sent on the demo clock, so it cannot be accepted. Reject it to have it sent again.' };
  }
  if (decision === 'reject' && !REASONS_FOR[def.kind]?.includes(reason)) return { error: 'Choose a reason that fits this item.' };

  const { sha256, value, unit, text, by } = claim;
  const entry = {
    itemId, decision, sha256, value, unit, text, by,
    reason: decision === 'reject' ? reason : null,
    message: decision === 'reject' ? REASONS[reason] : null,
    reviewedBy: accountId, reviewedAt: at, rev: revisionOf(record),
    ...(own ? { simulated: true } : {}),
  };
  return { record: { ...record, decisions: [...record.decisions.filter((d) => d.itemId !== itemId), entry] } };
}

// Everyone who can upload to the record, or has sent something on it.
const sends = (record, accountId) => accountId === record.submitterId || record.people.some((p) => p.id === accountId)
  || Object.values(record.claims).some((c) => c.submittedBy === accountId);

export const uploadsUsedUp = (record) => (record.grants ?? 0) >= MAX_UPLOADS && ['open', 'returned', 'rejected'].includes(record.status);

// Nobody who uploads can start their own count again, not even in demo mode.
export function allowUploads(record, accountId) {
  if (!uploadsUsedUp(record)) return { error: 'This record still has uploads left.' };
  if (sends(record, accountId)) return { error: 'You send evidence on this work order, so someone else has to allow more uploads.' };
  return { record: { ...record, grants: 0 } };
}

export function returnForRevision(record, at, accountId) {
  if (record.status !== 'submitted') return { error: 'There is nothing waiting for review.' };
  const ids = Object.keys(record.claims);
  if (ids.some((id) => !decisionFor(record, id))) return { error: 'Decide every item before returning it.' };
  const rejected = ids.map((id) => decisionFor(record, id)).filter((d) => d.decision === 'reject');
  if (!rejected.length) return { error: 'Nothing is rejected, so there is nothing to return.' };
  // Rejected items are removed so they cannot be counted again without being sent again.
  const claims = Object.fromEntries(Object.entries(record.claims).filter(([id]) => !rejected.some((d) => d.itemId === id)));
  const checks = rejected.map((d) => ({ code: 'R2', level: 'reject', itemId: d.itemId, text: d.message }));
  return {
    record: { ...record, claims, grants: sends(record, accountId) ? record.grants : 0, revision: revisionOf(record) + 1, status: 'returned', result: { verdict: 'reject', at, checks } },
  };
}

export function accept(record, recipe, { accountId, at, demoMode }) {
  if (record.status !== 'submitted' && record.status !== 'accepted') return { error: 'There is nothing waiting for review.' };
  if (record.status === 'accepted') return { record };
  const sender = accountId === record.submitterId || Object.values(record.claims).some((c) => c.submittedBy === accountId);
  if (sender && !demoMode) return { error: 'You submitted this evidence, so someone else has to close it.' };
  const needed = [...new Set([...recipe.filter((r) => r.required !== false).map((r) => r.id), ...Object.keys(record.claims)])];
  const open = needed.filter((id) => {
    const d = decisionFor(record, id);
    return d?.decision !== 'accept' || fromDemo(d, record.claims[id], demoMode) || !record.claims[id] || fingerprint(record.claims[id]) !== fingerprint(d);
  });
  if (!recipe.length || open.length) return { error: 'Every item must be accepted before this can be closed.' };
  return { record: { ...record, status: 'accepted', acceptedBy: accountId, acceptedAt: at } };
}
