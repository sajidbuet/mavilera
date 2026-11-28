// sap-1/design-drawing.js -- the drawing the SAP-1 datapath editor edits over (2026-11-22, the author's request: the editor's drawing
// should look like the simulator's): the bus view's own arrangement (src/arch/sap-1/ui/layout.js: the W bus across the middle, the fetch
// units above it, the arithmetic units below, the controller-sequencer at the left with the clock above it, the control wires routed
// over and under the rows) turned into a geometry of the form of content/geometry/*.json (cm, y up; 40 drawing units a cm, so that the
// editor draws it at the bus view's own size), each wire carrying the design's net, so that src/hdl/design-geometry.js can lock it as it
// locks the single-cycle processor's drawing. `simulatorLayout(design, shipped)` maps the design's components to the units by name and
// type (the shipped design's): a unit a component of that name and type no longer exists for is hidden with its wires, and a unit the
// student builds again under its name comes back in its place. The parts inside a unit (the slices, the incrementer of the PC, the stop
// logic) are listed but not drawn, as in the simulator. The binary display has no component and is not drawn. No DOM.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { BUS, UNITS, PORTS, CELLS, WIRES, DOTS } from './ui/layout.js';
import { SAP1_STRINGS } from './strings.js';

const PX = 40; // the bus view's pixels (its drawing units) per cm of the geometry: datapath.js draws 40 units a cm
const at = ([x, y]) => [x / PX, -y / PX];

/** The unit each component of the shipped design is drawn as (an element of the drawing), and the parts drawn inside a unit. */
export const BLOCKS = Object.freeze({ w_bus: 'BUS', pc: 'PC', mar: 'MAR', ram: 'RAM', ir: 'IR', a: 'A', b: 'B', alu: 'ALU', out: 'OUT',
  control: 'CTRL', ring: 'CTRL', run_g: 'CLKG' });
export const UNDRAWN = Object.freeze(['bus_lo', 'one4', 'pc_inc', 'pc_w', 'ir_op', 'ir_addr', 'ir_w', 'ring_hi', 'ring_lo', 'ring_next', 't4', 'unknown', 'bad']);

// the net of each data stub and side link of the bus view (layout.js STUBS and LINKS), by the design's names
const DATA = { 'IR.in': 'bus', 'IR.out': 'ir_bus', 'RAM.out': 'ram_out', 'MAR.in': 'bus', 'PC.out': 'pc_bus', 'OUT.in': 'bus', 'B.in': 'bus',
  'ALU.out': 'alu_y', 'A.in': 'bus', 'A.out': 'A', 'MAR.RAM': 'MAR', 'IR.CTRL': 'op', 'A.ALU': 'A', 'B.ALU': 'B' };
// the clock lines: the clock and the clear are implicit in the design (no unit's connections name them), and an enable drives the bus
// part, not the unit it is drawn into: these wires are kept while both of their units are (`fixed`)
const CLOCK_NET = { CLK: 'clk', nCLK: 'clk', CLR: 'reset', nCLR: 'reset', nHLT: 'HLT' };
const ENABLES = new Set(['Ep', 'Ea', 'CE', 'Eu', 'Ei']);

let cached = null;
/** The base drawing (geometry form), made once. */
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
      if (!DATA[key]) continue; // the output register to the display: no component draws the display
      wires.push({ id: `sb-${key}`, style: 'bus', arrow: true, points: w.points.map(at), signal: DATA[key], labels: [] });
    } else if (w.kind === 'control') {
      wires.push({ id: `sb-ctl-${w.signal}`, style: 'ctrl', arrow: true, points: w.points.map(at), signal: w.signal, labels: [], ...(ENABLES.has(w.signal) ? { fixed: true } : {}) });
    } else if (w.kind === 'clock') {
      const net = CLOCK_NET[w.signal];
      wires.push({ id: `sb-${w.id}`, style: 'wire', arrow: false, points: w.points.map(at), signal: net, labels: [], ...(net === 'HLT' ? {} : { fixed: true }) });
    }
  }
  // the names: each control and clock input inside its unit, and each cell of the control word in the controller
  const labels = [];
  for (const p of PORTS) labels.push({ type: 'label', style: 'sig', at: at([p.x, p.side === 'top' ? p.y + 4 : p.y - 4]), anchor: p.side === 'top' ? 'north' : 'south', text: p.name });
  for (const [name, c] of Object.entries(CELLS)) labels.push({ type: 'label', style: 'sig', at: at([c.cx, c.side === 'top' ? c.y + 4 : c.y + c.h - 4]), anchor: c.side === 'top' ? 'north' : 'south', text: name });
  cached = Object.freeze({ profile: 'sap1', units: 'cm', y_up: true, pics: {}, elements, labels, wires, junctions: DOTS.map(at), control: [], figures: {} });
  return cached;
}

/**
 * The design as the editor draws it: its layout with the units of the simulator's drawing for the components that are the shipped ones
 * (same name and type), and the parts inside them listed as not drawn. A layout of the design's own (blocks, undrawn) is kept first.
 * The design itself is not changed.
 */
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
