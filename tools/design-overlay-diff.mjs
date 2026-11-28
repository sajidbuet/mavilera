// design-overlay-diff.mjs -- the other direction of src/hdl/design-overlay.js (Design Studio DS-3b step 0): the overlay that turns one
// design into another, and the writing and checking of the overlay files of the design generators (tools/make-design-*.mjs).
//   diffDesigns(base, derived, {baseFile, copyright}) -> overlay    (throws where the format cannot say the change)
//   overlayFiles(files, ...)                                         the generators' file lists, with overlays for the derived designs
// The difference is found by walking the two designs as JSON: an object is compared key by key (a changed leaf, array or new key is a
// "set" of its path, a missing key an "unset"); hardware.nets and hardware.components are lists with keys (name, id), compared by key
// (items removed, items replaced whole where their content differs, new items inserted after the item they follow or appended). The
// overlay is then applied to the base again and must give the derived design exactly (as serialiseDesign writes it): a change the
// format cannot carry exactly is an error here, never a wrong file.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { applyDesignOverlay, DESIGN_OVERLAY_FORMAT } from '../src/hdl/design-overlay.js';
import { serialiseDesign } from '../src/hdl/design.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => serialiseDesign(a) === serialiseDesign(b); // the value, not the order of the keys (the files are written sorted)
const LISTS = [['nets', 'name'], ['components', 'id']];

function diffList(a, b, key, what) {
  const keys = (list) => { const k = list.map((x) => x[key]); if (new Set(k).size !== k.length || k.includes(undefined)) throw new Error(`${what}: the items do not all have a distinct "${key}"`); return k; };
  const ka = keys(a); const kb = keys(b);
  const A = new Map(a.map((x) => [x[key], x])); const B = new Map(b.map((x) => [x[key], x]));
  const out = {};
  const remove = ka.filter((k) => !B.has(k));
  const survivors = ka.filter((k) => B.has(k));
  if (!same(survivors, kb.filter((k) => A.has(k)))) throw new Error(`${what}: the order of the common items differs (the format cannot move an item)`);
  const replace = survivors.filter((k) => !same(A.get(k), B.get(k))).map((k) => B.get(k));
  const insert = []; let add = [];
  let after = null; let run = [];
  const flush = () => { if (run.length) insert.push({ after, items: run }); run = []; };
  for (const k of kb) {
    if (A.has(k)) { flush(); after = k; } else run.push(B.get(k));
  }
  if (run.length) { add = run; run = []; } // the last run follows the last item: appended
  flush();
  if (remove.length) out.remove = remove;
  if (replace.length) out.replace = replace;
  if (insert.length) out.insert = insert;
  if (add.length) out.add = add;
  return out;
}

const pathOf = (keys) => keys.map((k) => k.replace(/~/g, '~0').replace(/\//g, '~1')).join('/');

function walk(a, b, path, set, unset, lists) {
  for (const k of Object.keys(a)) if (!(k in b)) unset.push(pathOf([...path, k]));
  for (const k of Object.keys(b)) {
    const here = [...path, k];
    const listKey = path.length === 1 && path[0] === 'hardware' ? LISTS.find(([f]) => f === k) : undefined;
    if (!(k in a)) set[pathOf(here)] = b[k];
    else if (listKey && Array.isArray(a[k]) && Array.isArray(b[k])) { const d = diffList(a[k], b[k], listKey[1], `hardware.${k}`); if (Object.keys(d).length) lists[k] = d; }
    else if (isObject(a[k]) && isObject(b[k])) walk(a[k], b[k], here, set, unset, lists);
    else if (!same(a[k], b[k])) set[pathOf(here)] = b[k];
  }
}

/**
 * The overlay that makes `derived` of `base` (both parsed designs).
 * @param {{baseFile: string, copyright?: string}} options baseFile: the path of the base design file, relative to the application root
 */
export function diffDesigns(base, derived, { baseFile, copyright } = {}) {
  if (!baseFile) throw new Error('diffDesigns needs the path of the base design file');
  const set = {}; const unset = []; const lists = {};
  walk(base, derived, [], set, unset, lists);
  const overlay = {
    ...(copyright ? { _copyright: copyright } : {}),
    format: DESIGN_OVERLAY_FORMAT,
    base: baseFile,
    ...(Object.keys(set).length ? { set } : {}),
    ...(unset.length ? { unset } : {}),
    ...(lists.nets ? { nets: lists.nets } : {}),
    ...(lists.components ? { components: lists.components } : {}),
  };
  if (serialiseDesign(applyDesignOverlay(base, overlay)) !== serialiseDesign(derived)) throw new Error('the overlay does not make the derived design from the base design: the change is outside what the format can say');
  return overlay;
}

/**
 * The files a generator writes, given its design files (`{'riscv-x.json': () => design}`, as exported by tools/make-design-*.mjs) and
 * the overlays among them (`{'riscv-x.json': 'riscv-y.json'}`: that design is written as an overlay of the other, in the file
 * `riscv-x.overlay.json`): `{name: text}` in the order of `files`, the text as serialiseDesign writes it.
 */
export function designFileTexts(files, overlays, { dir = 'content/designs', copyright } = {}) {
  const made = Object.fromEntries(Object.entries(files).map(([name, make]) => [name, make()]));
  const out = {};
  for (const [name, design] of Object.entries(made)) {
    const baseName = overlays[name];
    if (!baseName) { out[name] = serialiseDesign(design); continue; }
    out[name.replace(/\.json$/, '.overlay.json')] = serialiseDesign(diffDesigns(made[baseName], design, { baseFile: `${dir}/${baseName}`, copyright }));
  }
  return out;
}
