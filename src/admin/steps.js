export const STEPS = [
  { id: 'drawings', title: 'Drawings' },
  { id: 'graph', title: 'Teamwork Graph' },
  { id: 'procedure', title: 'Procedure page' },
  { id: 'rule', title: 'Workflow rule' },
  { id: 'order', title: 'First work order' },
];

// An overview that answers an action leaves out what the action cannot have changed.
export const merged = (old, next) => ({ ...old, ...next, steps: { ...old?.steps, ...next.steps } });

// The step to work on now, or null when setup is finished.
export const currentStep = (steps) => STEPS.find(({ id }) => (steps[id] ?? 'todo') === 'todo')?.id ?? null;
export const finished = (steps) => STEPS.filter(({ id }) => (steps[id] ?? 'todo') !== 'todo').length;

const MOST = 100;
const has = (value, search) => String(value).toLowerCase().includes(search);

// Drawings that match, issued ones first. The table gets at most 100, and the note says how many it leaves out.
export function visible(drawings, typed) {
  const search = typed.trim().toLowerCase();
  const found = drawings.filter((d) => !search || has(d.number, search) || has(d.title, search));
  const items = found
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'issued' ? -1 : 1) || a.number.localeCompare(b.number, 'en', { numeric: true }) || b.issuedDate.localeCompare(a.issuedDate))
    .slice(0, MOST);
  const note = found.length > MOST ? `Showing ${MOST} of ${found.length}. Search to find the others.` : !found.length && search ? 'No drawing matches.' : null;
  return { items, note };
}
