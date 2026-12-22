// Turns a register drawing into a Teamwork Graph Design object.
// Design status only allows ready_for_development / unknown / none, so revision and
// issued/superseded travel in the display name and description.

// base64url keeps the id valid as a storage key whatever characters the drawing number has.
export const designId = ({ number, revision }) =>
  Buffer.from(JSON.stringify([number.toUpperCase(), revision.toUpperCase()])).toString('base64url');

export function toDesignObject(drawing, { now, issueKeys = [] }) {
  const { number, title, revision, status, issuedDate, url } = drawing;
  const issued = `${issuedDate}T00:00:00Z`;
  return {
    // The graph refuses designs in any other version.
    schemaVersion: '2.0',
    id: designId(drawing),
    updateSequenceNumber: now.getTime(),
    displayName: `${number} Rev ${revision} [${status}] ${title}`,
    description: `Drawing: ${number} | Revision: ${revision} | Status: ${status} | Issued: ${issuedDate}`,
    url,
    createdAt: issued,
    lastUpdatedAt: issued,
    // The schema requires an owner. It names the register, never a person.
    owners: [{ externalId: 'catena-register' }],
    permissions: [{ accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] }],
    ...(issueKeys.length && {
      associations: {
        lastUpdatedAt: now.toISOString(),
        set: [{ associationType: 'issueIdOrKeys', values: issueKeys }],
      },
    }),
    'atlassian:design': { liveEmbedUrl: url, status: 'none', type: 'file' },
  };
}
