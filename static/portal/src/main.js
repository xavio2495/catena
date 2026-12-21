import { invoke, view, objectStore } from '@forge/bridge';
import { decodeQr, tagNonce } from './decode.js';
import { siteTimes } from '../../../src/rules/time.js';
import { SAMPLE_CERTIFICATE } from '../../../src/demo/people.js';
import { tagPdf, textPdf } from './tagPdf.js';
import { samplePixels } from './sample.js';
import reusedSample from './sample-reused.jpg?inline';

const $ = (id) => document.getElementById(id);
// Text only: nothing from a record, a file or a server error is ever parsed as HTML.
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

let data = null;
let fields = []; // one per item still to be sent: { def, ready(), payload(files), file() }
let timer = null;
let demo = { demoMode: false, offsetMs: 0 };

const when = (iso) => siteTimes(iso, data.timeZone);
const span = (ms) => `${Math.floor(ms / 3_600_000)} h ${Math.floor(ms / 60_000) % 60} min`;

function countdown() {
  const now = Date.now() + demo.offsetMs;
  const left = Date.parse(data.window.end) - now;
  const before = Date.parse(data.window.start) - now;
  const text = before > 0 ? `Window opens in ${span(before)}` : left > 0 ? `Window closes in ${span(left)}` : 'The work window has closed';
  $('countdown').textContent = demo.offsetMs ? `${text} (demo time)` : text;
}

async function nonceSeen(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const longEdge = Math.max(bitmap.width, bitmap.height);
  const hit = decodeQr(longEdge, (edge) => {
    canvas.width = Math.round((bitmap.width * edge) / longEdge);
    canvas.height = Math.round((bitmap.height * edge) / longEdge);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  });
  bitmap.close();
  return hit && tagNonce(hit.text);
}

const labelled = (text, input) => el('label', {}, text, input);

function fileInput(accept, capture) {
  const input = el('input', { type: 'file', accept });
  if (capture) input.setAttribute('capture', 'environment');
  return input;
}

// Demo only: stand-ins for a site photo. Each needs this record's tag to exist, so no printer is needed.
async function sampleFile(kind) {
  const tag = await invoke('printTag');
  data.tagPrinted = true;
  $('sendMessage').textContent = '';
  if (kind === 'reused') {
    const bytes = Uint8Array.from(atob(reusedSample.split(',')[1]), (c) => c.charCodeAt(0));
    return new File([bytes], 'sample-reused.jpg', { type: 'image/jpeg' });
  }
  const nonce = kind === 'good' ? tag.nonce : '0000000000';
  const image = samplePixels(crypto.getRandomValues(new Uint32Array(1))[0], 1600, 1200, nonce);
  const canvas = el('canvas', { width: image.width, height: image.height });
  canvas.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return new File([blob], `sample-${kind}.jpg`, { type: 'image/jpeg' });
}

