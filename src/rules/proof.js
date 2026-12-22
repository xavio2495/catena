import { labelOf } from './label.js';
import { fromWallClock, instant, isTimeZone, localDate } from './time.js';
import { certKey, coverProblem, personProblems } from './certificates.js';

// The panel shows the same words before a photo is sent.
export const NO_TAG = 'Tag not visible. Hold still, tap to focus, and keep all four corners of the tag in view.';
export const DHASH_MAX_DISTANCE = 8;
const PHOTO = 'photo-with-tag';
const SHA = /^[0-9a-f]{64}$/i;
const DHASH = /^[0-9a-f]{16}$/i;

export const sameHash = (a, b) => SHA.test(a ?? '') && String(a).toLowerCase() === String(b).toLowerCase();

// Null when either hash is unusable.
export function hammingDistance(a, b) {
  if (!DHASH.test(a ?? '') || !DHASH.test(b ?? '')) return null;
  return (BigInt(`0x${a}`) ^ BigInt(`0x${b}`)).toString(2).replaceAll('0', '').length;
}

export const fingerprint = (i) =>
  JSON.stringify([i.sha256?.toLowerCase(), i.value, i.unit, i.text, i.by].map((v) => v ?? null));

const filled = (v) => String(v ?? '').trim() !== '';
const PRESENT = {
  [PHOTO]: (i) => filled(i.sha256),
  reading: (i) => i.value !== '' && i.value != null,
  certificate: (i) => filled(i.sha256) && ['number', 'issuer', 'expires', 'personId'].every((k) => filled(i.certificate?.[k])),
  'marked-up-drawing': (i) => filled(i.sha256) && filled(i.drawingNumber) && filled(i.revision),
  attestation: (i) => filled(i.text) && filled(i.by) && !Number.isNaN(instant(i.at)),
};

// Older cameras write no offset; read those as site local time.
function exifInstant(v, timeZone) {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[ T](\d\d):(\d\d):(\d\d)$/.exec(v);
  if (!m) return instant(v);
  if (!isTimeZone(timeZone)) return NaN;
  return fromWallClock(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]), timeZone);
}

// Digits as a gauge shows them. Number() alone would also read "0x40" as 64 and "6e1" as 60.
export const plainNumber = (v) => (typeof v === 'number' || (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) ? Number(v) : NaN);

/** Fixed checks on one evidence submission. Never throws: unreadable input is rejected. */
export function checkProof(submission, pack) {
  try {
    return check(submission, pack);
  } catch {
    const checks = [{ code: 'C1', level: 'reject', itemId: null, text: 'The submission could not be read.' }];
    return { canSubmit: false, missing: [], verdict: 'reject', checks };
  }
}

