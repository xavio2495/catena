// What "Fill in demo details" puts in the work order form. The demo assets hold no time zone, so it is UTC.
// The window runs from the start of the current hour on the app clock for 24 hours.
const HOUR = 3_600_000;
const wall = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

export function demoDetails(choices, now) {
  const start = Math.floor(now / HOUR) * HOUR;
  const people = ['technician', 'fire-watch'].map((role) => choices.find((p) => p.role === role)?.id).filter(Boolean);
  return { assetKey: 'CV-3', timeZone: 'UTC', start: wall(start), end: wall(start + 24 * HOUR), people };
}
