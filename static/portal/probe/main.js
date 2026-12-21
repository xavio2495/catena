import { invoke, requestJira, objectStore } from '@forge/bridge';
import { decodeQr, tagNonce } from '../src/decode.js';

const $ = (id) => document.getElementById(id);
// textContent only: nothing from a QR, a file or a server error is ever parsed as HTML.
const show = (id, lines) => { $(id).textContent = lines.join('\n'); };
const errorText = (e) => `${e?.name ?? 'Error'}: ${e?.message ?? e}`;

let photo = null;
let request = null;

function enable() {
  $('upload').disabled = !(photo && request);
  $('attach').disabled = !(photo && request);
  $('check').disabled = !request;
}

async function load() {
  const screenInfo = [`viewport ${innerWidth}×${innerHeight}`, navigator.userAgent];
  show('render', ['Panel rendered. Connecting…', ...screenInfo]);
  try {
    request = await invoke('load');
    show('render', [
      'PASS: panel rendered and resolver answered',
      `request ${request.requestKey}, account type ${request.accountType}, access via ${request.accessPath}`,
      ...screenInfo,
    ]);
  } catch (e) {
    show('render', ['Panel rendered, server call failed', errorText(e), ...screenInfo]);
  }
  enable();
}

async function readPhoto(file) {
  const start = performance.now();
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
  const ms = Math.round(performance.now() - start);
  const size = `image ${bitmap.width}×${bitmap.height} (${((bitmap.width * bitmap.height) / 1e6).toFixed(1)} MP), ${(file.size / 1e6).toFixed(1)} MB, ${file.type || 'no type'}`;
  bitmap.close();

  const nonce = hit && tagNonce(hit.text);
  return [
    nonce ? `PASS: tag ${nonce}` : hit ? `QR read, but it is not a Catena tag: ${hit.text.slice(0, 80)}` : 'Tag not visible, retake',
    `decode ${ms} ms (load, scale and jsQR)`,
    size,
    ...(hit ? [`read at ${hit.width}×${hit.height}`] : []),
  ];
}

$('photo').addEventListener('change', async () => {
  photo = $('photo').files[0] ?? null;
  enable();
  if (!photo) return;
  show('decode', ['Decoding…']);
  try {
    show('decode', await readPhoto(photo));
  } catch (e) {
    show('decode', ['Decode failed', errorText(e)]);
  }
});

$('upload').addEventListener('click', async () => {
  show('uploadResult', ['Uploading…']);
  const start = performance.now();
  try {
    const [result] = await objectStore.upload({ functionKey: 'grantUpload', objects: [photo] });
    if (!result.success) {
      show('uploadResult', ['FAIL', `status ${result.status}`, String(result.error)]);
      return;
    }
    const sent = `PASS: uploaded in ${Math.round(performance.now() - start)} ms`;
    show('uploadResult', [sent, 'Server is reading it back…']);
    const stored = await invoke('verifyUpload', { objectKey: result.key });
    show('uploadResult', [sent, `server read ${stored.bytes} bytes, ${stored.type}`, `SHA-256 ${stored.sha256}`]);
  } catch (e) {
    show('uploadResult', ['FAIL', errorText(e)]);
  }
});

// Runs as the signed-in customer, so the product itself enforces who may attach to what.
async function call(path, options) {
  const res = await requestJira(path, options);
  if (!res.ok) throw new Error(`${options.method} ${path} gave ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

$('attach').addEventListener('click', async () => {
  show('attachResult', ['Attaching…']);
  try {
    const form = new FormData();
    form.append('file', photo, photo.type === 'image/png' ? 'probe.png' : 'probe.jpg');
    const temp = await call(`/rest/servicedeskapi/servicedesk/${encodeURIComponent(request.serviceDeskId)}/attachTemporaryFile`, {
      method: 'POST',
      headers: { 'X-Atlassian-Token': 'no-check', 'X-ExperimentalApi': 'opt-in' },
      body: form,
    });
    await call(`/rest/servicedeskapi/request/${encodeURIComponent(request.requestKey)}/attachment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        temporaryAttachmentIds: temp.temporaryAttachments.map((a) => a.temporaryAttachmentId),
        public: true,
      }),
    });
    show('attachResult', ['Attached. Wait a few seconds, then press "Check what the server saw".']);
  } catch (e) {
    show('attachResult', ['FAIL', errorText(e)]);
  }
});

$('check').addEventListener('click', async () => {
  show('attachResult', ['Checking…']);
  try {
    const r = await invoke('attachmentResult');
    show('attachResult', r
      ? [
          r.bytes ? 'PASS: trigger fired and the app read the bytes' : 'Trigger fired, bytes not read',
          `attachment ${r.attachmentId} at ${r.at}`,
          r.bytes ? `${r.bytes} bytes, ${r.type}, SHA-256 ${r.sha256}` : r.error ?? `content status ${r.status}`,
        ]
      : ['No trigger result yet for your uploads on this request.']);
  } catch (e) {
    show('attachResult', ['FAIL', errorText(e)]);
  }
});

load();
