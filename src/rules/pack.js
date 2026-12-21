// A pack definition is plain data. It is checked once, when loaded, against the allowed keys and values.
const OUTCOMES = ['restored', 'replaced', 'made-permanent', 'accepted-as-is', 'evidence-accepted'];
const GAP_TYPES = ['impairment', 'bypass', 'temporary-repair', 'temporary-change'];

const text = (v) => typeof v === 'string' && v.trim() !== '';
const count = (v) => Number.isInteger(v) && v >= 0;
const positive = (v) => Number.isFinite(v) && v > 0;
const finite = (v) => Number.isFinite(v);
const flag = (v) => typeof v === 'boolean';
const oneOf = (...allowed) => (v) => allowed.includes(v);
const listOf = (ok) => (v) => Array.isArray(v) && v.every(ok);
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Keys ending in "?" are optional. Anything not listed is an error.
function shape(value, fields, path, errors) {
  if (!object(value)) return errors.push(`${path} must be an object`);
  const allowed = new Map(Object.entries(fields).map(([k, ok]) => [k.replace('?', ''), { ok, optional: k.endsWith('?') }]));
  for (const key of Object.keys(value)) if (!allowed.has(key)) errors.push(`${path}.${key} is not an allowed key`);
  for (const [key, { ok, optional }] of allowed) {
    if (!Object.hasOwn(value, key)) {
      if (!optional) errors.push(`${path}.${key} is missing`);
    } else if (!ok(value[key])) errors.push(`${path}.${key} has a value that is not allowed`);
  }
}

const LIMITS = {
  date: { 'due?': text, 'afterHours?': positive, 'warnBefore?': finite },
  counter: { max: positive, 'warnBefore?': finite },
  event: { event: text, 'closes?': flag },
  condition: { everyHours: positive, 'warnBefore?': finite },
  documents: { documents: (v) => listOf(text)(v) && v.length > 0 },
};
const ITEMS = {
  'photo-with-tag': {},
  reading: { unit: text, min: finite, max: finite },
  certificate: {},
  'marked-up-drawing': {},
  attestation: {},
};

export function loadPack(data) {
  const errors = [];
  const each = (list, fn) => (Array.isArray(list) ? list.forEach(fn) : null);
  shape(data, {
    id: text, name: text, workType: text, 'snapshotMaxAgeHours?': positive,
    documents: Array.isArray, roles: Array.isArray,
    conflictingGapTypes: listOf(oneOf(...GAP_TYPES)), 'gapType?': oneOf(...GAP_TYPES),
    limits: Array.isArray, 'transitions?': Array.isArray, recipes: object, notify: listOf(text), 'asBuiltDueDays?': positive,
  }, 'pack', errors);
  each(data?.documents, (d, i) => shape(d, { kind: oneOf('drawing', 'procedure'), min: count, 'match?': text }, `documents[${i}]`, errors));
  each(data?.roles, (r, i) => shape(r, { role: text, min: count, 'certificates?': listOf(text) }, `roles[${i}]`, errors));
  each(data?.limits, (l, i) => {
    const type = Object.hasOwn(LIMITS, l?.type) ? l.type : null;
    if (!type) return errors.push(`limits[${i}].type is not a known limit type`);
    shape(l, { id: text, type: text, label: text, ...LIMITS[type] }, `limits[${i}]`, errors);
    if (type === 'date' && (l.due === undefined) === (l.afterHours === undefined)) errors.push(`limits[${i}] needs due or afterHours`);
  });
  const limits = Array.isArray(data?.limits) ? data.limits : [];
  const statuses = new Set();
  each(data?.transitions, (t, i) => {
    shape(t, { status: text, event: text }, `transitions[${i}]`, errors);
    // A status may only raise an event a limit waits for, and never one that closes a gap.
    if (!limits.some((l) => l?.type === 'event' && l.event === t?.event && !l.closes)) {
      errors.push(`transitions[${i}].event is not an event limit that a status may raise`);
    }
    if (statuses.has(String(t?.status).toLowerCase())) errors.push(`transitions[${i}].status is listed twice`);
    statuses.add(String(t?.status).toLowerCase());
  });
  for (const [outcome, items] of Object.entries(object(data?.recipes) ? data.recipes : {})) {
    if (!OUTCOMES.includes(outcome) || !Array.isArray(items) || !items.length) {
      errors.push(`recipes.${outcome} is not an allowed outcome with items`);
      continue;
    }
    items.forEach((item, i) => {
      const path = `recipes.${outcome}[${i}]`;
      if (!Object.hasOwn(ITEMS, item?.kind)) return errors.push(`${path}.kind is not a known item kind`);
      shape(item, { id: text, kind: text, label: text, 'required?': flag, ...ITEMS[item.kind] }, path, errors);
    });
  }
  return errors.length ? { pack: null, errors } : { pack: structuredClone(data), errors };
}
