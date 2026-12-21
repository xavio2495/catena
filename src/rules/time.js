// No function here reads the clock or the machine's time zone.
export const HOUR = 3_600_000;

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
}

// Epoch ms, or NaN. A string without an offset is NaN, so callers must treat NaN as a failure.
export function instant(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (v instanceof Date) return v.getTime();
  return typeof v === 'string' && INSTANT.test(v) && isDate(v.slice(0, 10)) ? Date.parse(v) : NaN;
}

export function isTimeZone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch { return false; }
}

function wallClock(ms, timeZone) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, utc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) };
}

export const localDate = (ms, timeZone) => wallClock(ms, timeZone).date;

// A wall-clock time in a zone, given as if it were UTC, turned into the real instant.
export function fromWallClock(utc, timeZone) {
  const offset = (ms) => wallClock(ms, timeZone).utc - ms;
  return utc - offset(utc - offset(utc));
}

// First instant after the given local day.
export const endOfDay = (date, timeZone) => fromWallClock(Date.parse(date) + 24 * HOUR, timeZone);

// Rewrites every instant inside a text as the site's wall clock, with the zone named, for people to read.
export function siteTimes(text, timeZone) {
  const zone = isTimeZone(timeZone) ? timeZone : 'UTC';
  return String(text ?? '').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)/g, (found) => {
    const ms = instant(found);
    if (Number.isNaN(ms)) return found;
    const at = new Date(wallClock(ms, zone).utc).toISOString();
    return `${at.slice(0, 10)} ${at.slice(11, 16)} (${zone})`;
  });
}
