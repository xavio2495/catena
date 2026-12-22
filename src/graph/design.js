// Turns a register drawing into a Teamwork Graph Design object.
// Design status only allows ready_for_development / unknown / none, so revision and
// issued/superseded travel in the display name and description.

// base64url keeps the id valid as a storage key whatever characters the drawing number has.
export const designId = ({ number, revision }) =>
  Buffer.from(JSON.stringify([number.toUpperCase(), revision.toUpperCase()])).toString('base64url');

// The number in upper case.
export const numberOf = (id) => JSON.parse(Buffer.from(id, 'base64url').toString())[0];

// The issued revision of each number in the register, which holds at most one.
export const currentRevisions = (register) =>
  new Map(register.filter((d) => d.status === 'issued').map((d) => [d.number.toUpperCase(), d.revision]));

// Atlassian documents no limit for a description. A drawing that is refused fails the whole publish, so this stays short.
export const MAX_DESCRIPTION = 1000;

// Rovo finds a drawing by the words in here, so the assets are named. The replacing revision comes first: it is never cut.
function describe({ number, revision, status, issuedDate, assetKeys }, replacedBy) {
  const start = [
    `Drawing: ${number}`, `Revision: ${revision}`, `Status: ${status}`, `Issued: ${issuedDate}`,
    ...(status === 'superseded' && replacedBy ? [`Superseded by: Rev ${replacedBy}`] : []), 'Assets: ',
  ].join(' | ');
  const upTo = (n) => start + assetKeys.slice(0, n).join(', ') + (n < assetKeys.length ? ` and ${assetKeys.length - n} more` : '');
  let n = assetKeys.length;
  while (n > 1 && upTo(n).length > MAX_DESCRIPTION) n -= 1;
  return upTo(n);
}

// What the graph takes for one object. The newest links are at the end of the list.
const MAX_LINKS = 500;

// current comes from the whole register, also when only a few drawings are written: every write replaces the text of the last one.
// A set of work orders replaces the one before it. unlinked sends the set even when nobody is left in it.
export function toDesignObject(drawing, { now, current, issueKeys = [], unlinked = false }) {
  const { number, title, revision, status, issuedDate, url } = drawing;
  const issued = `${issuedDate}T00:00:00Z`;
  return {
    // The graph refuses designs in any other version.
    schemaVersion: '2.0',
    id: designId(drawing),
    updateSequenceNumber: now.getTime(),
    displayName: `${number} Rev ${revision} [${status}] ${title}`,
    description: describe(drawing, current.get(number.toUpperCase())),
    url,
    createdAt: issued,
    lastUpdatedAt: issued,
    // The schema requires an owner. It names the register, never a person.
    owners: [{ externalId: 'catena-register' }],
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    ...((issueKeys.length || unlinked) && {
      associations: {
        lastUpdatedAt: now.toISOString(),
        set: [{ associationType: 'issueIdOrKeys', values: issueKeys.slice(-MAX_LINKS) }],
      },
    }),
    'atlassian:design': { liveEmbedUrl: url, status: 'none', type: 'file' },
  };
}
