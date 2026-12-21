// Forge key-value storage in memory. failing holds keys that batchGet cannot read just now.
export function memoryKvs(data = new Map()) {
  const failing = new Set();
  const calls = [];
  const note = (name, answer) => { calls.push(name); return answer; };
  return {
    data, failing, calls,
    get: async (key) => note('get', data.get(key)),
    set: async (key, value) => void note('set', data.set(key, value)),
    delete: async (key) => void note('delete', data.delete(key)),
    batchGet: async (items) => {
      if (!items.length || items.length > 25 || new Set(items.map((i) => i.key)).size !== items.length) throw new Error('Invalid batch');
      const bad = (key) => failing.has(key) || !data.has(key);
      return note('batchGet', {
        successfulKeys: items.filter(({ key }) => !bad(key)).map(({ key }) => ({ key, value: data.get(key) })),
        failedKeys: items.filter(({ key }) => bad(key)).map(({ key }) => ({ key, error: { code: failing.has(key) ? 'INTERNAL' : 'KEY_NOT_FOUND', message: '' } })),
      });
    },
  };
}
