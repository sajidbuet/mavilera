// hdl-design-geometry.test.mjs -- the drawing of a design (HDL Design Studio roadmap §9.6 step 2): the symbols of the library's types
// (src/hdl/symbols.js), the router (src/hdl/route.js) and the drawing (src/hdl/design-geometry.js), over the locked single-cycle drawing
// and from nothing; the layout operations place and unplace (src/hdl/graph-edit.js) and the layout record's checks (src/hdl/design.js).
// The drawing rules checked: every pin of a drawn component reached by a wire of its net or by a named stub, no wire through a
// component, wires horizontal and vertical, two nets never run along each other, junctions where branches start; and the design is
// never changed by drawing it.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LIBRARY } from '../src/hdl/library.js';
import { validateDesign, serialiseDesign, migrateDesign, DESIGN_FORMAT } from '../src/hdl/design.js';
import { applyGraphEdit, GraphEditError } from '../src/hdl/graph-edit.js';
import { symbolOf, GRID, muxPicName } from '../src/hdl/symbols.js';
import { designGeometry } from '../src/hdl/design-geometry.js';
import { Router } from '../src/hdl/route.js';
import { muxPorts, checkJunctions, elementOutline } from '../src/ui/schematic.js';
import { PROFILES } from '../src/core/profiles.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const text = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const TABLES = JSON.parse(text('content', 'data', 'ch06-tables.json'));
const SINGLE = migrateDesign(JSON.parse(text('content', 'designs', 'riscv-single.json')), TABLES, { isa: PROFILES.ch06.isa });
const CH06 = JSON.parse(text('content', 'geometry', 'ch06.json'));
const EPS = 1e-6;
const run = (d, ...ops) => ops.reduce((x, op) => applyGraphEdit(x, op), d);
const onGrid = (v) => Math.abs(v / GRID - Math.round(v / GRID)) < 1e-6;
const same = (p, q) => Math.abs(p[0] - q[0]) < EPS && Math.abs(p[1] - q[1]) < EPS;

// --- the drawing rules ------------------------------------------------------------------------------------------------------------
const onSeg = (p, a, b) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) < EPS
  && p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
const onOutline = (p, poly) => poly.some((a, k) => onSeg(p, a, poly[(k + 1) % poly.length]));
const segs = (pts) => pts.slice(1).map((b, k) => [pts[k], b]);
const boxOf = (poly) => [Math.min(...poly.map((p) => p[0])), Math.min(...poly.map((p) => p[1])), Math.max(...poly.map((p) => p[0])), Math.max(...poly.map((p) => p[1]))];
/** Does the segment a-b pass through the inside of box b (shrunk by m)? */
const through = (a, b, bx, m = 0.02) => Math.max(a[0], b[0]) > bx[0] + m && Math.min(a[0], b[0]) < bx[2] - m && Math.max(a[1], b[1]) > bx[1] + m && Math.min(a[1], b[1]) < bx[3] - m;

