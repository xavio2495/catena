import { randomUUID } from 'node:crypto';
import { uploadRequest } from '../portal/checks.js';

// A drawing PDF is too large for a call, so it waits in the file store until it is read, then goes.
export function createDrawingFiles({ fos, fetch }) {
  return {
    async grant({ allObjectMetadata }) {
      const key = `drawing-pdf/${randomUUID()}`;
      const file = { ...uploadRequest({ allObjectMetadata }), overwrite: false };
      // One that is never read goes by itself after an hour.
      const { url } = await fos.createUploadUrl({ key, ...file, ttlSeconds: 3600 });
      return { [url]: { key, ...file } };
    },

    async take(key) {
      if (!(await fos.get(key))) return null;
      try {
        const res = await fetch((await fos.createDownloadUrl(key)).url);
        if (!res.ok) throw new Error(`download failed with ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
      } finally {
        await fos.delete(key).catch((error) => console.error('Drawing file not deleted', { name: error.name }));
      }
    },
  };
}
