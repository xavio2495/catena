import { isDate } from '../register/register.js';

const sameDrawing = (a, b) => a.toUpperCase() === b.toUpperCase();

// changedDate is the calendar date at the site; the caller takes accountId from the platform context.
export function openAsBuilt({ drawing, note, changedDate, accountId }, dueDays) {
  const text = typeof note === 'string' ? note.trim() : '';
  if (!drawing?.number || !drawing.revision) return { error: 'Choose the drawing that changed' };
  if (!text || text.length > 1000) return { error: 'Describe the change in 1 to 1000 characters' };
  if (!isDate(changedDate)) return { error: 'The date of the change is missing or invalid' };
  if (!accountId) return { error: 'The person recording the change is unknown' };
  if (!Number.isInteger(dueDays) || dueDays < 1 || dueDays > 3650) {
    return { error: 'The pack definition has no valid as-built due period' };
  }
  const due = new Date(`${changedDate}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + dueDays);
  return {
    item: {
      title: `As-built owed: ${drawing.number}`,
      number: drawing.number,
      revision: drawing.revision,
      note: text,
      changedDate,
      dueDate: due.toISOString().slice(0, 10),
      accountId,
      status: 'open',
    },
  };
}

// A revision issued on the day of the change stays open: a date alone can't show it includes the change.
export function closeAsBuilt(items, drawings) {
  return items.map((item) => {
    if (item.status !== 'open' || !isDate(item.changedDate)) return item;
    const revision = drawings.find(
      (d) =>
        d.status === 'issued' &&
        sameDrawing(d.number, item.number) &&
        !sameDrawing(d.revision, item.revision) &&
        isDate(d.issuedDate) &&
        d.issuedDate > item.changedDate,
    );
    if (!revision) return item;
    return { ...item, status: 'closed', closedBy: { revision: revision.revision, issuedDate: revision.issuedDate } };
  });
}
