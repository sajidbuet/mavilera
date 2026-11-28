// design-overlay.js -- a design file that is a small change to another design file (Design Studio DS-3b step 0). A design that is a
// base design plus a few components, nets and table rows (the designs with RV32M: riscv-multi-m, riscv-pipe-m) ships as an overlay
// of its base instead of a second full copy; the application derives the full design at load. Pure and processor-neutral: no DOM,
// no Node-only API, no architecture imports. This is not the design kit's table overlay (kit.overlay and kit.rebuild in
// src/arch/riscv/design-kit.js, the share links and the exercises): that one says which table cells a student changed in a design the
// application already holds; this one is a shipped file that says how a design differs structurally from another shipped design.
//
// Overlay format "mavilera-design-overlay/1" (plain JSON; every field but `format` and `base` is optional):
//   { "_copyright": "...",                the usual line of the file (ignored here)
//     "format": "mavilera-design-overlay/1",
//     "base": "content/designs/riscv-multi.json",   path of the base design file, relative to the application root
//     "set":   { "name": "...", "hardware/isa": [...] },   value at a path ("/" separates keys, "~1" is a "/" and "~0" a "~" inside a
//                                         key); a new key is added, an existing one is replaced; the parent objects must exist;
//                                         arrays are replaced whole
//     "unset": ["path", ...],             keys removed
//     "nets":       { "remove": [name], "replace": [net], "insert": [{"after": name | null, "items": [net]}], "add": [net] },
//     "components": { "remove": [id],   "replace": [component], "insert": [...], "add": [component] } }
// `nets` act on hardware.nets (key `name`), `components` on hardware.components (key `id`), in this order: remove; replace (a whole
// item, found by its key, stays where it is); insert (the items go after the named base item, null for the front; the item must
// not have been removed); add (appended at the end). An unknown key, a duplicate key or a malformed overlay is refused with an Error
// that names it. The result is a new design with sorted keys, as serialiseDesign writes a design (so it is the same value as the
// design file the overlay replaces); neither argument is modified.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

export const DESIGN_OVERLAY_FORMAT = 'mavilera-design-overlay/1';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = (v) => JSON.parse(JSON.stringify(v));
const sortKeys = (v) => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (isObject(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
};
const LISTS = [['nets', 'name'], ['components', 'id']];

/** Is this parsed JSON a design overlay (rather than a design)? */
export const isDesignOverlay = (json) => isObject(json) && json.format === DESIGN_OVERLAY_FORMAT;

function keyedList(list, key, what) {
  const at = new Map();
  list.forEach((item, i) => at.set(item?.[key], i));
  if (at.size !== list.length || at.has(undefined)) throw new Error(`design overlay: the design's ${what} do not all have a distinct "${key}"`);
  return at;
}

function applyList(hw, field, key, ops) {
  const what = `hardware.${field}`;
  if (!isObject(ops)) throw new Error(`design overlay: "${field}" must be an object`);
  for (const k of Object.keys(ops)) if (!['remove', 'replace', 'insert', 'add'].includes(k)) throw new Error(`design overlay: "${field}" has the unknown operation "${k}"`);
  if (!Array.isArray(hw[field])) throw new Error(`design overlay: the base design has no ${what} list`);
  let list = hw[field];
  const known = () => keyedList(list, key, what);
  const must = (id, op) => { if (!known().has(id)) throw new Error(`design overlay: ${what} ${op} names "${id}", which is not in the base design`); };
  for (const id of ops.remove ?? []) { must(id, 'remove'); list = list.filter((x) => x[key] !== id); }
  for (const item of ops.replace ?? []) { must(item?.[key], 'replace'); list = list.map((x) => (x[key] === item[key] ? copy(item) : x)); }
  for (const { after, items } of ops.insert ?? []) {
    let at = 0;
    if (after !== null) { must(after, 'insert (after)'); at = known().get(after) + 1; }
    list = [...list.slice(0, at), ...copy(items), ...list.slice(at)];
  }
  list = [...list, ...copy(ops.add ?? [])];
  keyedList(list, key, what); // a duplicate key made by insert or add is refused here
  hw[field] = list;
}

function parent(root, path, what) {
  const keys = path.split('/').map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
  let o = root;
  for (const k of keys.slice(0, -1)) {
    if (!isObject(o?.[k])) throw new Error(`design overlay: ${what} "${path}": "${k}" is not an object in the design`);
    o = o[k];
  }
  return [o, keys.at(-1)];
}

/**
 * The design that `overlay` makes of `base`.
 * @param {object} base a parsed design file (a form-2 design)
 * @param {object} overlay a parsed overlay (format DESIGN_OVERLAY_FORMAT)
 * @returns {object} the new design, keys sorted
 * @throws {Error} where the overlay has another format or names something the base design does not have
 */
export function applyDesignOverlay(base, overlay) {
  if (!isDesignOverlay(overlay)) throw new Error(`design overlay: the format must be ${DESIGN_OVERLAY_FORMAT}`);
  const d = copy(base);
  for (const [path, value] of Object.entries(overlay.set ?? {})) { const [o, k] = parent(d, path, 'set'); o[k] = copy(value); }
  for (const path of overlay.unset ?? []) {
    const [o, k] = parent(d, path, 'unset');
    if (!(k in o)) throw new Error(`design overlay: unset "${path}": the design has no such key`);
    delete o[k];
  }
  for (const [field, key] of LISTS) if (overlay[field] !== undefined) applyList(d.hardware ?? {}, field, key, overlay[field]);
  return sortKeys(d);
}

/**
 * Reads a shipped design file with `fetch`: a design as it is, or an overlay applied to the design file it names (read the same way,
 * so an overlay may have an overlay as its base). One request for a design, two for an overlay of a design.
 * @param {string} file path of the file relative to `root`
 * @param {URL | string} root the application root
 * @param {Function} [fetchFn] default: the global fetch, looked up at the call
 */
export async function fetchDesignFile(file, root, fetchFn = (...a) => globalThis.fetch(...a), depth = 0) {
  if (depth > 4) throw new Error(`${file}: overlays of overlays are nested too deeply`);
  const r = await fetchFn(new URL(file, root));
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  const json = await r.json();
  if (!isDesignOverlay(json)) return json;
  if (typeof json.base !== 'string') throw new Error(`${file}: the overlay names no base design`);
  return applyDesignOverlay(await fetchDesignFile(json.base, root, fetchFn, depth + 1), json);
}
