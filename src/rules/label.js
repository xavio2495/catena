// Outcomes, gap types, roles and certificate types are stored as ids such as "made-permanent". People read "Made permanent".
export const words = (id) => String(id ?? '').replaceAll('-', ' ');
export const labelOf = (id) => words(id).replace(/^./, (c) => c.toUpperCase());
