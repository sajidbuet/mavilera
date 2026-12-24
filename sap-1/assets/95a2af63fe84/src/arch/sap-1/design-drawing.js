// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { BUS, UNITS, PORTS, CELLS, WIRES, DOTS } from './ui/layout.js';
import { SAP1_STRINGS } from './strings.js';
const PX = 40;
const at = ([x, y]) => [x / PX, -y / PX];
export const BLOCKS = Object.freeze({ w_bus: 'BUS', pc: 'PC', mar: 'MAR', ram: 'RAM', ir: 'IR', a: 'A', b: 'B', alu: 'ALU', out: 'OUT',
 control: 'CTRL', ring: 'CTRL', run_g: 'CLKG' });
export const UNDRAWN = Object.freeze(['bus_lo', 'one4', 'pc_inc', 'pc_w', 'ir_op', 'ir_addr', 'ir_w', 'ring_hi', 'ring_lo', 'ring_next', 't4', 'unknown', 'bad']);
const DATA = { 'IR.in': 'bus', 'IR.out': 'ir_bus', 'RAM.out': 'ram_out', 'MAR.in': 'bus', 'PC.out': 'pc_bus', 'OUT.in': 'bus', 'B.in': 'bus',
 'ALU.out': 'alu_y', 'A.in': 'bus', 'A.out': 'A', 'MAR.RAM': 'MAR', 'IR.CTRL': 'op', 'A.ALU': 'A', 'B.ALU': 'B' };
const CLOCK_NET = { CLK: 'clk', nCLK: 'clk', CLR: 'reset', nCLR: 'reset', nHLT: 'HLT' };
const ENABLES = new Set(['Ep', 'Ea', 'CE', 'Eu', 'Ei']);
let cached = null;
export function sap1Geometry() {
 if (cached) return cached;
 const U = SAP1_STRINGS.bus.units;
 const elements = Object.values(UNITS).filter((u) => u.id !== 'DISP').map((u) => ({
 id: u.id, type: 'comb', at: at([u.x + u.w / 2, u.y + u.h / 2]), size: [u.w / PX, u.h / PX], text: U[u.id] }));
 elements.push({ id: 'BUS', type: 'comb', at: at([BUS.x + BUS.w / 2, BUS.y + BUS.h / 2]), size: [BUS.w / PX, BUS.h / PX], text: SAP1_STRINGS.bus.busName });
 const wires = [];
 for (const w of WIRES) {
 if (w.kind === 'data' || w.kind === 'link') {
 const key = w.kind === 'data' ? `${w.unit}.${w.dir}` : `${w.from.unit}.${w.to.unit}`;
 if (!DATA[key]) continue;
 wires.push({ id: `sb-${key}`, style: 'bus', arrow: true, points: w.points.map(at), signal: DATA[key], labels: [] });
 } else if (w.kind === 'control') {
 wires.push({ id: `sb-ctl-${w.signal}`, style: 'ctrl', arrow: true, points: w.points.map(at), signal: w.signal, labels: [], ...(ENABLES.has(w.signal) ? { fixed: true } : {}) });
 } else if (w.kind === 'clock') {
 const net = CLOCK_NET[w.signal];
 wires.push({ id: `sb-${w.id}`, style: 'wire', arrow: false, points: w.points.map(at), signal: net, labels: [], ...(net === 'HLT' ? {} : { fixed: true }) });
 }
 }
 const labels = [];
 for (const p of PORTS) labels.push({ type: 'label', style: 'sig', at: at([p.x, p.side === 'top' ? p.y + 4 : p.y - 4]), anchor: p.side === 'top' ? 'north' : 'south', text: p.name });
 for (const [name, c] of Object.entries(CELLS)) labels.push({ type: 'label', style: 'sig', at: at([c.cx, c.side === 'top' ? c.y + 4 : c.y + c.h - 4]), anchor: c.side === 'top' ? 'north' : 'south', text: name });
 cached = Object.freeze({ profile: 'sap1', units: 'cm', y_up: true, pics: {}, elements, labels, wires, junctions: DOTS.map(at), control: [], figures: {} });
 return cached;
}
export function simulatorLayout(design, shipped) {
 const typeOf = new Map(shipped.hardware.components.map((c) => [c.id, c.type]));
 const own = design.layout ?? {};
 const blocks = { ...(own.blocks ?? {}) };
 const undrawn = new Set(own.undrawn ?? []);
 for (const c of design.hardware.components) {
 if (typeOf.get(c.id) !== c.type) continue;
 if (BLOCKS[c.id] && !(c.id in blocks)) blocks[c.id] = BLOCKS[c.id];
 if (UNDRAWN.includes(c.id)) undrawn.add(c.id);
 }
 return { ...design, layout: { ...own, blocks, undrawn: [...undrawn].sort() } };
}
