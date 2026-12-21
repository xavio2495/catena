// The photo already "used" for the reuse demonstration: static/portal/src/sample-reused.jpg.
// static/portal/make-sample.js writes that file and prints these hashes.
export const HISTORIC_PHOTO = {
  recordId: 'WO-12 (sample history)',
  sha256: 'ecc3d20c4738a16757833b0c4939c24d8ba52960ea9a20da4560961e52974134',
  dhash: '8189c8cb090f3733',
};

// A real site never compares against the sample: without demo mode there is no history.
export const historyFor = (demoMode) => (demoMode ? [HISTORIC_PHOTO] : []);
