// Catena's own asset index, used because assets are not read from Jira Assets.
export const ASSET_SOURCE = 'Catena asset index';

const KEY = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/;
export const isAssetKey = (key) => typeof key === 'string' && KEY.test(key);

// Asset keys allow spaces and slashes, store ids do not.
const assetId = (key) => Buffer.from(key.toUpperCase()).toString('base64url');

export async function saveAsset(store, asset) {
  if (!isAssetKey(asset?.key)) throw new TypeError('Invalid asset key');
  const stored = await store.get('asset', assetId(asset.key));
  if (JSON.stringify(stored?.body) === JSON.stringify(asset)) return;
  await store.save('asset', assetId(asset.key), asset, stored?.version ?? 0);
}

// Whether the store holds exactly this asset, not one the site changed.
export async function holdsAsset(store, asset) {
  return JSON.stringify((await store.get('asset', assetId(asset.key)))?.body) === JSON.stringify(asset);
}

// Removes the asset only if it is still exactly this one. Returns whether it did.
export async function removeAsset(store, asset) {
  const stored = await store.get('asset', assetId(asset.key));
  if (!stored || JSON.stringify(stored.body) !== JSON.stringify(asset)) return false;
  await store.remove('asset', assetId(asset.key), stored.version);
  return true;
}

export async function findAsset(store, key) {
  const source = ASSET_SOURCE;
  if (!isAssetKey(key)) return { state: 'none', source, asset: null };
  try {
    const stored = await store.get('asset', assetId(key));
    return { state: stored ? 'found' : 'none', source, asset: stored?.body ?? null };
  } catch (error) {
    console.error('Asset read failed', { name: error.name });
    return { state: 'not-connected', source, asset: null };
  }
}