function check(submission, pack) {
  const { recordId, assetKey, outcome, window, timeZone, tag, items = [], seen } = submission;
  const recipe = Object.hasOwn(pack.recipes, outcome) ? pack.recipes[outcome] : [];
  const previous = new Map((submission.previous ?? []).map((p) => [p.itemId, p]));
  const checks = [];
  const add = (code, level, itemId, text) => checks.push({ code, level, itemId, text });

  const present = new Set(items.filter((i) => PRESENT[recipe.find((r) => r.id === i.itemId)?.kind]?.(i)).map((i) => i.itemId));
  const missing = recipe.filter((r) => r.required !== false && !present.has(r.id) && previous.get(r.id)?.decision !== 'accept')
    .map((r) => r.id);
  if (!recipe.length) add('C1', 'reject', null, `The pack has no proof recipe for the outcome "${labelOf(outcome)}".`);
  for (const id of missing) add('C1', 'reject', id, 'This required item is missing.');

  const identified = filled(recordId) && filled(submission.submitterId);
  if (!identified) add('C1', 'reject', null, 'The submission has no record or submitter.');

  const start = instant(window?.start);
  const end = instant(window?.end);
  const windowOk = start < end && isTimeZone(timeZone);
  if (!windowOk) add('C5', 'reject', null, 'The work window or the site time zone is not valid, so dates could not be checked.');

  const submitter = (submission.people ?? []).find((p) => p.id === submission.submitterId);
  if (!submitter) add('C9', 'reject', null, 'The submitter is not a named person on this work window.');
  else if (submitter.removed) add('C9', 'reject', null, `${submitter.name} is no longer in the contractor records. Ask the coordinator to have a Jira administrator check them.`);
  else if (windowOk) {
    for (const why of personProblems(submitter, pack, start, end, timeZone)) add('C9', 'reject', null, `${submitter.name}: ${why}.`);
  }

  items.forEach((item, index) => {
    const id = item.itemId;
    const def = recipe.find((r) => r.id === id);
    if (!def) return add('C1', 'reject', id, 'This item is not part of the recipe.');

    const before = previous.get(id);
    if (before?.decision === 'accept') {
      if (fingerprint(item) !== fingerprint(before)) add('C10', 'reject', id, 'This item was accepted and is locked.');
      return;
    }
    if (before && sameHash(item.sha256, before.sha256)) add('C10', 'reject', id, 'This is the same file that was rejected.');

    if (filled(item.sha256) || def.kind === PHOTO) {
      if (!SHA.test(item.sha256 ?? '') || !Array.isArray(seen?.photos)) add('C2', 'reject', id, 'Reuse could not be checked for this file.');
      else {
        const same = seen.photos.find((s) => s.recordId !== recordId && sameHash(item.sha256, s.sha256));
        if (same) add('C2', 'reject', id, `File reused on ${same.recordId}.`);
        if (items.some((o, n) => n < index && sameHash(item.sha256, o.sha256))) {
          add('C2', 'flag', id, 'The same file is used for two items.');
        }
      }
    }

    if (def.kind === PHOTO) {
      if (!DHASH.test(item.dhash ?? '')) add('C3', 'flag', id, 'Similarity to earlier photos could not be checked.');
      else {
        const near = (seen?.photos ?? []).find((s) => {
          const d = s.recordId === recordId ? null : hammingDistance(item.dhash, s.dhash);
          return d !== null && d <= DHASH_MAX_DISTANCE;
        });
        if (near) add('C3', 'flag', id, `Photo looks like one on ${near.recordId}.`);
      }

      if (!item.tagNonce) add('C4', 'reject', id, NO_TAG);
      else if (tag?.retired?.includes(item.tagNonce)) add('C4', 'reject', id, 'The photo shows a retired tag.');
      else if (item.tagNonce !== tag?.nonce) add('C4', 'reject', id, 'The photo shows the tag of another record (wrong asset).');

      // EXIF can be edited, so it can only raise a flag.
      if (filled(item.exifTime)) {
        const exif = exifInstant(item.exifTime, timeZone);
        if (!(exif >= instant(tag?.printedAt) && exif <= instant(item.receivedAt))) {
          add('C6', 'flag', id, 'The camera time is not between the tag print and the upload.');
        }
      }
    }

    const received = instant(item.receivedAt);
    if (Number.isNaN(received)) add('C5', 'reject', id, 'The server receipt time is missing.');
    else if (windowOk && !(received >= start && received <= end)) add('C5', 'flag', id, 'Received outside the work window.');

    if (def.kind === 'reading') {
      const value = plainNumber(item.value);
      if (item.unit !== def.unit) add('C7', 'reject', id, `Reading must be in ${def.unit}.`);
      else if (Number.isNaN(value)) add('C7', 'reject', id, 'Write the reading as a plain number, for example 62.5.');
      else if (!(value >= def.min && value <= def.max)) {
        add('C7', 'reject', id, `${item.value} is outside ${def.min} to ${def.max} ${def.unit}.`);
      }
    }

    if (def.kind === 'certificate' && item.certificate) {
      const cert = item.certificate;
      const why = windowOk ? coverProblem(cert, start, end, timeZone) : null;
      if (why) add('C8', 'reject', id, `${why}.`);
      if (!Array.isArray(seen?.certificates)) add('C8', 'reject', id, 'Certificate reuse could not be checked.');
      else {
        const uses = seen.certificates.filter((c) => certKey(c.number) === certKey(cert.number));
        const others = uses.filter((c) => c.personId !== cert.personId);
        // Anyone can type a number, so only a use a reviewer accepted can reject; a pending one is for the reviewer.
        if (cert.reused || others.some((c) => c.accepted !== false)) {
          add('C8', 'reject', id, `Certificate ${cert.number} is already used for another person.`);
        } else if (others.length) {
          add('C8', 'flag', id, `Certificate ${cert.number} is also on another person's evidence, not yet reviewed.`);
        } else if (uses.some((c) => c.assetKey != null && c.assetKey !== assetKey)) {
          // One person legitimately uses a certificate on many jobs, so this only asks for a look.
          add('C8', 'flag', id, `Certificate ${cert.number} was also used on another asset.`);
        }
      }
    }

    if (def.kind === 'attestation' && item.by !== submission.submitterId) {
      add('C9', 'reject', id, 'The attestation is not by the submitter.');
    }
  });

  const verdict = ['reject', 'flag'].find((l) => checks.some((c) => c.level === l)) ?? 'ok';
  return { canSubmit: identified && recipe.length > 0 && missing.length === 0, missing, verdict, checks };
}
