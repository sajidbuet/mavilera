// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { NetlistBuilder } from './builder.js';
import { analyseDesign, validateDesign } from './design.js';
import { sourceProblems, sourceModule, compiledFor, spliceCompiled } from './sources.js';
export function lower(design, library, options = {}) {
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
 const bits = new Map();
 const ports = {};
 for (const n of hw.nets) {
 if (!n.input) continue;
 const bs = b.alloc(n.width);
 bits.set(n.name, bs);
 ports[n.name] = { direction: 'input', bits: bs };
 }
 b.clk = hw.clock ? bits.get(hw.clock) ?? null : null;
 b.reset = hw.reset ? bits.get(hw.reset) ?? null : null;
 b.tables = hw.tables;
 const insts = new Map();
 const bind = (id, port, value) => {
 const net = comps.get(id).comp.connect?.[port];
 if (net !== undefined) bits.set(net, value);
 };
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
