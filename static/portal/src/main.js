import { invoke, view, objectStore } from '@forge/bridge';
import { NO_TAG, plainNumber } from '../../../src/rules/proof.js';
import { siteTimes } from '../../../src/rules/time.js';
import { SAMPLE_CERTIFICATE } from '../../../src/demo/people.js';
import { planPhoto } from './photo.js';
import { STEPS, itemState, nextPoll, stepOf, timeLeft, windowText } from './progress.js';

const $ = (id) => document.getElementById(id);
// Text only: nothing from a record, a file or a server error is ever parsed as HTML.
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

let data = null;
let fields = []; // one per item that can be sent now: { def, ready(), wrong(), payload(), file(), typed, badge }
let demo = { demoMode: false, offsetMs: 0 };
let timer = null;
let polls = 0;
let sending = false;
let draftTimer = null;
let draftSaved = '{}';
let savingDraft = Promise.resolve();

// Big parts are fetched when first needed, so the panel itself opens fast.
const part = (fetchIt) => fetchIt().catch(() => { throw new Error('part of this page did not load. Check the connection and try again'); });
const tagReader = () => part(() => import('./decode.js'));

// Screen readers read a status again whenever it is written, so the same words are not written twice.
const say = (text) => { if ($('status').textContent !== text) $('status').textContent = text; };
const NAMES = { 'photo-with-tag': 'photo', reading: 'reading', certificate: 'certificate', 'marked-up-drawing': 'drawing', attestation: 'statement' };
const nameOf = (def) => NAMES[def.kind] ?? def.label;
const EDITABLE = ['open', 'rejected', 'returned'];

function showTime() {
  $('time').textContent = data.state === 'accepted' ? '' : timeLeft(data.window, Date.now() + demo.offsetMs);
}

// Decodes the photo once: reads the tag, draws the preview and makes the file to send. A 48 MP photo never
// reaches a canvas at full size, which phones cannot hold. Decoding applies the camera's rotation.
async function preparePhoto(file, { decodeQr, tagNonce }) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const plan = planPhoto({
      head: new Uint8Array(await file.slice(0, 8).arrayBuffer()), bytes: file.size, width: bitmap.width, height: bitmap.height,
    });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const draw = (scale) => {
      canvas.width = Math.round(plan.width * scale);
      canvas.height = Math.round(plan.height * scale);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    };
    const longEdge = Math.max(plan.width, plan.height);
    const hit = decodeQr(longEdge, (edge) => {
      draw(edge / longEdge);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    });
    const nonce = hit && tagNonce(hit.text);
    const preview = el('canvas', { width: 128, height: 128 });
    const side = Math.min(bitmap.width, bitmap.height);
    preview.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 128, 128);
    preview.setAttribute('aria-hidden', 'true');
    if (plan.keep) return { file, nonce, preview };
    // shortcut: this drops the camera's EXIF time, which can only ever raise a flag.
    draw(1);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) throw new Error('the photo could not be resized');
    return { file: blob, nonce, preview };
  } finally {
    bitmap.close();
    canvas.width = 0; // gives the memory back at once on iPhones
  }
}

// A file input that looks like a button; the label is the button.
function filePicker(text, accept, capture) {
  const input = el('input', { type: 'file', accept, className: 'quiet' });
  if (capture) input.setAttribute('capture', 'environment');
  const words = el('span', {}, text);
  return { input, words, button: el('label', { className: 'button' }, words, input) };
}

const labelled = (text, input) => el('label', {}, text, input);

// Demo only. Closes itself after a choice.
function samples(choices, use) {
  const box = el('details', { className: 'samples' }, el('summary', {}, 'Use a sample'));
  for (const [kind, label] of choices) {
    const button = el('button', { type: 'button' }, label);
    button.addEventListener('click', () => { box.open = false; use(kind); });
    box.append(button);
  }
  return box;
}

// Stand-ins for a site photo.
async function samplePhoto(kind) {
  if (kind === 'reused') {
    const { default: url } = await part(() => import('./sample-reused.jpg?inline'));
    const bytes = Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
    return new File([bytes], 'sample-reused.jpg', { type: 'image/jpeg' });
  }
  const { samplePixels } = await part(() => import('./sample.js'));
  const nonce = kind === 'good' ? (await invoke('printTag')).nonce : '0000000000';
  const image = samplePixels(crypto.getRandomValues(new Uint32Array(1))[0], 1600, 1200, nonce);
  const canvas = el('canvas', { width: image.width, height: image.height });
  canvas.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return new File([blob], `sample-${kind}.jpg`, { type: 'image/jpeg' });
}

