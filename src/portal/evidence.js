// Tag and phone evidence. The browser supplies files and typed values; every fact a verdict
// depends on (bytes, hashes, tag, times, who) is taken or recomputed here.
import { randomBytes, randomUUID } from 'node:crypto';
import { UserError } from '../errors.js';
import { ConflictError } from '../storage/documents.js';
import { FILE_KINDS, MAX_BYTES, isRequestKey, sha256, uploadRequest } from './checks.js';
import { MAX_UPLOADS } from '../review/review.js';
import { OffError, REFUSED, createAccess } from './access.js';
import { readPhoto } from './image.js';
import { findRecord } from '../workOrder.js';
import { findAsset } from '../assets/index.js';
import { certKey } from '../rules/certificates.js';
import { checkProof } from '../rules/proof.js';
import { evaluateGap } from '../rules/limits.js';
import { instant, isDate, isTimeZone } from '../rules/time.js';

// Crockford base32: 32 symbols, so the low five bits of a random byte pick one without bias.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const newNonce = () => Array.from(randomBytes(10), (b) => ALPHABET[b & 31]).join('');

const STUCK_AFTER_MS = 15 * 60_000;

// What a person may type for each kind of item, and the longest value kept while they are still typing.
const TYPED = {
  reading: { value: 20 },
  attestation: { text: 500 },
  certificate: { number: 64, issuer: 100, expires: 10 },
  'marked-up-drawing': { drawingNumber: 50, revision: 20 },
};
// Both parts come from the signed-in context, so a draft can only reach the person who typed it.
const draftKey = (recordId, accountId) => `draft:${recordId}:${accountId}`;

// The contractor behind an account, as fixed on this record. Older claims hold the account id itself. It is
// never looked up in today's links: that account may belong to someone else by now.
const personOf = (record, id) => record.people.find((p) => p.id === id)?.personId ?? id;

const text = (v, max, what) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new UserError(`${what} is missing or too long`);
  return v.trim();
};

// Called by whatever creates the work order, after it has checked that the user may do so.
export async function openRecord(store, input) {
  const { requestKey, issueId, assetKey, outcome, window, timeZone, coordinator, coordinatorId, gapId, people } = input;
  if (!isRequestKey(requestKey)) throw new UserError('invalid request key');
  if (!(instant(window?.start) < instant(window?.end)) || !isTimeZone(timeZone)) throw new UserError('invalid window or time zone');
  if (!Array.isArray(people) || !people.length || people.some((p) => !p?.id || !p.name || !p.role)) {
    throw new UserError('name at least one person, each with id, name and role');
  }
  const body = {
    recordId: requestKey,
    issueId,
    assetKey: text(assetKey, 64, 'asset'),
    outcome: text(outcome, 40, 'outcome'),
    window: { start: window.start, end: window.end },
    timeZone,
    coordinator: text(coordinator, 100, 'coordinator'),
    coordinatorId,
    openedAt: new Date().toISOString(), // real time, also in demo mode
    gapId: gapId ?? null,
    people,
    tag: null,
    retired: [],
    status: 'open',
    claims: {},
    decisions: [],
    result: null,
    seenPhotos: [],
    files: [],
  };
  await store.save('evidence', requestKey, body, 0);
}