// Builds the inputs for one recipe item and says when it is complete.
function fieldFor(def, box) {
  const value = (input) => input.value.trim();
  if (def.kind === 'photo-with-tag') {
    const input = fileInput('image/*', true);
    const note = el('output');
    let ok = false;
    let chosen = null;
    const use = async (file) => {
      ok = false;
      chosen = file ?? null;
      note.textContent = file ? 'Looking for the tag…' : '';
      update();
      if (!file) return;
      try {
        if (!['image/jpeg', 'image/png'].includes(file.type)) note.textContent = 'Use a JPEG or PNG photo.';
        else {
          ok = Boolean(await nonceSeen(file));
          note.textContent = ok ? 'Tag found.' : 'Tag not visible, retake.';
        }
      } catch {
        note.textContent = 'The photo could not be read, retake.';
      }
      update();
    };
    input.addEventListener('change', () => use(input.files[0]));
    box.append(labelled('Photo with the tag in frame', input), note);
    if (demo.demoMode) {
      for (const [kind, label] of [['good', 'good'], ['reused', 'reused'], ['wrong', 'wrong tag']]) {
        const button = el('button', { type: 'button' }, `Use sample: ${label}`);
        button.addEventListener('click', async () => {
          try {
            await use(await sampleFile(kind));
            note.textContent = `Simulated photo (${label}). ${note.textContent}`;
          } catch (e) {
            note.textContent = `No sample: ${e.message}`;
          }
        });
        box.append(button);
      }
    }
    return { ready: () => ok, file: () => chosen, payload: () => ({}) };
  }
  if (def.kind === 'reading') {
    const input = el('input', { type: 'number', step: 'any', inputMode: 'decimal' });
    const note = el('output');
    input.addEventListener('input', () => {
      const n = Number(input.value);
      note.textContent = value(input) === '' ? '' : n >= def.min && n <= def.max ? 'In range' : 'Outside the range';
    });
    box.append(labelled(`Value in ${def.unit} (allowed ${def.min} to ${def.max})`, input), note);
    return { ready: () => value(input) !== '', payload: () => ({ value: value(input), unit: def.unit }) };
  }
  if (def.kind === 'attestation') {
    const input = el('textarea', { maxLength: 500 });
    box.append(labelled('Type your statement. It is stored with your account and the time.', input));
    return { ready: () => value(input) !== '', payload: () => ({ text: value(input) }) };
  }
  const isCert = def.kind === 'certificate';
  const file = fileInput(isCert ? 'application/pdf' : 'application/pdf,image/jpeg,image/png');
  const parts = isCert
    ? { number: el('input', { type: 'text', maxLength: 64 }), issuer: el('input', { type: 'text', maxLength: 100 }), expires: el('input', { type: 'date' }) }
    : { drawingNumber: el('input', { type: 'text', maxLength: 50 }), revision: el('input', { type: 'text', maxLength: 20 }) };
  const labels = { number: 'Certificate number', issuer: 'Issuer', expires: 'Expiry date', drawingNumber: 'Drawing number', revision: 'Revision' };
  box.append(labelled(isCert ? 'Certificate (PDF)' : 'Marked-up drawing', file));
  for (const [name, input] of Object.entries(parts)) box.append(labelled(labels[name], input));
  let sample = null;
  file.addEventListener('change', () => { sample = null; });
  if (isCert && demo.demoMode) {
    const note = el('output');
    const button = el('button', { type: 'button' }, 'Use sample certificate');
    button.addEventListener('click', () => {
      const { type, holder, ...typed } = SAMPLE_CERTIFICATE;
      const lines = ['SAMPLE certificate, for the demo only', `Holder: ${holder}`, `Type: ${type}`, `Number: ${typed.number}`,
        `Issuer: ${typed.issuer}`, `Expires: ${typed.expires}`, `Made: ${new Date().toISOString()}`];
      file.value = '';
      sample = new File([textPdf(lines)], 'sample-certificate.pdf', { type: 'application/pdf' });
      for (const [name, input] of Object.entries(parts)) input.value = typed[name];
      note.textContent = 'Simulated certificate attached.';
      update();
    });
    file.addEventListener('change', () => { note.textContent = ''; });
    box.append(button, note);
  }
  const chosen = () => sample ?? file.files[0];
  return {
    ready: () => Boolean(chosen()) && Object.values(parts).every((i) => value(i) !== ''),
    file: chosen,
    payload: () => {
      const typed = Object.fromEntries(Object.entries(parts).map(([k, i]) => [k, value(i)]));
      return isCert ? { certificate: typed } : typed;
    },
  };
}

// Submit needs every required item that is neither accepted nor already kept from last time.
function update() {
  const filled = fields.filter((f) => f.ready());
  const complete = fields.every((f) => f.ready() || f.def.kept || !f.def.required);
  $('submit').disabled = !(complete && filled.length && data.tagPrinted);
}

const assetLabel = ({ assetName, assetKey }) => (assetName && assetName !== assetKey ? `${assetName} (${assetKey})` : assetKey);

function fact(term, text) {
  if (text) $('facts').append(el('dt', {}, term), el('dd', {}, text));
}

const STATES = {
  none: 'No work pack is open for this request.',
  open: 'Evidence needed.',
  checking: 'Checking your evidence…',
  submitted: 'Submitted. A reviewer now checks each item.',
  returned: 'A reviewer sent items back. See below and send them again.',
  accepted: 'Accepted and closed.',
  rejected: 'Some evidence was not accepted. See below and send it again.',
};