function photoField(box) {
  const { input, words, button } = filePicker('Take photo', 'image/*', true);
  const note = el('output');
  const chosenLine = el('div', { className: 'chosen' }, note);
  let ok = false;
  let chosen = null;
  const use = async (file, simulated = false) => {
    ok = false;
    chosen = file ?? null;
    chosenLine.querySelector('canvas')?.remove();
    note.className = '';
    note.textContent = file ? 'Looking for the tag' : '';
    update();
    if (!file) return;
    const fail = (text) => { note.className = 'reject'; note.textContent = text; };
    let ready;
    try {
      const reader = await tagReader();
      if (chosen !== file) return; // another photo was taken meanwhile
      try {
        ready = await preparePhoto(file, reader);
      } catch {
        if (chosen === file) fail('This photo could not be read. Set the camera to JPEG ("Most Compatible" on iPhone) and take it again.');
        return;
      }
    } catch (e) {
      if (chosen === file) fail(`Photo not checked: ${e.message}.`);
      return;
    }
    if (chosen !== file) return;
    chosen = ready.file;
    ok = Boolean(ready.nonce);
    chosenLine.prepend(ready.preview);
    words.textContent = ok ? 'Replace photo' : 'Take it again';
    if (ok) note.textContent = 'Tag found';
    else fail(NO_TAG);
    if (simulated) note.textContent = `Simulated photo. ${note.textContent}`;
    update();
  };
  input.addEventListener('change', () => use(input.files[0]));
  box.append(chosenLine, button);
  if (demo.demoMode) {
    box.append(samples([['good', 'Good photo'], ['reused', 'Reused photo'], ['wrong', 'Wrong tag']], async (kind) => {
      note.className = '';
      note.textContent = 'Making the sample';
      try {
        await use(await samplePhoto(kind), true);
      } catch (e) {
        note.textContent = `No sample: ${e.message}.`;
      }
    }));
  }
  return { ready: () => ok, file: () => chosen, payload: () => ({}) };
}

function documentField(def, box) {
  const isCert = def.kind === 'certificate';
  const { input: file, words, button } = filePicker(isCert ? 'Choose certificate (PDF)' : 'Choose drawing', isCert ? 'application/pdf' : 'application/pdf,image/jpeg,image/png');
  const note = el('output');
  const text = (maxLength) => el('input', { type: 'text', maxLength });
  const typed = isCert
    ? { number: text(64), issuer: text(100), expires: el('input', { type: 'date' }) }
    : { drawingNumber: text(50), revision: text(20) };
  const labels = { number: 'Number', issuer: 'Issuer', expires: 'Expiry date', drawingNumber: 'Drawing number', revision: 'Revision' };
  let chosen = null;
  const use = (picked, simulated = false) => {
    chosen = picked ?? null;
    note.textContent = chosen ? `${simulated ? 'Simulated: ' : ''}${chosen.name}` : '';
    words.textContent = `${chosen ? 'Replace' : 'Choose'} ${isCert ? 'certificate (PDF)' : 'drawing'}`;
    update();
  };
  file.addEventListener('change', () => use(file.files[0]));
  box.append(note, button);
  for (const [name, input] of Object.entries(typed)) box.append(labelled(labels[name], input));
  if (isCert && demo.demoMode) {
    box.append(samples([['certificate', 'Sample certificate']], async () => {
      try {
        const { textPdf } = await part(() => import('./tagPdf.js'));
        const { type, holder, ...values } = SAMPLE_CERTIFICATE;
        const lines = ['SAMPLE certificate, for the demo only', `Holder: ${holder}`, `Type: ${type}`, `Number: ${values.number}`,
          `Issuer: ${values.issuer}`, `Expires: ${values.expires}`, `Made: ${new Date().toISOString()}`];
        for (const [name, input] of Object.entries(typed)) input.value = values[name];
        use(new File([textPdf(lines)], 'sample-certificate.pdf', { type: 'application/pdf' }), true);
      } catch (e) {
        note.textContent = `No sample: ${e.message}.`;
      }
    }));
  }
  let prepared = null; // a drawing photographed on the phone is fitted once, like the tag photo
  return {
    typed,
    ready: () => Boolean(chosen) && Object.values(typed).every((i) => i.value.trim() !== ''),
    file: async () => {
      if (chosen.type === 'application/pdf') return chosen;
      if (prepared?.source !== chosen) prepared = { source: chosen, file: (await preparePhoto(chosen, await tagReader())).file };
      return prepared.file;
    },
    payload: () => {
      const values = Object.fromEntries(Object.entries(typed).map(([k, i]) => [k, i.value.trim()]));
      return isCert ? { certificate: values } : values;
    },
  };
}

