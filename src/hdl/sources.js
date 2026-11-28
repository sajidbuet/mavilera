// sources.js -- source-authoritative modules (HDL Design Studio DS-5 step 3; draft WS-F-157): a component of a design whose
// behaviour is the RTL text the student edited, not its library type. The design keeps the text in
//   hardware.sources: { <component id>: { text } }
// (design.js checks the form). The text defines the module `<id>_rtl` (sourceModule), with the component's typed ports (and
// `clock`, `reset` where the generated module has them). It starts as the generated module of that component with this
// instance's parameter values as its defaults (emit-sv.js sourceTextFor), so it compiles alone.
//
// Compiling is asynchronous (the Yosys pack in a Worker, src/hdl/pack/yosys.js); lowering is not. The compiled netlists are kept
// here, by module name and text (rememberCompiled), and lower.js takes a source-authoritative component's cells from the netlist
// of its current text (spliceCompiled): the module's port bits are bound to the component's nets, its other nets are new, its cells
// are added under the component's name. A text with no compiled netlist, a port that differs from the component's typed port (a
// conflict with the drawing, WS-F-157) and a memory inside the text (the memories stay generated: the program is written into
// them by component id) are errors (sourceProblems): such a design does not run, and the view runs its own model and says why.
// No DOM, no Node-only API, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { analyseDesign } from './design.js';
import { IGNORED_TYPES, outputPortsOf, paramInt } from './netlist.js';

/** The module a component's source must define. */
export const sourceModule = (id) => `${id}_rtl`;

const compiled = new Map(); // `${module}\n${text}` -> netlist

/** Keeps the netlist Yosys gave for `text` (module `module` alone, flattened). */
export function rememberCompiled(module, text, netlist) { compiled.set(`${module}\n${text}`, netlist); }

/** The netlist kept for this text, or null. */
export function compiledFor(module, text) { return compiled.get(`${module}\n${text}`) ?? null; }

/** Forgets every compiled netlist (tests). */
export function forgetCompiled() { compiled.clear(); }

/** The ids of the design's source-authoritative components, sorted. */
export const sourceIds = (design) => Object.keys(design?.hardware?.sources ?? {}).sort();

/**
 * The tables that only source-authoritative components read (their edits would change nothing that runs): table key -> the ids of
 * those components, sorted (WS-F-157: the diagram stops offering to edit the inside of a source-authoritative component).
 */
export function lockedTables(design, library) {
  const sources = design?.hardware?.sources ?? {};
  const out = new Map();
  if (!Object.keys(sources).length) return out;
  const readers = new Map();
  for (const c of design.hardware.components ?? []) {
    let keys = [];
    try { keys = library[c.type]?.tables?.(c.params ?? {}) ?? []; } catch { keys = []; }
    for (const k of keys) readers.set(k, [...(readers.get(k) ?? []), c.id]);
  }
  for (const [k, ids] of readers) if (ids.every((id) => Object.hasOwn(sources, id))) out.set(k, [...ids].sort());
  return out;
}

/**
 * The differences between a compiled module's ports and the component's typed ports: [{port, message}]. `extra` names the inputs
 * the generated module has besides the typed ports (`clock`, `reset`), which the text may keep or drop.
 */
export function portConflicts(module, ports, extra = []) {
  const out = [];
  const have = module?.ports ?? {};
  for (const p of ports) {
    const m = have[p.name];
    const dir = p.dir === 'in' ? 'input' : 'output';
    if (!m) out.push({ port: p.name, message: `has no port "${p.name}" (${dir}, ${p.width} bits), which the component has` });
    else if (m.direction !== dir) out.push({ port: p.name, message: `has "${p.name}" as an ${m.direction}; the component's port is an ${dir}` });
    else if ((m.bits ?? []).length !== p.width) out.push({ port: p.name, message: `has "${p.name}" ${(m.bits ?? []).length} bits wide; the component's port is ${p.width}` });
  }
  for (const [name, m] of Object.entries(have)) {
    if (ports.some((p) => p.name === name)) continue;
    if (extra.includes(name) && m.direction === 'input' && (m.bits ?? []).length === 1) continue;
    out.push({ port: name, message: `has the port "${name}", which the component does not have` });
  }
  return out;
}