function render() {
  $('status').textContent = STATES[data.state] ?? data.state;
  $('header').hidden = data.state === 'none';
  $('form').hidden = !(data.named && ['open', 'rejected', 'returned'].includes(data.state));
  if (data.state === 'none') return;

  $('facts').replaceChildren();
  fact('Asset', assetLabel(data));
  fact('Owner', data.coordinator);
  fact('Window', `${when(data.window.start)} to ${when(data.window.end)}`);
  const { text: limit, dueAt } = data.limit;
  fact('Limit', siteTimes(dueAt && !limit?.includes(dueAt) ? [limit, `due ${dueAt}`].filter(Boolean).join(', ') : limit, data.timeZone));
  if (data.problems.length) fact('Problems', siteTimes(data.problems.map((p) => p.text).join(' '), data.timeZone));
  countdown();
  clearInterval(timer);
  timer = setInterval(countdown, 30_000);

  fields = [];
  $('items').replaceChildren(...data.items.map((def) => {
    const box = el('fieldset', {}, el('legend', {}, `${def.label}${def.required ? '' : ' (optional)'}`));
    for (const p of def.problems) box.append(el('p', { className: p.level }, `${p.level === 'reject' ? 'Rejected' : 'Flagged'}: ${siteTimes(p.text, data.timeZone)}`));
    if (def.locked) box.append(el('p', {}, 'Accepted and locked.'));
    else {
      if (def.kept) box.append(el('p', {}, 'Already sent. Add it again only to replace it.'));
      if (data.named && ['open', 'rejected', 'returned'].includes(data.state)) fields.push({ def, ...fieldFor(def, box) });
    }
    return box;
  }));
  // Read-only states still show the checklist.
  if ($('form').hidden) $('header').append($('items'));
  else $('submit').before($('items'));
  $('sendMessage').textContent = data.tagPrinted ? '' : 'Print the tag first.';
  update();
}

async function load() {
  try {
    demo = await invoke('demoStatus');
    $('demo').hidden = !demo.demoMode;
    $('demo').textContent = [
      demo.demoTime ? `Demo mode, demo time ${new Date(demo.demoTime).toLocaleString()}.` : 'Demo mode.',
      'Simulated: sample photos and certificate, and the clock when it has been moved.',
    ].join(' ');
    data = await invoke('load');
    render();
    if (data.state === 'checking') setTimeout(load, 3000);
  } catch (e) {
    $('status').textContent = `Could not load: ${e.message}`;
  }
}

async function printTag(size) {
  $('tagMessage').textContent = 'Making the tag…';
  try {
    const tag = await invoke('printTag');
    const { siteUrl } = await view.getContext();
    const url = `${siteUrl}/servicedesk/customer/portal/${tag.serviceDeskId}/${tag.requestKey}?tag=${tag.nonce}`;
    data.tagPrinted = true;
    $('sendMessage').textContent = '';
    update();
    const pdf = tagPdf(url, [assetLabel(tag), `Work order ${tag.requestKey}`, siteTimes(tag.limit, data.timeZone), `Coordinator: ${tag.coordinator}`], size);
    const href = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    el('a', { href, download: `tag-${tag.requestKey}-${size}.pdf` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
    $('tagMessage').textContent = 'Tag downloaded. Print it and hang it on the asset before taking photos.';
  } catch (e) {
    $('tagMessage').textContent = `Could not make the tag: ${e.message}`;
  }
}

// The server refuses very large photos, so a 24 or 48 MP one is scaled to about 12 MP here.
// shortcut: this drops the camera's EXIF time; the server's time checks do not depend on it.
async function fit(file) {
  if (!file.type.startsWith('image/')) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.sqrt(12_000_000 / (bitmap.width * bitmap.height));
  if (bitmap.width * bitmap.height <= 16_000_000) {
    bitmap.close();
    return file;
  }
  const canvas = el('canvas', { width: Math.floor(bitmap.width * scale), height: Math.floor(bitmap.height * scale) });
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not resize the photo'))), 'image/jpeg', 0.92));
}

// The one place a file leaves the phone. Change this to change the upload path.
async function sendFile(file) {
  const [result] = await objectStore.upload({ functionKey: 'grantUpload', objects: [await fit(file)] });
  if (!result?.success) throw new Error(`upload failed: ${result?.error ?? 'no result'}`);
  return result.key;
}

$('form').addEventListener('input', update);
$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('submit').disabled = true;
  const note = $('sendMessage');
  try {
    const items = [];
    for (const field of fields.filter((f) => f.ready())) {
      const item = { itemId: field.def.id, ...field.payload() };
      if (field.file) {
        note.textContent = `Uploading ${field.def.label}…`;
        item.objectKey = await sendFile(field.file());
      }
      items.push(item);
    }
    note.textContent = 'Sending…';
    await invoke('submit', { items });
    note.textContent = '';
    await load();
  } catch (e) {
    note.textContent = `Not sent: ${e.message}`;
    update();
  }
});

$('print-a6').addEventListener('click', () => printTag('a6'));
$('print-a7').addEventListener('click', () => printTag('a7'));
// Loads the host's design tokens; without them the stylesheet's own colours are used.
view.theme.enable().catch(() => {});
load();