// Builds the inputs for one item and says when it is complete.
function fieldFor(def, box) {
  if (def.kind === 'photo-with-tag') return photoField(box);
  if (def.kind === 'reading') {
    const input = el('input', { type: 'number', step: 'any', inputMode: 'decimal' });
    const wrong = () => {
      const n = plainNumber(input.value);
      return input.value.trim() !== '' && !(n >= def.min && n <= def.max);
    };
    // Seen on the card's badge; this says the same to a screen reader.
    const note = el('output', { className: 'quiet' });
    input.addEventListener('input', () => { note.textContent = wrong() ? `Outside ${def.min} to ${def.max} ${def.unit}` : ''; });
    box.append(labelled(`Reading in ${def.unit} (${def.min} to ${def.max})`, input), note);
    return { typed: { value: input }, wrong, ready: () => input.value.trim() !== '', payload: () => ({ value: input.value.trim(), unit: def.unit }) };
  }
  if (def.kind === 'attestation') {
    const input = el('textarea', { maxLength: 500, rows: 2 });
    box.append(labelled('Statement, kept with your name and the time', input));
    return { typed: { text: input }, ready: () => input.value.trim() !== '', payload: () => ({ text: input.value.trim() }) };
  }
  return documentField(def, box);
}

// The word and colour on each card, and what Submit is still waiting for.
function update() {
  for (const f of fields) {
    const [word, look] = f.wrong?.() ? ['Out of range', 'reject'] : itemState(f.def, f.ready());
    f.badge.textContent = word;
    f.badge.className = `state ${look}`;
    // They are about what was sent before, not about what is chosen now.
    for (const problem of f.problems) problem.hidden = f.ready();
  }
  const missing = fields.filter((f) => !f.ready() && !f.def.kept && f.def.required).map((f) => nameOf(f.def));
  const filled = fields.some((f) => f.ready());
  $('submit').disabled = sending || missing.length > 0 || !filled;
  $('needed').textContent = sending ? '' : missing.length ? `Still needed: ${missing.join(', ')}` : filled ? '' : 'Replace an item to send it again';
}

const typedNow = () => Object.fromEntries(fields.filter((f) => f.typed)
  .map((f) => [f.def.id, Object.fromEntries(Object.entries(f.typed).map(([name, input]) => [name, input.value]).filter(([, v]) => v))])
  .filter(([, typed]) => Object.keys(typed).length));

// Phones may drop the page while the camera is open, so typed text is kept on the server for this person.
// Not in the browser: a phone passed around a crew would show it to the next person.
function saveDraft() {
  clearTimeout(draftTimer);
  const draft = typedNow();
  const now = JSON.stringify(draft);
  if (sending || now === draftSaved) return;
  draftSaved = now;
  savingDraft = savingDraft.then(() => invoke('saveDraft', { draft })).catch(() => { draftSaved = null; });
}

function restoreDraft() {
  let restored = false;
  for (const { def, typed, open } of fields) {
    for (const [name, input] of Object.entries(typed ?? {})) {
      const kept = data.draft?.[def.id]?.[name];
      if (typeof kept !== 'string') continue;
      input.value = kept;
      input.dispatchEvent(new Event('input'));
      open?.();
      restored = true;
    }
  }
  draftSaved = JSON.stringify(typedNow());
  return restored;
}

function fact(term, text) {
  if (text) $('facts').append(el('dt', {}, term), el('dd', {}, text));
}

const lines = (problems) => {
  const rejected = problems.filter((p) => p.level === 'reject');
  // A flag is for the reviewer and stops nobody, so it only shows when nothing was rejected.
  return (rejected.length ? rejected : problems).map((p) => el('p', { className: p.level === 'reject' ? 'reject' : 'note' }, siteTimes(p.text[0].toUpperCase() + p.text.slice(1), data.timeZone)));
};

function statusText() {
  const back = data.items.filter((i) => i.problems.some((p) => p.level === 'reject')).length;
  const count = back === 1 ? '1 item' : `${back} items`;
  if (data.state === 'checking') return 'Checking your evidence';
  if (data.state === 'submitted') return 'With the reviewer';
  if (data.state === 'accepted') return 'Accepted';
  if (!data.named) return data.state === 'open' ? 'Only the people named on this work order can send evidence' : 'Some evidence was not accepted. The people named on this work order can see why.';
  if (data.state === 'returned') return `The reviewer sent ${count} back`;
  if (data.state === 'rejected') return back ? `${count} not accepted` : 'Not accepted';
  if (data.tagPrinted) return '';
  return demo.demoMode ? 'No printer? Download the tag, then use a sample photo.' : 'Print the tag and hang it on the asset';
}