/** The problems of the drawn parts of a result (only the generated wires and stubs: the base drawing is the book's). */
function drawingProblems(design, r) {
  const out = [];
  const g = r.geometry;
  const mine = g.wires.filter((w) => w.id.startsWith('dsw-'));
  for (const w of mine) {
    for (const [a, b] of segs(w.points)) if (!(Math.abs(a[0] - b[0]) < EPS || Math.abs(a[1] - b[1]) < EPS)) out.push(`${w.id}: a slanted segment`);
    for (const p of w.points) if (!onGrid(p[0]) || !onGrid(p[1])) out.push(`${w.id}: point ${p} off the grid`);
    for (const e of g.elements) {
      const bx = boxOf(elementOutline(g, e));
      for (const [a, b] of segs(w.points)) if (through(a, b, bx)) out.push(`${w.id} passes through ${e.id}`);
    }
  }
  // two nets never run along each other (a shared stretch of a segment)
  const all = g.wires;
  for (const w of mine) {
    for (const o of all) {
      if (o === w || o.signal === w.signal) continue;
      for (const [a, b] of segs(w.points)) for (const [c, d] of segs(o.points)) {
        const hz = Math.abs(a[1] - b[1]) < EPS && Math.abs(c[1] - d[1]) < EPS && Math.abs(a[1] - c[1]) < EPS;
        const vt = Math.abs(a[0] - b[0]) < EPS && Math.abs(c[0] - d[0]) < EPS && Math.abs(a[0] - c[0]) < EPS;
        const span = (u, v, s, t) => Math.min(Math.max(u, v), Math.max(s, t)) - Math.max(Math.min(u, v), Math.min(s, t));
        if ((hz && span(a[0], b[0], c[0], d[0]) > EPS) || (vt && span(a[1], b[1], c[1], d[1]) > EPS)) out.push(`${w.id} runs along ${o.id}`);
      }
    }
  }
  // every connected pin of a drawn component is reached: an end of a wire of its net, or of a control stub of its net
  const hw = design.hardware;
  const implicit = new Set([hw.clock, hw.reset]);
  for (const [cid, eid] of Object.entries(r.elementOf)) {
    const comp = hw.components.find((c) => c.id === cid);
    const e = g.elements.find((x) => x.id === eid);
    const pic = g.pics[e.type];
    if (!pic?.anchors || !eid.length || !String(e.type).match(/^(mux\dg|ds-)/)) continue; // a block of the base drawing: the book's
    for (const [port, net] of Object.entries(comp.connect ?? {})) {
      if (implicit.has(net)) continue;
      const at = [e.at[0] + pic.anchors[port][0], e.at[1] + pic.anchors[port][1]];
      const reached = g.wires.some((w) => w.signal === net && (same(w.points[0], at) || same(w.points.at(-1), at)))
        || g.control.some((c) => c.signal === net && c.points.some((p) => same(p, at)));
      if (!reached) out.push(`${cid}.${port} (${net}) is reached by nothing`);
    }
  }
  const j = checkJunctions(g.wires, g.junctions, g.control);
  if (j.wrong.length) out.push(`junctions joining nothing: ${JSON.stringify(j.wrong)}`);
  if (j.missing.length) out.push(`branches without a junction: ${JSON.stringify(j.missing)}`);
  // no two elements overlap
  for (let a = 0; a < g.elements.length; a++) for (let b = a + 1; b < g.elements.length; b++) {
    const [p, q] = [boxOf(elementOutline(g, g.elements[a])), boxOf(elementOutline(g, g.elements[b]))];
    if (Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > EPS && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > EPS) out.push(`${g.elements[a].id} overlaps ${g.elements[b].id}`);
  }
  return out;
}

// --- a design from nothing: a small accumulator machine ---------------------------------------------------------------------------
function machine() {
  return {
    format: DESIGN_FORMAT,
    hardware: {
      clock: 'clk', reset: 'rst',
      nets: [{ name: 'clk', width: 1, input: true }, { name: 'rst', width: 1, input: true }, { name: 'din', width: 8, input: true },
        { name: 'acc', width: 8 }, { name: 'sum', width: 8 }, { name: 'nxt', width: 8 }, { name: 'bit0', width: 1 }, { name: 'pick', width: 1 }, { name: 'load', width: 1 }],
      components: [
        { id: 'A', type: 'register', params: { width: 8, enable: true }, connect: { d: 'nxt', en: 'load', q: 'acc' } },
        { id: 'add', type: 'adder', params: { width: 8 }, connect: { a: 'acc', b: 'din', y: 'sum' } },
        { id: 'm', type: 'mux', params: { width: 8, inputs: 2 }, connect: { in0: 'sum', in1: 'din', sel: 'pick', y: 'nxt' } },
        { id: 'b0', type: 'slice', params: { inWidth: 8, width: 1, lsb: 0 }, connect: { in: 'acc', out: 'bit0' } },
        { id: 'ctl', type: 'table_decoder', params: { form: 'pattern-rows', table: 'ctl', inputs: [{ name: 'x', width: 1 }], outputs: [{ name: 'pick', width: 1 }, { name: 'load', width: 1 }] }, connect: { x: 'bit0', pick: 'pick', load: 'load' } },
      ],
      tables: { ctl: [{ x: '0', pick: '0', load: '1' }, { x: '1', pick: '1', load: '1' }] },
    },
    layout: {},
  };
}

