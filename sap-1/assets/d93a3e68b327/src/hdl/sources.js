// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { analyseDesign } from './design.js';
import { IGNORED_TYPES, outputPortsOf, paramInt } from './netlist.js';
export const sourceModule = (id) => `${id}_rtl`;
const compiled = new Map();
export function rememberCompiled(module, text, netlist) { compiled.set(`${module}\n${text}`, netlist); }
export function compiledFor(module, text) { return compiled.get(`${module}\n${text}`) ?? null; }
export function forgetCompiled() { compiled.clear(); }
export const sourceIds = (design) => Object.keys(design?.hardware?.sources ?? {}).sort();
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
function extraInputs(c, tables) {
 let e = null;
 try { e = c.def.emit?.(c.comp.params ?? {}, tables) ?? null; } catch { e = null; }
 return e ? e.ports.map((p) => p.name).filter((n) => !c.ports.some((q) => q.name === n)) : [];
}
export function sourceProblems(design, library) {
 const problems = [];
 const ids = sourceIds(design);
 if (!ids.length) return problems;
 const { comps } = analyseDesign(design, library);
 for (const id of ids) {
 const c = comps.get(id);
 if (!c) continue;
 const top = sourceModule(id);
 const netlist = compiledFor(top, design.hardware.sources[id]?.text);
 if (!netlist) {
 problems.push({ severity: 'error', code: 'source-not-compiled', pending: true, component: id, message: `The RTL of component "${id}" has not been compiled since it was last changed.` });
 continue;
 }
 const mod = netlist.modules?.[top];
 for (const x of portConflicts(mod, c.ports, extraInputs(c, design.hardware.tables))) {
 problems.push({ severity: 'error', code: 'port-conflict', component: id, port: x.port, message: `The RTL of component "${id}": module ${top} ${x.message}.` });
 }
 if (Object.values(mod?.cells ?? {}).some((cell) => cell.type === '$mem_v2' && paramInt(cell.parameters?.WR_PORTS) > 0)) {
 problems.push({ severity: 'error', code: 'source-memory', component: id, message: `The RTL of component "${id}" holds a memory that is written; memories stay generated (the program is written into them).` });
 }
 }
 return problems;
}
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