function showSteps() {
  const now = stepOf(data);
  $('steps').replaceChildren(...STEPS.map((name, i) => {
    const done = i < now;
    const step = el('li', { className: done ? 'done' : i === now ? 'now' : '' }, el('b', {}, done ? '\u2713' : String(i + 1)), el('span', {}, name));
    step.firstChild.setAttribute('aria-hidden', 'true');
    if (done) step.append(el('span', { className: 'quiet' }, ', done'));
    if (i === now) step.setAttribute('aria-current', 'step');
    return step;
  }));
}

// The one main button is "Print tag" until the tag exists, for the people who send evidence. After that,
// printing again sits in the details.
function showPrinting() {
  $('printing').hidden = data.state === 'accepted';
  $('print').textContent = data.tagPrinted ? 'Print the tag again' : 'Print tag';
  $('print').className = data.tagPrinted || !data.named ? '' : 'main';
  $(data.tagPrinted ? 'more' : 'first').append($('printing'));
}

function itemBox(def, i, canSend) {
  const badge = el('span', { className: 'state' });
  const title = el('span', {}, def.label);
  const problems = lines(def.problems);
  if (!canSend || def.locked) {
    [badge.textContent, badge.className] = itemState(def, false).map((v, n) => (n ? `state ${v}` : v));
    // Nothing is due yet, so before the tag the items are only named.
    if (!data.tagPrinted || !data.named || (!def.locked && !def.kept && !problems.length)) badge.textContent = def.locked ? badge.textContent : '';
    return el('div', { className: 'row' }, el('div', { className: 'line' }, title, badge), ...problems);
  }
  const line = el('span', { className: 'line' }, title, badge);
  const card = el('fieldset', {}, el('legend', {}, line), ...problems);
  const body = el('div', { id: `body-${i}` });
  const field = { def, badge, problems, ...fieldFor(def, body) };
  fields.push(field);
  if (def.kept) {
    body.hidden = true;
    // One line until the person wants to send it again.
    const replace = el('button', { type: 'button', ariaLabel: `Replace ${nameOf(def)}` }, 'Replace');
    if (!problems.length) card.className = 'sent';
    field.open = () => { body.hidden = false; card.className = ''; replace.remove(); };
    replace.addEventListener('click', () => { field.open(); body.querySelector('input, textarea').focus(); });
    line.append(replace);
  }
  card.append(body);
  // A screen reader reads the earlier rejection and the live notes along with each field.
  const about = [...card.querySelectorAll('p, output')].map((node, n) => (node.id = `about-${i}-${n}`)).join(' ');
  if (about) for (const input of card.querySelectorAll('input, textarea')) input.setAttribute('aria-describedby', about);
  return card;
}

function render() {
  $('skeleton').hidden = true;
  if (data.state === 'none') return say('No work pack is open for this request');
  $('header').hidden = $('more').hidden = false;
  $('asset').textContent = data.assetName || data.assetKey;
  showTime();
  clearInterval(timer);
  timer = setInterval(showTime, 30_000);
  showSteps();
  showPrinting();
  $('problems').replaceChildren(...lines(data.problems));

  $('facts').replaceChildren();
  if (data.assetName !== data.assetKey) fact('Asset', data.assetKey);
  fact('Coordinator', data.coordinator);
  fact('Window', windowText(data.window, data.timeZone));
  const { text: limit, dueAt } = data.limit;
  fact('Limit', siteTimes(dueAt && !limit?.includes(dueAt) ? [limit, `due ${dueAt}`].filter(Boolean).join(', ') : limit, data.timeZone));

  const canSend = data.named && data.tagPrinted && EDITABLE.includes(data.state);
  fields = [];
  $('items').replaceChildren(...data.items.map((def, i) => itemBox(def, i, canSend)));
  $('send').hidden = !canSend;
  $('sendMessage').textContent = canSend && restoreDraft() ? 'Your typed text is back. Choose photos and files again.' : '';
  say(statusText());
  update();
}

function showDemo() {
  $('demo').hidden = !demo.demoMode;
  $('demo').textContent = demo.demoTime ? `Demo clock: ${siteTimes(demo.demoTime, data?.timeZone)}` : 'Demo mode';
}