test('symbols: every library type has one, with an anchor and a side for each port, on the grid; a multiplexer is a numbered trapezoid the drawing tools know', () => {
  const samples = {
    register: { width: 8, enable: true, clear: true }, adder: { width: 8 }, mux: { width: 8, inputs: 3 }, constant: { width: 8, value: 4 },
    slice: { inWidth: 8, width: 1, lsb: 0 }, concat: null, extend: null, gate: null, comparator: null, alu: null, immediate_generator: null,
    table_decoder: { form: 'pattern-rows', table: 't', inputs: [{ name: 'x', width: 1 }], outputs: [{ name: 'y', width: 1 }] },
  };
  let n = 0;
  for (const [type, params] of Object.entries(samples)) {
    if (!params) continue;
    const s = symbolOf({ id: `c_${type}`, type, params }, LIBRARY);
    const ports = LIBRARY[type].ports(params);
    assert.deepEqual(Object.keys(s.anchors).sort(), ports.map((p) => p.name).sort(), type);
    for (const [k, [x, y]] of Object.entries(s.anchors)) {
      assert.ok(onGrid(x) && onGrid(y), `${type}.${k} on the grid`);
      assert.ok(['left', 'right', 'bottom', 'top'].includes(s.sides[k]));
      assert.ok(onOutline([x, y], s.outline), `${type}.${k} on the outline`);
    }
    n++;
  }
  assert.ok(n >= 6);
  for (const k of [2, 3, 4, 9]) {
    const s = symbolOf({ id: 'm', type: 'mux', params: { width: 4, inputs: k } }, LIBRARY);
    assert.equal(s.pic, muxPicName(k));
    const g = { pics: { [s.pic]: s }, elements: [{ id: 'm', type: s.pic, at: [1, 1] }] };
    assert.deepEqual(muxPorts(g).get('m').map((p) => p.index), Array.from({ length: k }, (_, i) => i));
  }
  assert.equal(muxPicName(12), null);
  const wide = symbolOf({ id: 'm', type: 'mux', params: { width: 4, inputs: 12 } }, LIBRARY);
  assert.equal(Object.keys(wide.anchors).length, 14);
});

test('the router: a straight route, a detour round a block, a crossing at a right angle, never along another net, null beyond the limit', () => {
  const r = new Router([0, 0, 5, 5]);
  assert.deepEqual(r.route({ starts: [{ at: [0.5, 1] }], goals: [{ at: [3, 1] }], net: 'a' }), [[0.5, 1], [3, 1]]);
  r.block([1.5, 0.5, 2, 1.5]);
  const p = r.route({ starts: [{ at: [0.5, 1] }], goals: [{ at: [3, 1] }], net: 'a' });
  assert.ok(p.length > 2 && p.every(([x, y]) => !(x > 1.5 && x < 2 && y > 0.5 && y < 1.5)));
  r.lay([[2.5, 0], [2.5, 4]], 'v');
  const c = r.route({ starts: [{ at: [2, 3], dir: [1, 0] }], goals: [{ at: [3.5, 3] }], net: 'h' });
  assert.deepEqual(c, [[2, 3], [3.5, 3]], 'crosses straight');
  assert.equal(r.route({ starts: [{ at: [2.5, 0.5], dir: [0, 1] }], goals: [{ at: [2.5, 3.5] }], net: 'x', limit: 1 }), null);
  const along = r.route({ starts: [{ at: [2.5, 0.2] }], goals: [{ at: [2.5, 4.5] }], net: 'x' });
  assert.ok(along === null || along.every(([x], k, a) => k === 0 || !(Math.abs(x - 2.5) < EPS && Math.abs(a[k - 1][0] - 2.5) < EPS)), 'never along v');
});

test('over the locked single-cycle drawing: the shipped design is drawn exactly as the drawing, and the internal parts are listed as not drawn', () => {
  assert.deepEqual(validateDesign(SINGLE, LIBRARY).filter((p) => p.severity === 'error'), []);
  assert.deepEqual(SINGLE.layout.undrawn, ['four', 'g_mem_we', 'g_pcsel', 'g_reg_we', 'g_run', 'g_take_branch', 's_funct3', 's_instr30', 's_is_rtype', 's_op', 's_rd', 's_rs1', 's_rs2', 's_tsum_hi', 'tclr', 'zero1']);
  const before = serialiseDesign(SINGLE);
  const r = designGeometry(SINGLE, LIBRARY, { base: CH06 });
  assert.equal(serialiseDesign(SINGLE), before, 'drawing changes nothing');
  assert.deepEqual(r.geometry, CH06);
  assert.deepEqual(r.hidden, { elements: [], wires: [], control: [] });
  assert.deepEqual([r.autoPlaced, r.routed, r.stubs], [[], [], []]);
  assert.deepEqual(Object.keys(r.elementOf).sort(), Object.keys(SINGLE.layout.blocks).sort());
});

