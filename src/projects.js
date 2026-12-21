// The projects a Jira administrator has turned Catena on for. A new install has none, and nothing works until one is on.
export const OFF = 'Catena is off in this space.';

const read = async (store) => {
  const found = await store.get('projects', 'main');
  return { version: found?.version ?? 0, items: found?.body.items ?? [] };
};

// Each is { id, key, name, by, at }. The key and name are the ones it had when it was turned on.
export const listProjects = async (store) => (await read(store)).items;
export const enabledIds = async (store) => new Set((await listProjects(store)).map((p) => p.id));

// The caller must first check that this person may administer Jira.
export async function turnOn(store, { id, key, name }, { by, at }) {
  const { version, items } = await read(store);
  if (!items.some((p) => p.id === id)) await store.save('projects', 'main', { items: [...items, { id, key, name, by, at }] }, version);
}

// The same. Nothing is deleted: turning the project on again brings everything back.
export async function turnOff(store, id) {
  const { version, items } = await read(store);
  if (items.some((p) => p.id === id)) await store.save('projects', 'main', { items: items.filter((p) => p.id !== id) }, version);
}

// Asked of Jira each time, because a work order can move to another project.
export async function issueFacts(client, route, issueId) {
  const res = await client.requestJira(route`/rest/api/3/issue/${issueId}?fields=project,reporter`);
  const { project, reporter } = (res.ok && (await res.json()).fields) || {};
  const { id, key, name } = project ?? {};
  if (!/^\d+$/.test(id ?? '')) throw new Error(`The project of a work order could not be read (status ${res.status})`);
  return { project: { id, key, name }, requester: reporter?.accountId ?? null };
}

export const projectOf = async (...args) => (await issueFacts(...args)).project;
