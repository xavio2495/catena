// Trust-boundary checks for admin resolvers.
export class Refused extends Error {}

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,9}-[1-9]\d{0,8}$/;

export function checkPayload(payload, fields) {
  const given = payload ?? {};
  if (typeof given !== 'object' || Array.isArray(given)) throw new Refused('Invalid request');
  if (Object.keys(given).some((key) => !Object.hasOwn(fields, key))) throw new Refused('Unknown field in request');
  for (const [name, valid] of Object.entries(fields)) {
    if (!valid(given[name])) throw new Refused(`Invalid or missing value: ${name}`);
  }
  return given;
}

export const isIssueKey = (value) => typeof value === 'string' && ISSUE_KEY.test(value);

export async function hasPermission(response, permission) {
  if (!response.ok) return false;
  const body = await response.json();
  return body?.permissions?.[permission]?.havePermission === true;
}
