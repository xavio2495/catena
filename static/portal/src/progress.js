// What the panel says at a glance. No browser calls, so it runs under node --test.
import { siteTimes } from '../../../src/rules/time.js';

export const STEPS = ['Tag', 'Evidence', 'Check', 'Accepted'];

// The step being worked on. Past the last one means everything is done.
export function stepOf({ state, tagPrinted }) {
  if (state === 'accepted') return STEPS.length;
  if (state === 'checking' || state === 'submitted') return 2;
  return tagPrinted ? 1 : 0;
}

function span(ms) {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `${Math.floor(hours / 24)} days`;
  if (hours >= 3 || (hours && minutes % 60 === 0)) return `${hours} h`;
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

export function timeLeft({ start, end }, now) {
  if (now < Date.parse(start)) return `Opens in ${span(Date.parse(start) - now)}`;
  return now < Date.parse(end) ? `${span(Date.parse(end) - now)} left` : 'Window closed';
}

// "2026-12-22, 10:00 to 16:00 (Europe/London)" when it starts and ends on one day.
export function windowText({ start, end }, timeZone) {
  const [from, to] = [siteTimes(start, timeZone), siteTimes(end, timeZone)];
  const zone = ` (${timeZone})`;
  if (!from.endsWith(zone)) return `${from} to ${to}`;
  const clock = from.slice(0, -zone.length);
  return from.slice(0, 10) === to.slice(0, 10) ? `${clock.replace(' ', ', ')} to ${to.slice(11)}` : `${clock} to ${to}`;
}

// The word on a card and its look. New input wins over what was sent before.
export function itemState({ locked, kept, required, problems }, ready) {
  if (locked) return ['Accepted', 'good'];
  if (ready) return ['Ready', 'good'];
  if (problems.some((p) => p.level === 'reject')) return ['Rejected', 'reject'];
  if (kept) return ['Sent', ''];
  return [required ? 'To do' : 'Optional', ''];
}

// Milliseconds before asking again: quick at first, then every ten seconds.
export const nextPoll = (times) => Math.min(10_000, Math.round(2000 * 1.5 ** (times - 1)));
