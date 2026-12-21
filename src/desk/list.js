// What the desk page shows for each list, kept apart from the page so it can be tested.
export const where = (r) => [r.assetKey, r.name, r.zone, r.building, r.site].filter(Boolean).join(', ');

export function matching(rows, filter) {
  const wanted = filter.trim().toLowerCase();
  return rows.filter((r) => where(r).toLowerCase().includes(wanted));
}

export const unread = (data, name) => data.unread.includes(name);

// A list never shows as a bare heading: it says none found, could not be read, cut short or filtered.
export function listNote(data, name, total, shown) {
  if (unread(data, name)) return 'Could not be read. Reload the page.';
  // Every list is limited to the work orders that were read, so a short list of those shortens them all.
  const cut = data.cut.includes(name) || data.cut.includes('work orders') ? 'This list was cut short, so some may be missing.' : null;
  const count = !total ? 'None found.'
    : !shown ? `None match the filter. ${total} hidden.`
      : shown < total ? `${shown} of ${total} match the filter.` : null;
  return [count, cut].filter(Boolean).join(' ') || null;
}