test('the jalr path taken out: its multiplexer, wires and stub are hidden, and the adder keeps a named pin; built again and placed, it is drawn as the drawing has it', () => {
  const start = run(SINGLE, { type: 'remove-component', id: 'tm' }, { type: 'remove-control', id: 'main_decoder', name: 'TargetSrc' }, { type: 'remove-net', name: 'TargetSrc' });
  const s = designGeometry(start, LIBRARY, { base: CH06 });
  assert.deepEqual(s.hidden, { elements: ['tm'], wires: ['pc_tm', 'rs1_tm', 'tm_tadd'], control: ['TargetSrc'] });
  assert.deepEqual(s.stubs, [{ net: 'target_base', at: [3.3, -2.4] }]);
  assert.deepEqual(drawingProblems(start, s), []);
  const built = run(start, { type: 'add-component', id: 'tm', componentType: 'mux', params: { width: 32, inputs: 2 } },
    { type: 'connect', id: 'tm', port: 'in0', net: 'pc' }, { type: 'connect', id: 'tm', port: 'in1', net: 'rs1_val' }, { type: 'connect', id: 'tm', port: 'y', net: 'target_base' },
    { type: 'add-control', id: 'main_decoder', name: 'TargetSrc', width: 1, value: 'x', net: 'TargetSrc' }, { type: 'connect', id: 'tm', port: 'sel', net: 'TargetSrc' });
  const unplaced = designGeometry(built, LIBRARY, { base: CH06 });
  assert.deepEqual(unplaced.autoPlaced, ['tm']);
  assert.deepEqual(drawingProblems(built, unplaced), []);
  const placed = run(built, { type: 'place', id: 'tm', at: [2.75, -2.4] });
  assert.equal(serialiseDesign(placed.hardware), serialiseDesign(built.hardware), 'a place never changes the hardware');
  const r = designGeometry(placed, LIBRARY, { base: CH06 });
  assert.deepEqual(r.autoPlaced, []);
  const wires = Object.fromEntries(r.geometry.wires.filter((w) => w.id.startsWith('dsw-')).map((w) => [w.signal, w.points]));
  assert.deepEqual(wires, { pc: [[2.25, 0], [2.25, -2.15], [2.45, -2.15]], rs1_val: [[1.95, -2.65], [2.45, -2.65]], target_base: [[3.05, -2.4], [3.3, -2.4]] });
  assert.deepEqual(r.stubs, [{ net: 'TargetSrc', comp: 'tm', port: 'sel' }, { net: 'rs1_val', comp: 'tm', port: 'in1' }]);
  assert.deepEqual(r.geometry.control.at(-1), { signal: 'TargetSrc', points: [[2.75, -3.6], [2.75, -3.1]], place: 'below' });
  assert.deepEqual(drawingProblems(placed, r), []);
  assert.deepEqual(designGeometry(placed, LIBRARY, { base: CH06 }), r, 'the same drawing every time');
});

test('a port disconnected from a drawn block hides the wire that ended on it', () => {
  const d = run(SINGLE, { type: 'disconnect', id: 'alu', port: 'a' });
  const r = designGeometry(d, LIBRARY, { base: CH06 });
  assert.ok(r.hidden.wires.includes('rd1_alu'), JSON.stringify(r.hidden));
  assert.equal(r.hidden.elements.length, 0);
});

