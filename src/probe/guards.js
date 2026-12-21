// Trust-boundary checks for the probe page.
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

// The workflow validator refuses unless it can read a snapshot that allows the move.
export async function validatorVerdict(readSnapshot) {
  try {
    const snapshot = await readSnapshot();
    if (snapshot?.allow === true) return { result: true };
    return {
      result: false,
      errorMessage: snapshot
        ? 'Catena probe: app storage was read and the snapshot blocks this transition'
        : 'Catena probe: app storage was read, there is no snapshot',
    };
  } catch (error) {
    console.error('Validator storage read failed', { name: error.name });
    return { result: false, errorMessage: 'Catena probe: app storage could not be read' };
  }
}