async function load() {
  clearTimeout(load.timer);
  $('retry').hidden = true;
  try {
    const { demo: status, ...next } = await invoke('load');
    const waiting = data?.state === 'checking' && next.state === 'checking';
    demo = status ?? demo;
    data = next;
    // Nothing on the page changes while a check runs.
    if (!waiting) render();
  } catch (e) {
    $('skeleton').hidden = true;
    say(`Could not load: ${e.message}`);
    $('retry').hidden = data?.state === 'checking';
  }
  showDemo();
  polls = data?.state === 'checking' ? polls + 1 : 0;
  // Keeps asking through a lost connection, so the result still appears. A hidden page waits until it is seen.
  if (polls && !document.hidden) load.timer = setTimeout(load, nextPoll(polls));
}

async function printTag() {
  const size = $('size').value;
  const first = !data.tagPrinted;
  $('print').disabled = true;
  $('tagMessage').textContent = 'Making the tag';
  try {
    const { tagPdf } = await part(() => import('./tagPdf.js'));
    const tag = await invoke('printTag');
    const { siteUrl } = await view.getContext();
    const url = `${siteUrl}/servicedesk/customer/portal/${tag.serviceDeskId}/${tag.requestKey}?tag=${tag.nonce}`;
    const asset = tag.assetName && tag.assetName !== tag.assetKey ? `${tag.assetName} (${tag.assetKey})` : tag.assetKey;
    const pdf = tagPdf(url, [asset, `Work order ${tag.requestKey}`, siteTimes(tag.limit, data.timeZone), `Coordinator: ${tag.coordinator}`], size);
    const href = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    el('a', { href, download: `tag-${tag.requestKey}-${size}.pdf` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
    // Only the first tag changes the page. Drawing it again would drop what was already chosen.
    if (first) {
      data.tagPrinted = true;
      render();
      $('asset').focus();
    }
    $('tagMessage').textContent = 'Tag downloaded. Print it and hang it on the asset.';
  } catch (e) {
    $('tagMessage').textContent = `No tag: ${e.message}`;
  } finally {
    $('print').disabled = false;
  }
}

// Files that already arrived, so trying again on a bad connection does not send them twice.
const arrived = new WeakMap();

// The one place a file leaves the phone. Change this to change the upload path.
async function sendFile(file) {
  if (!arrived.has(file)) {
    const [result] = await objectStore.upload({ functionKey: 'grantUpload', objects: [file] });
    if (!result?.success) throw new Error(`upload failed: ${result?.error ?? 'no result'}`);
    arrived.set(file, result.key);
  }
  return arrived.get(file);
}

// While sending, nothing can be edited or sent a second time.
function setSending(on) {
  sending = on;
  clearTimeout(draftTimer);
  for (const box of $('items').children) if (box.tagName === 'FIELDSET') box.disabled = on;
  update();
}

$('form').addEventListener('input', () => {
  update();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 1500);
});
// Save at once before the camera or another app takes over.
$('form').addEventListener('click', (event) => { if (event.target.type === 'file') saveDraft(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveDraft();
  else if (data?.state === 'checking') load();
});
$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (sending || $('submit').disabled) return;
  const note = $('sendMessage');
  const ready = fields.filter((f) => f.ready());
  setSending(true);
  try {
    const items = [];
    for (const field of ready) {
      const item = { itemId: field.def.id, ...field.payload() };
      if (field.file) {
        note.textContent = `Sending the ${nameOf(field.def)}. Keep this page open.`;
        item.objectKey = await sendFile(await field.file());
      }
      items.push(item);
    }
    note.textContent = 'Sending';
    await savingDraft; // a late draft must not outlive the submission
    await invoke('submit', { items });
    note.textContent = '';
    $('tagMessage').textContent = '';
    await load();
  } catch (e) {
    note.textContent = `Not sent: ${e.message}. Nothing is lost, so you can try again.`;
    // The answer may have been lost after the server took it, so look before asking for a second send.
    const latest = await invoke('load').catch(() => null);
    if (['checking', 'submitted'].includes(latest?.state)) await load();
  } finally {
    setSending(false);
    // Locking the form drops the keyboard focus. Put it where the person can carry on.
    ($('submit').disabled || $('send').hidden ? $('status') : $('submit')).focus();
  }
});

$('print').addEventListener('click', printTag);
$('retry').addEventListener('click', load);
// Loads the host's design tokens; without them the stylesheet's own colours are used.
view.theme.enable().catch(() => {});
// The tag reader is large, so it follows the first screen and is ready before the first photo.
load().then(() => setTimeout(() => tagReader().catch(() => {}), 500));