export function createEvidence({ api, route, fos, kvs, store, queue, pack, fetch, now = () => new Date().toISOString(),
  history = [], clockMoved = () => false }) {
  const { authorise, canSee } = createAccess({ api, route, store });
  const recipeFor = (record) => (Object.hasOwn(pack.recipes, record.outcome) ? pack.recipes[record.outcome] : []);
  const accepted = (record) => new Set(record.decisions.filter((d) => d.decision === 'accept').map((d) => d.itemId));
  const keyPattern = (requestKey) => new RegExp(`^evidence/${requestKey}/[0-9a-f-]{36}$`);

  async function mine(context) {
    const who = await authorise(context);
    const stored = await findRecord(store, String(who.request.issueId), who.key);
    // id is where the record and its files are stored; key is what the work order is called now.
    return { ...who, stored, id: stored?.id ?? who.key };
  }

  // Only older records hold their own limitText and assetName.
  function limitFor(record, gap) {
    if (!gap) return { text: record.limitText ?? null, dueAt: null, state: null };
    const r = evaluateGap(gap.body, now());
    const by = r.decidedBy ?? r.next;
    return { text: r.decidedBy?.text ?? r.limits.find((l) => l.id === by?.id)?.text ?? record.limitText ?? null, dueAt: r.next?.dueAt ?? null, state: r.state };
  }

  const nameOf = async (record) => (await findAsset(store, record.assetKey)).asset?.name ?? record.assetName ?? record.assetKey;

  // A check may name another record. Show its key only to someone who can open that record.
  async function redact(checks, accountId, ownKey) {
    const out = [];
    for (const c of checks) {
      const other = /\bon ([A-Z][A-Z0-9_]+-\d+)\./.exec(c.text)?.[1];
      const hide = (c.code === 'C2' || c.code === 'C3') && other && other !== ownKey && !(await canSee(accountId, other));
      out.push({ ...c, text: hide ? c.text.replace(other, 'another record') : c.text });
    }
    return out;
  }

  // Review closes a record for good: an accepted one, or one whose tag has been retired.
  const assertOpen = (record) => {
    if (record.status === 'accepted' || (record.tag && record.retired.includes(record.tag.nonce))) {
      throw new UserError('This record is closed.');
    }
  };

  const stuck = (record) => record.status === 'checking' && instant(now()) - instant(record.checkingAt) > STUCK_AFTER_MS;

  const checkRunning = (record) => record.status === 'checking' && !stuck(record);

  const handlers = {
    async load({ context }) {
      const found = await mine(context).catch((error) => {
        if (error instanceof OffError) return {};
        throw error;
      });
      const { id, key, accountId, request, stored } = found;
      if (!stored) return { requestKey: context.extension.request.key, state: 'none' };
      const record = stored.body;
      const gap = record.gapId ? await store.get('gap', record.gapId) : null;
      const checks = record.status === 'checking' ? [] : await redact(record.result?.checks ?? [], accountId, key);
      const locked = accepted(record);
      const named = record.people.some((p) => p.id === accountId);
      const editable = named && record.status !== 'submitted' && record.status !== 'accepted' && !checkRunning(record);
      // A draft is a convenience: losing it must not stop the panel.
      const draft = editable ? await kvs.get(draftKey(id, accountId)).catch(() => null) : null;
      return {
        requestKey: key,
        serviceDeskId: request.serviceDeskId,
        state: stuck(record) ? 'open' : record.status,
        named,
        draft: draft ?? {},
        tagPrinted: Boolean(record.tag),
        assetKey: record.assetKey,
        assetName: await nameOf(record),
        coordinator: record.coordinator,
        window: record.window,
        timeZone: record.timeZone,
        limit: limitFor(record, gap),
        // Check texts and decisions can name people and certificates, so only the people on the record get them.
        items: recipeFor(record).map((def) => {
          if (!named) return { id: def.id, kind: def.kind, label: def.label, required: def.required !== false, problems: [] };
          const problems = checks.filter((c) => c.itemId === def.id);
          return {
            ...def,
            required: def.required !== false,
            locked: locked.has(def.id),
            kept: Boolean(record.claims[def.id]) && !problems.some((c) => c.level === 'reject'),
            problems,
          };
        }),
        problems: named ? checks.filter((c) => c.itemId === null) : [],
      };
    },

    // The nonce is made once; reprinting a tag keeps it, so photos already taken stay valid.
    async printTag({ context }) {
      const { key, id, request, stored } = await mine(context);
      if (!stored) throw new UserError('No work pack is open for this request.');
      let record = stored.body;
      assertOpen(record);
      if (!record.tag) {
        record = { ...record, tag: { nonce: newNonce(), printedAt: now() } };
        await store.save('evidence', id, record, stored.version);
      }
      const gap = record.gapId ? await store.get('gap', record.gapId) : null;
      return {
        nonce: record.tag.nonce,
        requestKey: key,
        serviceDeskId: request.serviceDeskId,
        assetKey: record.assetKey,
        assetName: await nameOf(record),
        coordinator: record.coordinator,
        limit: limitFor(record, gap).text,
      };
    },

    // Keeps typed text for this person on this request, in case the phone drops the page. Never evidence:
    // nothing reads it but load, and the person still has to submit.
    async saveDraft({ payload, context }) {
      const { id, accountId, stored } = await mine(context);
      if (!stored?.body.people.some((p) => p.id === accountId)) throw new UserError(REFUSED);
      const record = stored.body;
      assertOpen(record);
      if (record.status === 'submitted' || checkRunning(record)) throw new UserError('Already submitted.');
      const locked = accepted(record);
      const draft = {};
      for (const def of recipeFor(record)) {
        if (locked.has(def.id) || !Object.hasOwn(TYPED, def.kind)) continue;
        const typed = Object.entries(TYPED[def.kind])
          .map(([name, max]) => [name, payload?.draft?.[def.id]?.[name], max])
          .filter(([, v, max]) => typeof v === 'string' && v && v.length <= max);
        if (typed.length) draft[def.id] = Object.fromEntries(typed);
      }
      if (Object.keys(draft).length) await kvs.set(draftKey(id, accountId), draft, { ttl: { unit: 'DAYS', value: 1 } });
      else await kvs.delete(draftKey(id, accountId));
      return { saved: true };
    },

    async grantUpload({ payload, context }) {
      const { id, accountId, stored } = await mine(context);
      if (!stored?.body.people.some((p) => p.id === accountId)) throw new UserError(REFUSED);
      assertOpen(stored.body);
      const record = stored.body;
      // Saving the count while a check runs would make that check's own save fail.
      if (record.status === 'submitted' || checkRunning(record)) {
        throw new UserError('The last submission is still being checked or reviewed.');
      }
      const grants = record.grants ?? 0;
      if (grants >= MAX_UPLOADS) {
        throw new UserError(`This work order has used its ${MAX_UPLOADS} uploads. Ask the reviewer to choose "Allow more uploads" on the work order, then try again.`);
      }
      const file = uploadRequest(payload);
      const objectKey = `evidence/${id}/${randomUUID()}`;
      // The store cannot list its files, so the record remembers each one it allowed.
      await store.save('evidence', id, { ...record, grants: grants + 1, files: [...(record.files ?? []), objectKey],
        // A record from before the list existed may have files that nothing names.
        ...(record.files ? {} : { filesUnlisted: true }) }, stored.version);
      // shortcut: files uploaded but never submitted stay stored; sweep them when storage use matters.
      const options = { ...file, overwrite: false };
      const { url } = await fos.createUploadUrl({ key: objectKey, ...options });
      return { [url]: { key: objectKey, ...options } };
    },

    async submit({ payload, context }) {
      const { id, accountId, stored } = await mine(context);
      if (!stored?.body.people.some((p) => p.id === accountId)) throw new UserError(REFUSED);
      const record = stored.body;
      assertOpen(record);
      if (!record.tag) throw new UserError('Print the tag first.');
      if (record.status === 'submitted') throw new UserError('Already submitted and waiting for review.');
      if (checkRunning(record)) throw new UserError('The last submission is still being checked.');

      const recipe = recipeFor(record);
      const items = payload?.items;
      if (!Array.isArray(items) || !items.length || items.length > recipe.length) throw new UserError('invalid submission');
      const at = now();
      const locked = accepted(record);
      const claims = { ...record.claims };
      const sent = new Set();
      // A file belongs to one item. Naming it for another would let a failed type check delete it.
      // The same item may name it again: a phone that lost the answer sends the file it already uploaded.
      const used = new Map(Object.values(record.claims).filter((c) => c.objectKey).map((c) => [c.objectKey, c.itemId]));
      for (const item of items) {
        const def = recipe.find((r) => r.id === item?.itemId);
        if (!def || sent.has(def.id)) throw new UserError('invalid submission');
        sent.add(def.id);
        if (locked.has(def.id)) throw new UserError(`${def.label} was accepted and is locked.`);
        const claim = { itemId: def.id, receivedAt: at, submittedBy: accountId, ...(clockMoved() ? { demoTime: true } : {}) };
        if (Object.hasOwn(FILE_KINDS, def.kind)) {
          if (typeof item.objectKey !== 'string' || !keyPattern(id).test(item.objectKey) || (used.get(item.objectKey) ?? def.id) !== def.id) {
            throw new UserError(REFUSED);
          }
          used.set(item.objectKey, def.id);
          claim.objectKey = item.objectKey;
        }
        if (def.kind === 'reading') {
          claim.value = text(String(item.value ?? ''), 20, def.label);
          claim.unit = text(item.unit, 20, 'unit');
        } else if (def.kind === 'attestation') {
          Object.assign(claim, { text: text(item.text, 500, def.label), by: accountId, at });
        } else if (def.kind === 'certificate') {
          if (!isDate(item.certificate?.expires)) throw new UserError('certificate expiry date is missing');
          claim.certificate = {
            number: text(item.certificate.number, 64, 'certificate number'),
            issuer: text(item.certificate.issuer, 100, 'certificate issuer'),
            expires: item.certificate.expires,
            personId: personOf(record, accountId),
          };
          // The same number sent again keeps its refusal: the other person's number is erased and cannot be compared.
          const before = record.claims[def.id]?.certificate;
          if (before?.reused && certKey(before.number) === certKey(claim.certificate.number)) claim.certificate.reused = true;
        } else if (def.kind === 'marked-up-drawing') {
          claim.drawingNumber = text(item.drawingNumber, 50, 'drawing number');
          claim.revision = text(item.revision, 20, 'revision');
        }
        claims[def.id] = claim;
      }
      const saved = await store.save('evidence', id, { ...record, claims, submitterId: accountId, status: 'checking', checkingAt: at }, stored.version);
      try {
        await queue.push({ body: { requestKey: id } });
      } catch (error) {
        // No check will run, so the record goes back as it was and the person can send again at once.
        await store.save('evidence', id, record, saved)
          .catch((e) => console.error('evidence put-back failed', e?.name));
        throw error;
      }
      await kvs.delete(draftKey(id, accountId)).catch(() => {}); // it expires in a day anyway
      return { state: 'checking' };
    },
  };

  // Downloads one file at a time and keeps only what was derived from it.
  async function inspect(claim, kind) {
    const meta = await fos.get(claim.objectKey);
    if (!meta) return { problem: 'The file did not arrive. Upload it again.' };
    if (meta.size > MAX_BYTES) {
      await fos.delete(claim.objectKey);
      return { problem: 'The file is too large.' };
    }
    const { url } = await fos.createDownloadUrl(claim.objectKey);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed with ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!FILE_KINDS[kind](bytes)) {
      await fos.delete(claim.objectKey);
      return { problem: kind === 'certificate' ? 'The certificate must be a PDF.' : 'The file must be a JPEG or PNG photo.' };
    }
    const facts = { sha256: Buffer.from(sha256(bytes), 'base64').toString('hex') };
    if (kind !== 'photo-with-tag') return facts;
    try {
      return { ...facts, ...readPhoto(bytes) };
    } catch {
      return { problem: 'The photo could not be read. Take it again.' };
    }
  }

  // What other records have already used. A partial list would let a reuse through, so it fails instead.
  async function seenElsewhere(requestKey) {
    const all = await store.list('evidence');
    if (all.truncated) throw new Error('too many records to check reuse');
    const others = all.items.filter((r) => r.id !== requestKey).map((r) => r.body);
    // A drawing shows no tag, so it counts while its claim stands: not once a check or a reviewer rejected it,
    // or a wrong upload would block the record the drawing belongs to.
    const drawings = others.flatMap((r) => Object.values(r.claims)
      .filter((c) => c.sha256 && recipeFor(r).find((d) => d.id === c.itemId)?.kind === 'marked-up-drawing'
        && !r.result?.checks?.some((x) => x.itemId === c.itemId && x.level === 'reject'))
      .map((c) => ({ recordId: r.recordId, sha256: c.sha256 })));
    return {
      // shortcut: two records checked at the same moment can both miss each other's file.
      photos: [...history, ...drawings, ...others.flatMap((r) => r.seenPhotos.map((p) => ({ recordId: r.recordId, ...p })))],
      certificates: others.flatMap((r) => Object.values(r.claims).filter((c) => c.certificate?.number) // none once its owner's account was closed
        .map((c) => ({
          number: c.certificate.number, personId: personOf(r, c.certificate.personId), assetKey: r.assetKey,
          accepted: r.decisions.some((d) => d.itemId === c.itemId && d.decision === 'accept'),
        }))),
    };
  }

  // Certificates are read as they are now; who is on the record, and with which account, was fixed when it was opened.
  async function peopleNow(record) {
    const catalogue = (await store.get('people', 'main'))?.body.people ?? [];
    return record.people.map((p) => {
      const now = catalogue.find((c) => (p.personId ? c.id === p.personId : c.accountId === p.id));
      return { ...p, certificates: now?.certificates ?? [], removed: !now };
    });
  }

  async function readClaims(record) {
    const recipe = recipeFor(record);
    const claims = {};
    const problems = [];
    for (const [itemId, claim] of Object.entries(record.claims)) {
      const kind = recipe.find((r) => r.id === itemId)?.kind;
      if (claim.objectKey && !claim.sha256) {
        const { problem, ...facts } = await inspect(claim, kind);
        if (problem) {
          problems.push({ code: 'C1', level: 'reject', itemId, text: problem });
          continue;
        }
        claims[itemId] = { ...claim, ...facts };
      } else claims[itemId] = claim;
      const { certificate } = claims[itemId];
      if (certificate) claims[itemId] = { ...claims[itemId], certificate: { ...certificate, personId: personOf(record, certificate.personId) } };
    }
    return { claims, problems };
  }

  async function judge(requestKey, record, { claims, problems }) {
    // Only a check repeated during review finds rejections made on this very revision. They are not a resent file.
    const underReview = record.decisions.filter((d) => d.decision === 'reject' && d.rev === (record.revision ?? 1));
    const result = checkProof({
      recordId: record.recordId,
      assetKey: record.assetKey,
      outcome: record.outcome,
      window: record.window,
      timeZone: record.timeZone,
      tag: { ...record.tag, retired: record.retired },
      submitterId: record.submitterId,
      people: await peopleNow(record),
      // A camera's real time cannot be compared with demo time, so it is left out then.
      items: Object.values(claims).map(({ exifTime, ...c }) => (c.demoTime ? c : { ...c, exifTime })),
      previous: record.decisions.filter((d) => !underReview.includes(d)),
      seen: await seenElsewhere(requestKey),
    }, pack);
    const checks = [...problems, ...result.checks];
    const verdict = checks.some((c) => c.level === 'reject') ? 'reject' : result.verdict;
    // Only a photo showing this record's own tag counts as used here, so a wrong upload
    // does not later block the record the photo belongs to.
    const known = new Set(record.seenPhotos.map((p) => p.sha256));
    const used = Object.values(claims)
      .filter((c) => c.tagNonce && c.tagNonce === record.tag.nonce && !known.has(c.sha256))
      .map((c) => ({ sha256: c.sha256, dhash: c.dhash }));
    const passed = result.canSubmit && verdict !== 'reject';
    // Going back to the sender during review takes the reviewer's rejections along, as a return would.
    const back = passed ? [] : underReview;
    return {
      claims: Object.fromEntries(Object.entries(claims).filter(([id]) => !back.some((d) => d.itemId === id))),
      seenPhotos: [...record.seenPhotos, ...used],
      status: passed ? 'submitted' : 'rejected',
      ...(back.length ? { revision: (record.revision ?? 1) + 1 } : {}),
      result: { verdict, at: now(), checks: [...checks, ...back.map((d) => ({ code: 'R2', level: 'reject', itemId: d.itemId, text: d.message }))] },
    };
  }

  // The async consumer. A failure is recorded so the person can send again.
  async function check(requestKey) {
    if (!isRequestKey(requestKey)) return;
    let stored = await store.get('evidence', requestKey);
    const sentAt = stored?.body.checkingAt;
    let read;
    let readFrom;
    // The work window can change while this runs. Then the same files are judged again on the new window.
    for (let tries = 5; stored?.body.status === 'checking' && stored.body.checkingAt === sentAt; tries--) {
      let outcome;
      try {
        // A claim can be erased meanwhile, and must not come back from the first reading.
        const from = JSON.stringify([stored.body.claims, stored.body.people]);
        if (from !== readFrom) read = await readClaims(stored.body);
        readFrom = from;
        outcome = await judge(requestKey, stored.body, read);
      } catch (error) {
        console.error('evidence check failed', error?.name);
        outcome = {
          status: 'rejected',
          result: { verdict: 'reject', at: now(), checks: [{ code: 'C1', level: 'reject', itemId: null, text: 'The check could not run. Send it again.' }] },
        };
      }
      try {
        await store.save('evidence', requestKey, { ...stored.body, ...outcome }, stored.version);
        return;
      } catch (error) {
        if (!(error instanceof ConflictError) || tries <= 1) throw error;
      }
      stored = await store.get('evidence', requestKey);
    }
  }

  return { handlers, check };
}