test('from nothing: every component drawn by its symbol, every connection a wire or a named stub, control signals as stubs, the clock and reset not drawn', () => {
  const d = machine();
  assert.deepEqual(validateDesign(d, LIBRARY).filter((p) => p.severity === 'error'), []);
  const r = designGeometry(d, LIBRARY);
  assert.deepEqual(r.autoPlaced, ['A', 'add', 'm', 'b0', 'ctl']);
  assert.deepEqual(drawingProblems(d, r), []);
  assert.ok(r.geometry.control.some((c) => c.signal === 'pick') && r.geometry.control.some((c) => c.signal === 'load'));
  assert.equal(r.geometry.wires.some((w) => w.signal === 'clk' || w.signal === 'rst'), false);
  assert.ok(r.stubs.some((s) => s.net === 'din'), 'a module input is a named stub');
  // placed in a sensible arrangement, the data connections are wires
  const placed = run(d, { type: 'place', id: 'add', at: [0, 0] }, { type: 'place', id: 'm', at: [3, 0] }, { type: 'place', id: 'A', at: [5.5, 0] },
    { type: 'place', id: 'b0', at: [9, -2] }, { type: 'place', id: 'ctl', at: [12, -2] });
  const p = designGeometry(placed, LIBRARY);
  assert.deepEqual(p.autoPlaced, []);
  assert.deepEqual(drawingProblems(placed, p), []);
  for (const net of ['sum', 'nxt', 'acc', 'bit0']) assert.ok(p.geometry.wires.some((w) => w.signal === net && !w.labels.length), `${net} routed`);
});

test('random places: the drawing rules hold wherever the components stand (200 arrangements, a seeded generator)', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
  const d0 = machine();
  let routedTotal = 0;
  for (let k = 0; k < 200; k++) {
    let d = d0;
    const taken = [];
    for (const c of d0.hardware.components) {
      let at;
      for (let t = 0; t < 50; t++) {
        at = [Math.round(rnd() * 240) / 20, Math.round(rnd() * 160) / 20];
        if (!taken.some(([x, y]) => Math.abs(x - at[0]) < 3 && Math.abs(y - at[1]) < 2.5)) break;
      }
      taken.push(at);
      d = applyGraphEdit(d, { type: 'place', id: c.id, at });
    }
    const r = designGeometry(d, LIBRARY, { routeLimit: 40 }); // no length limit: how often the router finds a way
    const problems = drawingProblems(d, r);
    assert.deepEqual(problems, [], `arrangement ${k}: ${JSON.stringify(d.layout.placed)}`);
    routedTotal += r.routed.length;
  }
  assert.equal(routedTotal, 1000, 'every connection routed when length is no limit');
});

test('layout operations and checks: place and unplace refuse what is not a place; the layout record names components only; removal and renaming keep it in step', () => {
  const d = machine();
  const refuse = (op, code) => assert.throws(() => applyGraphEdit(d, op), (e) => e instanceof GraphEditError && e.code === code);
  refuse({ type: 'place', id: 'A', at: [1] }, 'bad-place');
  refuse({ type: 'place', id: 'A', at: [1, Infinity] }, 'bad-place');
  refuse({ type: 'place', id: 'nobody', at: [1, 1] }, 'unknown-component');
  refuse({ type: 'unplace', id: 'A' }, 'not-placed');
  const p = applyGraphEdit(d, { type: 'place', id: 'A', at: [1.03, 2.01] });
  assert.deepEqual(p.layout.placed.A, { at: [1.05, 2] }, 'on the grid');
  assert.equal(applyGraphEdit(p, { type: 'unplace', id: 'A' }).layout.placed.A, undefined);
  assert.deepEqual(applyGraphEdit(p, { type: 'rename-component', id: 'A', to: 'acc_reg' }).layout.placed, { acc_reg: { at: [1.05, 2] } });
  assert.equal(applyGraphEdit(p, { type: 'remove-component', id: 'A' }).layout.placed.A, undefined);
  const codes = (x) => validateDesign(x, LIBRARY).map((q) => q.code);
  assert.ok(codes({ ...d, layout: { placed: { ghost: { at: [0, 0] } } } }).includes('unknown-component'));
  assert.ok(codes({ ...d, layout: { placed: { A: { at: 'here' } } } }).includes('bad-layout'));
  assert.ok(codes({ ...d, layout: { placed: [] } }).includes('bad-layout'));
  assert.ok(codes({ ...d, layout: { undrawn: ['ghost'] } }).includes('unknown-component'));
  assert.ok(codes({ ...d, layout: { undrawn: 'A' } }).includes('bad-layout'));
  const u = run(SINGLE, { type: 'rename-component', id: 'four', to: 'k4' });
  assert.ok(u.layout.undrawn.includes('k4') && !u.layout.undrawn.includes('four'));
  assert.ok(!run(SINGLE, { type: 'remove-component', id: 'tclr' }).layout.undrawn.includes('tclr'));
});
