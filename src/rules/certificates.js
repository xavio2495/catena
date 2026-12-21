import { words } from './label.js';
import { isDate, localDate } from './time.js';

// Shown to someone who may look at a work order but not edit it, instead of a person's certificate details.
export const HIDDEN_PROBLEM = 'A certificate problem. Someone who can edit this work order can see the details.';

export const certKey = (n) => String(n ?? '').replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();

// Why a certificate does not cover the whole window, or null if it does.
export function coverProblem(cert, start, end, timeZone) {
  if (!certKey(cert.number)) return 'has no certificate number';
  if (!isDate(cert.expires)) return `certificate ${cert.number} has no valid expiry date`;
  if (!(cert.expires >= localDate(end, timeZone))) return `certificate ${cert.number} expires ${cert.expires}, before the window ends`;
  if (cert.validFrom != null && !(isDate(cert.validFrom) && cert.validFrom <= localDate(start, timeZone))) {
    return `certificate ${cert.number} is not yet valid when the window starts (valid from ${cert.validFrom})`;
  }
  return null;
}

// Every certificate type the person's role needs must be covered by at least one certificate.
export function personProblems(person, pack, start, end, timeZone) {
  const role = pack.roles.find((r) => r.role === person.role);
  const needed = role?.certificates?.length ? role.certificates : [null];
  const problems = [];
  for (const type of needed) {
    const held = (person.certificates ?? []).filter((c) => type === null || c.type === type);
    const found = held.map((c) => coverProblem(c, start, end, timeZone));
    if (!held.length) problems.push(type ? `has no ${words(type)} certificate` : 'has no certificate');
    else if (!found.includes(null)) problems.push(...found);
  }
  return problems;
}