/** The inputs a component's generated module has besides its typed ports (`clock`, `reset`). */
function extraInputs(c, tables) {
  let e = null;
  try { e = c.def.emit?.(c.comp.params ?? {}, tables) ?? null; } catch { e = null; }
  return e ? e.ports.map((p) => p.name).filter((n) => !c.ports.some((q) => q.name === n)) : [];
}

/**
 * The problems of the source-authoritative components that stop the design from running: not compiled, port conflicts, a memory
 * inside. Each names its component; `code` is source-not-compiled, port-conflict or source-memory.
 */
export function sourceProblems(design, library) {
  const problems = [];
  const ids = sourceIds(design);
  if (!ids.length) return problems;
  const { comps } = analyseDesign(design, library);
  for (const id of ids) {
    const c = comps.get(id);
    if (!c) continue; // design.js reports a source of a component the design does not have
    const top = sourceModule(id);
    const netlist = compiledFor(top, design.hardware.sources[id]?.text);
    if (!netlist) {
      // `pending`: a compile clears it, not an edit; a design file is still opened with it (src/shell/design-workspace.js read)
      problems.push({ severity: 'error', code: 'source-not-compiled', pending: true, component: id, message: `The RTL of component "${id}" has not been compiled since it was last changed.` });
      continue;
    }
    const mod = netlist.modules?.[top];
    for (const x of portConflicts(mod, c.ports, extraInputs(c, design.hardware.tables))) {
      problems.push({ severity: 'error', code: 'port-conflict', component: id, port: x.port, message: `The RTL of component "${id}": module ${top} ${x.message}.` });
    }
    // a memory that can be written: the program is written into memories by component id, so they stay generated. A read-only one is
    // a table (Yosys turns a case statement of constants into a ROM: the multicycle controller's state outputs) and is accepted
    if (Object.values(mod?.cells ?? {}).some((cell) => cell.type === '$mem_v2' && paramInt(cell.parameters?.WR_PORTS) > 0)) {
      problems.push({ severity: 'error', code: 'source-memory', component: id, message: `The RTL of component "${id}" holds a memory that is written; memories stay generated (the program is written into them).` });
    }
  }
  return problems;
}

/**
 * Adds the cells of a component's compiled module to the builder `b` (lower.js), the component being `inst` ({id, in, out}: the
 * bits of its input nets, and of its output nets, allocated before). Input ports are bound to the input bits (`clock` and `reset` to
 * the design's), output bits driven by a cell to the output nets; an output bit that no cell drives (a constant, an input passed
 * through, a bit repeated) is driven through a `$pos` buffer. Constants x and z are read as 0 (the evaluator is two-valued).
 */
export function spliceCompiled(b, inst, netlist, top) {
  const mod = netlist.modules[top];
  const map = new Map();
  for (const [name, p] of Object.entries(mod.ports ?? {})) {
    if (p.direction !== 'input') continue;
    const bits = name === 'clock' ? (b.clk ?? ['0']) : name === 'reset' ? (b.reset ?? ['0']) : inst.in[name];
    p.bits.forEach((id, k) => { if (typeof id === 'number' && !map.has(id)) map.set(id, bits[k] ?? '0'); });
  }
  const cells = Object.values(mod.cells ?? {}).filter((c) => !IGNORED_TYPES.includes(c.type));
  const driven = new Set();
  for (const c of cells) for (const port of outputPortsOf(c.type)) for (const id of c.connections?.[port] ?? []) if (typeof id === 'number') driven.add(id);
  const buffers = [];
  for (const [name, p] of Object.entries(mod.ports ?? {})) {
    if (p.direction !== 'output') continue;
    p.bits.forEach((id, k) => {
      const to = inst.out[name][k];
      if (typeof id === 'number' && driven.has(id) && !map.has(id)) map.set(id, to);
      else buffers.push([id, to]);
    });
  }
  const m = (id) => {
    if (typeof id !== 'number') return id === '1' ? '1' : '0';
    if (!map.has(id)) map.set(id, b.alloc(1)[0]);
    return map.get(id);
  };
  for (const c of cells) {
    const connections = {};
    for (const [port, bits] of Object.entries(c.connections ?? {})) connections[port] = bits.map(m);
    b.cell(c.type, { ...c.parameters }, connections);
  }
  for (const [id, to] of buffers) b.cell('$pos', { A_SIGNED: 0, A_WIDTH: 1, Y_WIDTH: 1 }, { A: [m(id)], Y: [to] });
}
