// lower.js -- lowers a design (design.js) and the component library (library.js) to the word-level netlist the evaluator
// runs (netlist.js, evaluator.js): HDL Design Studio roadmap §5.2 "tables + design graph --lower--> word-level netlist",
// §9.2 step 2. The result is the JSON form Yosys `write_json` writes for one flat module: the module inputs as ports,
// every design net under its own name in `netnames` (so Evaluator.read('<net>') works), the clocked cells `$dff` and
// `$mem_v2`, the rest from CELL_TYPES. A memory's name in Evaluator.memories is the id of the component that is the
// memory, so a program is written into the instruction and data memory without lowering again. Deterministic: components
// are lowered in dependency order with ties broken by their order in the design, nets and cells are numbered as they are
// created, so one design always gives byte-identical JSON. A design with an error from validateDesign is refused (the tables are those of design.hardware.tables, form 2).
// No DOM, no Node-only API, no architecture imports.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { NetlistBuilder } from './builder.js';
import { analyseDesign, validateDesign } from './design.js';
import { sourceProblems, sourceModule, compiledFor, spliceCompiled } from './sources.js';

/**
 * @param {object} design see design.js
 * @param {object} library component types by name (LIBRARY of library.js)
 * @param {object} [options] passed on to validateDesign
 * @returns {object} the netlist, one module named after the design
 * @throws {Error} with the messages of the error-level problems (`error.problems` holds all of them)
 */
export function lower(design, library, options = {}) {
  // DS-5 step 3: a source-authoritative component runs its compiled RTL; not compiled, a port conflict or a memory inside: refused
  const problems = validateDesign(design, library, options);
  if (!problems.some((p) => p.severity === 'error')) problems.push(...sourceProblems(design, library));
  const errors = problems.filter((p) => p.severity === 'error');
  if (errors.length) {
    const e = new Error(`The design cannot be lowered:\n${errors.map((p) => p.message).join('\n')}`);
    e.problems = problems;
    throw e;
  }
  const { comps, nets } = analyseDesign(design, library);
  const hw = design.hardware;
  const b = new NetlistBuilder();
  const bits = new Map(); // net name -> bits
  const ports = {};
  for (const n of hw.nets) {
    if (!n.input) continue;
    const bs = b.alloc(n.width);
    bits.set(n.name, bs);
    ports[n.name] = { direction: 'input', bits: bs };
  }
  b.clk = hw.clock ? bits.get(hw.clock) ?? null : null;
  b.reset = hw.reset ? bits.get(hw.reset) ?? null : null;
  b.tables = hw.tables; // the design's own tables

  const insts = new Map();
  const bind = (id, port, value) => {
    const net = comps.get(id).comp.connect?.[port];
    if (net !== undefined) bits.set(net, value);
  };
  // a source-authoritative component (sources.js) is lowered last, as a register is: its outputs are allocated first
  const sources = hw.sources ?? {};
  const late = (id, def) => def.deferred || Object.hasOwn(sources, id);
  for (const [id, { comp, def, ports: ps }] of comps) {
    const inst = { id, params: comp.params ?? {}, in: {}, out: {} };
    insts.set(id, inst);
    if (late(id, def)) {
      for (const p of ps) if (p.dir === 'out') { inst.out[p.name] = b.alloc(p.width); bind(id, p.name, inst.out[p.name]); }
    }
  }
  const ready = (id) => comps.get(id).ports.filter((p) => p.dir === 'in').every((p) => bits.has(comps.get(id).comp.connect[p.name]));
  const fill = (id) => {
    const inst = insts.get(id);
    for (const p of comps.get(id).ports) if (p.dir === 'in') inst.in[p.name] = bits.get(comps.get(id).comp.connect[p.name]);
    return inst;
  };

  let pending = [...comps.keys()].filter((id) => !late(id, comps.get(id).def));
  while (pending.length) {
    const rest = [];
    for (const id of pending) {
      if (!ready(id)) { rest.push(id); continue; }
      const inst = fill(id);
      b.owner = id;
      const out = comps.get(id).def.lower(b, inst) ?? {};
      for (const p of comps.get(id).ports) {
        if (p.dir !== 'out') continue;
        if (!out[p.name] || out[p.name].length !== p.width) throw new Error(`Component ${id} (${comps.get(id).comp.type}) lowered port ${p.name} to ${out[p.name]?.length ?? 'no'} bits, not ${p.width}.`);
        bind(id, p.name, out[p.name]);
      }
    }
    if (rest.length === pending.length) throw new Error(`The design has a dependency that cannot be ordered at: ${rest.join(', ')}.`);
    pending = rest;
  }
  for (const [id, { def }] of comps) {
    if (!late(id, def)) continue;
    const inst = fill(id);
    b.owner = id;
    if (Object.hasOwn(sources, id)) spliceCompiled(b, inst, compiledFor(sourceModule(id), sources[id].text), sourceModule(id));
    else def.lower(b, inst);
  }

  const netnames = {};
  for (const n of hw.nets) netnames[n.name] = { hide_name: 0, bits: bits.get(n.name), attributes: {} };
  const name = String(hw.name ?? design.name ?? 'design').replace(/[^A-Za-z0-9_]/g, '_');
  return {
    creator: 'mavilera-hdl-lower/1',
    modules: { [name]: { attributes: { top: 1 }, ports, cells: b.cells, netnames } },
  };
}
