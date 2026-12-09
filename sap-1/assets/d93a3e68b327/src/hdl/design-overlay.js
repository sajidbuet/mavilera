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
 keyedList(list, key, what);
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
export async function fetchDesignFile(file, root, fetchFn = (...a) => globalThis.fetch(...a), depth = 0) {
 if (depth > 4) throw new Error(`${file}: overlays of overlays are nested too deeply`);
 const r = await fetchFn(new URL(file, root));
 if (!r.ok) throw new Error(`${file}: ${r.status}`);
 const json = await r.json();
 if (!isDesignOverlay(json)) return json;
 if (typeof json.base !== 'string') throw new Error(`${file}: the overlay names no base design`);
 return applyDesignOverlay(await fetchDesignFile(json.base, root, fetchFn, depth + 1), json);
}
