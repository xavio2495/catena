// Resolver and trigger logic with the Forge clients passed in, so refusals can be tested.
import { randomUUID } from 'node:crypto';
import { MAX_BYTES, imageType, isRequestKey, sha256, uploadRequest } from './checks.js';

const REFUSED = 'not your request';

export function createHandlers({ api, route, fos, kvs, fetch }) {
  const requestPath = (key) => route`/rest/servicedeskapi/request/${key}`;

  // Every resolver starts here. The account comes from the signed Forge context; the request key
  // is only trusted after the product confirms this account may see that request.
  async function authorise(context) {
    const accountId = context?.accountId;
    const key = context?.extension?.request?.key;
    if (!accountId || !isRequestKey(key)) throw new Error(REFUSED);

    let res = await api.asUser().requestJira(requestPath(key));
    let viaApp = false;
    if (res.status === 401) {
      // Unverified portal accounts cannot act as themselves; fall back to "is the reporter".
      res = await api.asApp().requestJira(requestPath(key));
      viaApp = true;
    }
    if (!res.ok) throw new Error(REFUSED);
    const request = await res.json();
    if (viaApp && request.reporter?.accountId !== accountId) throw new Error(REFUSED);
    return { accountId, key, request, viaApp };
  }

  return {
    async load({ context }) {
      const { key, request, viaApp } = await authorise(context);
      return {
        requestKey: key,
        serviceDeskId: request.serviceDeskId,
        accountType: context.accountType,
        accessPath: viaApp ? 'asApp + reporter match' : 'asUser',
      };
    },

    // Called by objectStore.upload() in the browser. The key is ours, scoped to this request.
    async grantUpload({ payload, context }) {
      const { key } = await authorise(context);
      const file = uploadRequest(payload);
      const objectKey = `probe/${key}/${randomUUID()}`;
      const options = { ...file, ttlSeconds: 86400, overwrite: false };
      const { url } = await fos.createUploadUrl({ key: objectKey, ...options });
      return { [url]: { key: objectKey, ...options } };
    },

    // Reads the stored bytes back: the browser's claims about type, size and hash do not count.
    async verifyUpload({ payload, context }) {
      const { key } = await authorise(context);
      const objectKey = payload?.objectKey;
      const prefix = `probe/${key}/`;
      if (typeof objectKey !== 'string' || !objectKey.startsWith(prefix) || !/^[0-9a-f-]{36}$/.test(objectKey.slice(prefix.length))) {
        throw new Error(REFUSED);
      }
      const meta = await fos.get(objectKey);
      if (!meta) throw new Error('nothing stored under that key');
      if (meta.size > MAX_BYTES) {
        await fos.delete(objectKey);
        throw new Error('file too large, deleted');
      }
      const { url } = await fos.createDownloadUrl(objectKey);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`stored, but download failed with ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const type = imageType(bytes);
      if (!type) {
        await fos.delete(objectKey);
        throw new Error('not a JPEG or PNG, deleted');
      }
      return { bytes: bytes.length, type, sha256: sha256(bytes) };
    },

    // What the attachment trigger saw, for this account's own uploads only.
    async attachmentResult({ context }) {
      const { accountId, request } = await authorise(context);
      return (await kvs.get(`att:${request.issueId}:${accountId}`)) ?? null;
    },

    async onAttachment(event) {
      const { id, issueId, size, author } = event?.attachment ?? {};
      if (!/^\d+$/.test(id ?? '') || !/^\d+$/.test(issueId ?? '') || !author?.accountId) return;
      const record = { attachmentId: id, at: new Date().toISOString() };
      if (!(Number(size) <= MAX_BYTES)) {
        record.error = 'too large, not read';
      } else {
        const res = await api.asApp().requestJira(route`/rest/api/3/attachment/content/${id}`);
        record.status = res.status;
        if (res.ok) {
          const bytes = Buffer.from(await res.arrayBuffer());
          record.bytes = bytes.length;
          record.type = imageType(bytes) ?? 'not a JPEG or PNG';
          record.sha256 = sha256(bytes);
        }
      }
      await kvs.set(`att:${issueId}:${author.accountId}`, record);
    },
  };
}
