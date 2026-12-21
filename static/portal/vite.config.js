// Forge serves the bundle from a sub-path, so asset URLs must be relative.
// The default build is the evidence panel; "--mode probe" builds the phone probe.
export default ({ mode }) => ({
  base: './',
  ...(mode === 'probe' ? { root: 'probe', build: { outDir: '../build-probe', emptyOutDir: true } } : { build: { outDir: 'build' } }),
});
