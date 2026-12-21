// The register and the graph both need an https address, so a demo drawing gets one on the Jira site it was loaded into.
// atSite puts the site's address in place of this reserved name, which can never exist.
const NOWHERE = 'https://demo.invalid';
export const atSite = (csv, siteUrl) => csv.replaceAll(NOWHERE, siteUrl);

// Which demo drawing an address stands for, or null for a real drawing. The second form is from earlier versions.
export function demoId(url) {
  if (!URL.canParse(url ?? '')) return null;
  const { origin, pathname, searchParams } = new URL(url);
  if (origin === 'https://example.com' && pathname.startsWith('/drawings/')) return pathname.slice('/drawings/'.length);
  return searchParams.get('catenaDemoDrawing');
}

const HEADER = 'number,title,revision,status,issued date,url,asset keys';
const row = (number, title, revision, issued, assets) =>
  `${number},"${title}",${revision},issued,${issued},${NOWHERE}/?catenaDemoDrawing=${number}-${revision},${assets}`;

export const DEMO_REGISTER = [
  HEADER,
  row('FP-101', 'Fire pump room, piping plan', 'B', '2025-03-10', 'FP-1'),
  row('FP-102', 'Fire pump room, sections', 'A', '2024-11-04', 'FP-1'),
  row('FP-105', 'Sprinkler riser diagram', 'B', '2025-06-18', 'CV-1;CV-2;CV-3;CV-4;CV-5;CV-6'),
  row('FP-201', 'Level 2 sprinkler plan, zone 3', 'C', '2025-09-02', 'CV-3'),
  row('FP-202', 'Level 1 sprinkler plan, zone 1', 'B', '2025-02-20', 'CV-1'),
  row('FP-203', 'Level 1 sprinkler plan, zone 2', 'A', '2024-08-15', 'CV-2'),
  row('FP-204', 'Level 3 sprinkler plan, zone 4', 'B', '2025-05-06', 'CV-4'),
  row('FP-205', 'Level 4 sprinkler plan, zone 5', 'A', '2024-08-15', 'CV-5'),
  row('FP-206', 'Level 5 sprinkler plan, zone 6', 'C', '2025-10-21', 'CV-6'),
  row('FP-301', 'Fire alarm interface, flow switches', 'A', '2024-12-01', 'FS-1;FS-2'),
  row('FP-302', 'Hydrant and yard main plan', 'B', '2025-01-14', 'HY-1'),
  row('FP-401', 'Standard sprinkler details', 'A', '2024-06-30', 'STD-1'),
].join('\n');

export const DEMO_REV_D = [HEADER, row('FP-201', 'Level 2 sprinkler plan, zone 3', 'D', '2026-11-16', 'CV-3')].join('\n');

// Rev E closes the as-built item, so its issue date must follow the field change made during the demo.
export const demoRevE = (issuedDate) =>
  [HEADER, row('FP-201', 'Level 2 sprinkler plan, zone 3', 'E', issuedDate, 'CV-3')].join('\n');
