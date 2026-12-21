// The one "now" of the app. Demo mode lets an administrator move it forward to show limits and due
// dates; without demo mode it is the real clock, whatever is stored.
import { AsyncLocalStorage } from 'node:async_hooks';

const KEY = 'demo-clock';
const MAX_HOURS = 24 * 366;
const HOUR = 3_600_000;

export function createClock({ kvs, demoMode, real = Date.now }) {
  // Read once per invocation and kept with it, never in a global: a warm function can serve another site.
  const current = new AsyncLocalStorage();

  async function storedOffset() {
    if (!demoMode) return 0;
    const ms = (await kvs.get(KEY))?.offsetMs;
    return Number.isFinite(ms) && ms > 0 && ms <= MAX_HOURS * HOUR ? ms : 0;
  }

  const offset = () => current.getStore() ?? 0;
  const now = () => new Date(real() + offset());
  const wrap = (fn) => async (...args) => current.run(await storedOffset(), () => fn(...args));

  return {
    now,
    wrap,
    offset,
    // Wraps every function defined on a resolver.
    resolver: (resolver) => ({ define: (name, fn) => resolver.define(name, wrap(fn)) }),
    // What a screen needs to label itself. Call inside wrap().
    status: () => ({ demoMode, offsetMs: offset(), demoTime: offset() ? now().toISOString() : null }),
    // hours is added to the clock; 0 puts it back to real time. The caller checks who may do this.
    async move(hours) {
      if (!demoMode) throw new RangeError('The clock can only be moved in demo mode.');
      if (!Number.isInteger(hours) || hours < 0 || hours > MAX_HOURS) throw new RangeError('Give a whole number of hours.');
      const offsetMs = hours === 0 ? 0 : (await storedOffset()) + hours * HOUR;
      if (offsetMs > MAX_HOURS * HOUR) throw new RangeError('The demo clock cannot go more than a year ahead.');
      await kvs.set(KEY, { offsetMs });
      return { offsetMs, demoTime: offsetMs ? new Date(real() + offsetMs).toISOString() : null };
    },
  };
}
