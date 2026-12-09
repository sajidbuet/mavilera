// hdl-sap1-design.test.mjs -- SAP-1 as a design (HDL Design Studio DS-4 step 4, roadmap §9.6): content/sap-1/designs/sap1.json, written by
// tools/make-design-sap1.mjs, run by src/arch/sap-1/design-sap1.js (DesignSap1) and held in lock-step with the bus view's model
// (src/arch/sap-1/bus-model.js BusModel) after every clock and every step back: the registers, the timing state, the clock and
// instruction counts, the stop and its message, the output, and what the clock did (the asserted control signals, the bus value and its
// driver, the loads, the control word). Programs: the templates, the exercises' starters, directed programs written here (every
// opcode, a row of OUTs, a byte that is no instruction, a program without HLT whose PC wraps) and 40 seeded random memory images. The
// W bus's conflict flag is 0 on every clock. Also: the design validates and lowers, the generator's --check, the drawing rules of
// test/hdl-design-geometry.test.mjs with every component placed, the emitted SystemVerilog equal to the lowered netlist on every named
// net in every cycle under Icarus Verilog and through native Yosys (skipped, saying so, without the tools), and deliberate faults.
// Simulation only: nothing here is evidence about hardware.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

import { LIBRARY } from '../src/hdl/library.js';
import { validateDesign, serialiseDesign } from '../src/hdl/design.js';
import { lower } from '../src/hdl/lower.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { applyGraphEdit } from '../src/hdl/graph-edit.js';
import { designGeometry } from '../src/hdl/design-geometry.js';
import { checkJunctions, elementOutline } from '../src/ui/schematic.js';
import { BusModel } from '../src/arch/sap-1/bus-model.js';
import { assemble, memoryImage } from '../src/arch/sap-1/language.js';
import { DesignSap1, designFrom, loadDesign } from '../src/arch/sap-1/design-sap1.js';
import { sap1Design, FILES, CON } from '../tools/make-design-sap1.mjs';
import { findTool, xorshift } from './hdl-emit-helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const text = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const FILE = JSON.parse(text('content', 'sap-1', 'designs', 'sap1.json'));
const SHIPPED = designFrom(FILE);
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---- the programs ------------------------------------------------------------------------------------------------------------------
const asm = (name, src) => {
  const p = assemble([{ name, text: src }]);
  assert.ok(p.ok, `${name}: ${JSON.stringify(p.diagnostics)}`);
  return { label: name, prog: p };
};
const image = (label, bytes) => ({ label, prog: { segments: [{ address: 0, bytes: Uint8Array.from(bytes) }], entry: 0 } });

function programs() {
  const out = [];
  const dir = join(ROOT, 'content', 'sap-1', 'templates');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.asm')).sort()) out.push(asm(`template ${f}`, readFileSync(join(dir, f), 'utf8')));
  const ex = JSON.parse(text('content', 'sap-1', 'exercises', 'index.json'));
  for (const e of ex.exercises ?? ex.items ?? []) {
    const file = typeof e === 'string' ? e : e.file;
    if (!file) continue;
    const x = JSON.parse(text('content', 'sap-1', 'exercises', file));
    out.push(asm(`exercise starter ${file}`, x.starter));
  }
  out.push(asm('every opcode', 'LDA a\nADD b\nSUB c\nOUT\nADD a\nOUT\nHLT\nORG 0DH\na: DB 200\nb: DB 100\nc: DB 7\n'));
  out.push(asm('a row of OUTs', 'LDA x\nOUT\nADD x\nOUT\nADD x\nOUT\nSUB y\nOUT\nSUB y\nOUT\nSUB y\nOUT\nHLT\nORG 0EH\nx: DB 85\ny: DB 255\n'));
  out.push(asm('a byte that is no instruction first', 'DB 30H\n'));
  out.push(asm('no instruction after an OUT', 'LDA x\nOUT\nDB 0D5H\nx: DB 9\n'));
  out.push(image('no HLT: the PC wraps', Array(16).fill(0x1f))); // ADD 15, sixteen times over: the program counter wraps from 15 to 0
  out.push(image('all zero: LDA 0 for ever', Array(16).fill(0)));
  const rnd = xorshift(0x5a9e1);
  const ops = [0x0, 0x1, 0x2, 0xe, 0x0, 0x1, 0x2, 0xe, 0xf];
  for (let k = 0; k < 40; k++) {
    const bytes = Array.from({ length: 16 }, () => {
      const r = rnd();
      const op = r % 23 === 0 ? 3 + (r >>> 8) % 11 : ops[(r >>> 4) % ops.length]; // now and then an opcode that is no instruction
      return (op << 4) | ((r >>> 12) & 0xf);
    });
    out.push(image(`random image ${k}`, bytes));
  }
  return out;
}
const PROGRAMS = programs();
const LIMIT = 400;

/** What both runners show, in one form: the signal lists as sets (the bus model lists them in its microprogram's order). */
const view = (m) => ({
  regs: { ...m.regs }, t: m.t, cycle: m.cycle, retired: m.retired, halted: m.halted, error: m.error, output: m.output, outBase: m.outBase,
  last: m.last && { t: m.last.t, signals: [...m.last.signals].sort(), bus: m.last.bus, driver: m.last.driver, loads: [...m.last.loads].sort(), word: m.last.word },
});

/** Lock-step forward to the stop (or LIMIT clocks), then back to the start; returns the clocks run and the conflicts seen. */
function lockstep(label, prog, create = (p) => SHIPPED.create(p)) {
  const m = new BusModel(prog); const d = create(prog);
  let clocks = 0; let conflicts = 0;
  const eq = (where) => assert.deepEqual(view(d), view(m), `${label}, ${where}`);
  eq('after reset');
  for (; clocks < LIMIT; clocks++) {
    const ra = m.step(); const rb = d.step();
    assert.equal(rb, ra, `${label}, clock ${clocks}: the step's result`);
    if (d.last?.conflict) conflicts++;
    eq(`after clock ${clocks}`);
    if (ra !== 'step') break;
  }
  const stopped = m.halted;
  let backs = 0;
  for (;;) {
    const a = m.back(); const b = d.back();
    assert.equal(b, a, `${label}, back ${backs}: whether there was a step`);
    if (!a) break;
    eq(`after back ${backs++}`);
  }
  return { clocks, conflicts, stopped, backs };
}

test('the design file is what the generator writes, validates with no problem at all, and keeps the ids the exercise gives (w_bus, ram, control)', () => {
  assert.equal(text('content', 'sap-1', 'designs', 'sap1.json'), serialiseDesign(FILES['sap1.json']()));
  const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'make-design-sap1.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(validateDesign(FILE, LIBRARY), []);
  assert.equal(FILE.profile, 'sap1');
  assert.deepEqual(FILE.hardware.isa, ['ADD', 'HLT', 'LDA', 'OUT', 'SUB']);
  const ids = new Set(FILE.hardware.components.map((c) => c.id));
  for (const id of ['w_bus', 'ram', 'control']) assert.ok(ids.has(id), id);
  const control = FILE.hardware.components.find((c) => c.id === 'control');
  assert.equal(control.params.form, 'pattern-rows');
  assert.deepEqual(control.params.outputs.map((o) => o.name), [...CON, 'HLT', 'known']);
  assert.match(FILE._copyright, /Apache License, Version 2\.0\. Rights class: content/);
  const cells = Object.values(Object.values(SHIPPED.netlist.modules)[0].cells);
  assert.ok(cells.length > 40);
  assert.deepEqual([...new Set(cells.filter((c) => c.type === '$mem_v2').map((c) => c.parameters.SIZE))], [16]);
});

test(`lock-step with the bus model after every clock and every step back: ${PROGRAMS.length} programs, the W bus never driven twice`, () => {
  let clocks = 0; let stopped = 0; let backs = 0;
  for (const { label, prog } of PROGRAMS) {
    const r = lockstep(label, prog);
    assert.equal(r.conflicts, 0, `${label}: the conflict flag was 1 on ${r.conflicts} clocks`);
    clocks += r.clocks; backs += r.backs; if (r.stopped) stopped++;
  }
  assert.ok(stopped >= 20 && stopped < PROGRAMS.length, `${stopped} of ${PROGRAMS.length} programs stop (the others run ${LIMIT} clocks)`);
  assert.ok(clocks > 2500 && backs > 2500, `${clocks} clocks, ${backs} steps back`);
});

test('every row of the control table is used, every bus driver drives and every register loads, and both kinds of stop occur', () => {
  const rows = new Set(); const drivers = new Set(); const loads = new Set(); const stops = new Set();
  for (const { prog } of PROGRAMS) {
    const d = SHIPPED.create(prog);
    for (let k = 0; k < LIMIT; k++) {
      const e = d.evaluate();
      const op = d.regs.IR >> 4;
      FILE.hardware.tables.control.forEach((r, i) => { if (r.T === (1 << (e.t - 1)).toString(2).padStart(6, '0') && (r.op === 'xxxx' || parseInt(r.op, 2) === op)) rows.add(i); });
      if (e.driver) drivers.add(e.driver);
      for (const [id] of e.loads) loads.add(id);
      const s = d.step();
      if (s === 'halt') { // the HLT row is read, not clocked: the runner halts on it after T3 (6n + 3 clocks)
        const T = d.ev.read('T').toString(2).padStart(6, '0'); const o = d.regs.IR >> 4;
        FILE.hardware.tables.control.forEach((r, i) => { if (r.T === T && r.HLT === '1' && parseInt(r.op, 2) === o) rows.add(i); });
      }
      if (s !== 'step') { stops.add(s); break; }
    }
  }
  assert.equal(rows.size, FILE.hardware.tables.control.length);
  assert.deepEqual([...drivers].sort(), ['A', 'ALU', 'IR', 'PC', 'RAM']);
  assert.deepEqual([...loads].sort(), ['A', 'B', 'IR', 'MAR', 'OUT', 'PC']);
  assert.deepEqual([...stops].sort(), ['error', 'halt']);
});

test('instruction steps: stepInstruction and backInstruction agree with the bus model\'s', () => {
  for (const { label, prog } of PROGRAMS.slice(0, 14)) {
    const m = new BusModel(prog); const d = SHIPPED.create(prog);
    for (let k = 0; k < 40; k++) {
      const a = m.stepInstruction(); const b = d.stepInstruction();
      assert.equal(b, a, label);
      assert.deepEqual(view(d), view(m), `${label}, instruction ${k}`);
      if (a !== 'step') break;
    }
    for (let k = 0; k < 50; k++) { const a = m.backInstruction(); const b = d.backInstruction(); assert.equal(b, a); assert.deepEqual(view(d), view(m), `${label}, back ${k}`); if (!a) break; }
  }
});

test('loading: the memory holds the image, reset returns to it, a program at another entry is refused, loadDesign reads the shipped file', async () => {
  const p = PROGRAMS.find((x) => x.label === 'every opcode').prog;
  const d = SHIPPED.create(p);
  assert.deepEqual([...d.mem], [...memoryImage(p)]);
  d.stepInstruction(); d.stepInstruction();
  d.reset();
  assert.deepEqual(view(d), view(new BusModel(p)));
  assert.throws(() => SHIPPED.create({ ...p, entry: 3 }), /address 0/);
  const fetchFn = async (u) => ({ ok: true, status: 200, json: async () => JSON.parse(readFileSync(fileURLToPath(u), 'utf8')), text: async () => readFileSync(fileURLToPath(u), 'utf8') });
  const loaded = await loadDesign('sap1', pathToFileURL(`${ROOT.replace(/[\\/]$/, '')}/`), fetchFn);
  assert.equal(serialiseDesign(loaded.design), serialiseDesign(FILE));
  assert.ok(loaded.create(p) instanceof DesignSap1);
  assert.throws(() => new DesignSap1(lower(clone(FILE), LIBRARY), FILE).load({ segments: [], entry: 1 }), /address 0/);
});

// ---- the drawing -------------------------------------------------------------------------------------------------------------------
const EPS = 1e-6;
const same = (p, q) => Math.abs(p[0] - q[0]) < EPS && Math.abs(p[1] - q[1]) < EPS;
const segs = (pts) => pts.slice(1).map((b, k) => [pts[k], b]);
const boxOf = (poly) => [Math.min(...poly.map((p) => p[0])), Math.min(...poly.map((p) => p[1])), Math.max(...poly.map((p) => p[0])), Math.max(...poly.map((p) => p[1]))];
const through = (a, b, bx, m = 0.02) => Math.max(a[0], b[0]) > bx[0] + m && Math.min(a[0], b[0]) < bx[2] - m && Math.max(a[1], b[1]) > bx[1] + m && Math.min(a[1], b[1]) < bx[3] - m;
const onGrid = (v) => Math.abs(v / 0.05 - Math.round(v / 0.05)) < 1e-6;
/** The drawing rules of test/hdl-design-geometry.test.mjs (a copy: that file's helper is not exported). */
function drawingProblems(design, r) {
  const out = [];
  const g = r.geometry;
  const mine = g.wires.filter((w) => w.id.startsWith('dsw-'));
  for (const w of mine) {
    for (const [a, b] of segs(w.points)) if (!(Math.abs(a[0] - b[0]) < EPS || Math.abs(a[1] - b[1]) < EPS)) out.push(`${w.id}: a slanted segment`);
    for (const p of w.points) if (!onGrid(p[0]) || !onGrid(p[1])) out.push(`${w.id}: point ${p} off the grid`);
    for (const e of g.elements) { const bx = boxOf(elementOutline(g, e)); for (const [a, b] of segs(w.points)) if (through(a, b, bx)) out.push(`${w.id} passes through ${e.id}`); }
  }
  for (const w of mine) {
    for (const o of g.wires) {
      if (o === w || o.signal === w.signal) continue;
      for (const [a, b] of segs(w.points)) for (const [c, d] of segs(o.points)) {
        const hz = Math.abs(a[1] - b[1]) < EPS && Math.abs(c[1] - d[1]) < EPS && Math.abs(a[1] - c[1]) < EPS;
        const vt = Math.abs(a[0] - b[0]) < EPS && Math.abs(c[0] - d[0]) < EPS && Math.abs(a[0] - c[0]) < EPS;
        const span = (u, v, s, t) => Math.min(Math.max(u, v), Math.max(s, t)) - Math.max(Math.min(u, v), Math.min(s, t));
        if ((hz && span(a[0], b[0], c[0], d[0]) > EPS) || (vt && span(a[1], b[1], c[1], d[1]) > EPS)) out.push(`${w.id} runs along ${o.id}`);
      }
    }
  }
  const hw = design.hardware;
  const implicit = new Set([hw.clock, hw.reset]);
  for (const [cid, eid] of Object.entries(r.elementOf)) {
    const comp = hw.components.find((c) => c.id === cid);
    const e = g.elements.find((x) => x.id === eid);
    const pic = g.pics[e.type];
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
  for (let a = 0; a < g.elements.length; a++) for (let b = a + 1; b < g.elements.length; b++) {
    const [p, q] = [boxOf(elementOutline(g, g.elements[a])), boxOf(elementOutline(g, g.elements[b]))];
    if (Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > EPS && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > EPS) out.push(`${g.elements[a].id} overlaps ${g.elements[b].id}`);
  }
  return out;
}

test('the drawing: every component at its own place (none in the row of unplaced ones), the drawing rules hold, the bus a horizontal bar', () => {
  const r = designGeometry(FILE, LIBRARY);
  assert.deepEqual(r.autoPlaced, []);
  assert.deepEqual(drawingProblems(FILE, r), []);
  assert.equal(Object.keys(r.elementOf).length, FILE.hardware.components.length);
  const bus = r.geometry.elements.find((e) => e.id === 'w_bus');
  const [xa, ya, xb, yb] = boxOf(elementOutline(r.geometry, bus));
  assert.ok(xb - xa > 5 * (yb - ya), 'the W bus is a long horizontal bar');
  const above = ['pc', 'mar', 'ram', 'ir'].map((id) => FILE.layout.placed[id].at[1]);
  const below = ['a', 'alu', 'b', 'out'].map((id) => FILE.layout.placed[id].at[1]);
  assert.ok(above.every((y) => y > 0) && below.every((y) => y < 0), 'fetch units above the bus, arithmetic below');
  assert.ok(['ring', 'control'].every((id) => FILE.layout.placed[id].at[0] < 0), 'the control at the left');
  assert.ok(r.routed.length >= 15, `${r.routed.length} connections routed`);
});

// ---- deliberate faults -------------------------------------------------------------------------------------------------------------
/** The first program on which a changed design leaves the bus model's lock-step (or that its runner refuses), or null. */
function caught(design) {
  let f;
  try { f = designFrom(design); } catch (e) { return `refused: ${e.message.split('\n')[0]}`; }
  for (const { label, prog } of PROGRAMS) {
    try {
      const r = lockstep(label, prog, (p) => f.create(p));
      if (r.conflicts) return `${label}: bus conflict`;
    } catch (e) { return `${label}: ${e.message.split('\n')[0].slice(0, 80)}`; }
  }
  return null;
}
const cell = (d, used, field, value) => { const r = d.hardware.tables.control.find((x) => x.used_by === used); r[field] = value; return d; };
const FAULTS = [
  ['ADD T6 without La (the sum is lost)', () => cell(clone(FILE), 'ADD T6', 'La', '0')],
  ['SUB T6 without Su (subtracts nothing: adds)', () => cell(clone(FILE), 'SUB T6', 'Su', '0')],
  ['fetch T3 also drives A onto the bus (two drivers)', () => cell(clone(FILE), 'fetch T3: memory state', 'Ea', '1')],
  ['OUT T4 loads OUT from the memory instead of A', () => cell(cell(clone(FILE), 'OUT T4', 'Ea', '0'), 'OUT T4', 'CE', '1')],
  ['HLT T4 without HLT (the clock keeps running)', () => cell(clone(FILE), 'HLT T4: stop the clock', 'HLT', '0')],
  ['LDA T4 not known (LDA is an error)', () => cell(clone(FILE), 'LDA T4', 'known', '0')],
  ['the bus enables of A and the ALU swapped', () => applyGraphEdit(applyGraphEdit(clone(FILE), { type: 'connect', id: 'w_bus', port: 'e1', net: 'Eu' }), { type: 'connect', id: 'w_bus', port: 'e3', net: 'Ea' })],
  ['the ALU subtracts A from B (operands swapped)', () => applyGraphEdit(applyGraphEdit(clone(FILE), { type: 'connect', id: 'alu', port: 'a', net: 'B' }), { type: 'connect', id: 'alu', port: 'b', net: 'A' })],
  ['MAR loads the whole bus\'s high nibble', () => { const d = clone(FILE); d.hardware.components.find((c) => c.id === 'bus_lo').params.lsb = 4; return d; }],
  ['the ring counter starts in T2', () => { const d = clone(FILE); d.hardware.components.find((c) => c.id === 'ring').params.resetValue = 2; return d; }],
  ['the PC counts by 2', () => { const d = clone(FILE); d.hardware.components.find((c) => c.id === 'one4').params.value = 2; return d; }],
];
for (const [name, make] of FAULTS) {
  test(`deliberate fault caught: ${name}`, () => {
    const why = caught(make());
    assert.ok(why, 'the changed design should leave the lock-step on some program');
  });
}

test('the conflict flag reports two drivers: with the fault "fetch T3 also drives A", the flag is 1 in T3', () => {
  const f = designFrom(cell(clone(FILE), 'fetch T3: memory state', 'Ea', '1'));
  const d = f.create(PROGRAMS[0].prog);
  d.step(); d.step();
  assert.equal(d.t, 3);
  assert.equal(d.evaluate().conflict, true);
});

// ---- the emitted SystemVerilog: Icarus and Yosys -------------------------------------------------------------------------------------
const iverilog = findTool('iverilog');
const vvp = findTool('vvp');
const yosys = findTool('yosys');
const skipI = !iverilog ? 'Icarus Verilog (iverilog) not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : !vvp ? 'vvp not found' : false;
const skipY = yosys ? false : 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)';
const WORK = skipI && skipY ? null : mkdtempSync(join(tmpdir(), 'mavilera-sap1-'));
const emitted = emitSystemVerilog(FILE, LIBRARY);
const NETS = FILE.hardware.nets.map((n) => n.name).filter((n) => n !== 'clk' && n !== 'reset');
const RTL_PROGRAMS = PROGRAMS.filter((p) => /template|every opcode|row of OUTs|wraps|random image [0-3]$/.test(p.label));
const hex = (bytes) => `${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('\n')}\n`;
/** The netlist after the reset edge, the program in its memory. */
function fresh(netlist, memOf, prog) {
  const ev = new Evaluator(netlist);
  const img = memoryImage(prog);
  const mem = memOf(ev);
  for (let i = 0; i < 16; i++) mem.set(i, img[i]);
  ev.poke('clk', 0); ev.poke('reset', 1); ev.settle(); ev.clock(); ev.poke('reset', 0); ev.settle();
  return ev;
}
const CYCLES = 120;

let build = null;
if (!skipI) {
  const dir = join(WORK, 'icarus');
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'tb.sv'), `// testbench written by test/hdl-sap1-design.test.mjs
module tb;
  logic clk = 1'b0;
  logic reset = 1'b1;
  integer cnt = 0;
  ${emitted.top} dut (.clk(clk), .reset(reset));
  always #5 clk = ~clk;
  initial begin
    @(posedge clk);
    #1 reset = 1'b0;
  end
  // one line one time unit before each rising edge after the reset edge
  always @(negedge clk) begin
    #4;
    if (!reset) begin
      $display("S ${NETS.map(() => '%h').join(' ')}", ${NETS.map((n) => `dut.${n}`).join(', ')});
      cnt = cnt + 1;
      if (cnt == ${CYCLES}) $finish;
    end
  end
endmodule
`);
  const files = [...emitted.files.map((f) => f.name), 'tb.sv'];
  const r = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...files], { cwd: dir, env: iverilog.env, encoding: 'utf8' });
  build = { dir, status: r.status, messages: `${r.stdout}${r.stderr}`.split(/\r?\n/).filter(Boolean) };
}

test('SAP-1: iverilog -g2012 -Wall compiles the emitted files and the testbench without a message', { skip: skipI }, () => {
  assert.equal(build.status, 0, build.messages.join('\n'));
  assert.deepEqual(build.messages, []);
});

test(`SAP-1: emitted RTL (Icarus) equals the lowered netlist on all ${NETS.length} nets in each of ${CYCLES} cycles, ${RTL_PROGRAMS.length} programs`, { skip: skipI }, (t) => {
  assert.equal(build.status, 0);
  let values = 0;
  RTL_PROGRAMS.forEach(({ label, prog }, k) => {
    const dir = join(WORK, `icarus-${k}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'program.hex'), hex(memoryImage(prog)));
    const r = spawnSync(vvp.exe, [join(build.dir, 'sim.vvp')], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 26 });
    assert.equal(r.status, 0, `${label}: vvp: ${(r.stderr || r.stdout).slice(0, 400)}`);
    const rows = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('S ')).map((l) => l.slice(2).split(' '));
    assert.equal(rows.length, CYCLES, label);
    const ev = fresh(SHIPPED.netlist, (e) => e.memories.get('ram'), prog);
    rows.forEach((row, c) => {
      NETS.forEach((n, i) => {
        assert.ok(!/[xz]/i.test(row[i]), `${label}, cycle ${c}: ${n} is ${row[i]} under Icarus`);
        assert.equal(parseInt(row[i], 16), ev.read(n), `${label}, cycle ${c}: net ${n}`);
        values++;
      });
      ev.clock();
    });
  });
  t.diagnostic(`${RTL_PROGRAMS.length} programs, ${values} net values compared`);
});

let full = null;
if (!skipY) {
  const dir = join(WORK, 'yosys');
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'program.hex'), '00\n'.repeat(16));
  const names = emitted.files.map((f) => f.name);
  writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top ${emitted.top}\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
  const r = spawnSync(yosys.exe, ['-q', '-s', 'elab.ys'], { cwd: dir, env: yosys.env, encoding: 'utf8', timeout: 180000 });
  full = r.status !== 0 ? { error: `yosys exited with ${r.status}: ${(r.stderr || r.stdout || '').slice(0, 1200)}` } : { json: JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')), stderr: r.stderr };
}

test(`SAP-1: emitted RTL through native Yosys equals the lowered netlist on all ${NETS.length} nets in each of ${CYCLES} cycles, ${RTL_PROGRAMS.length} programs`, { skip: skipY }, (t) => {
  assert.equal(full.error, undefined, full.error);
  assert.equal(full.stderr, '', 'no warning from Yosys');
  let values = 0;
  for (const { label, prog } of RTL_PROGRAMS) {
    const evY = fresh(full.json, (e) => { const hits = [...e.memories.entries()].filter(([n]) => /u_ram/.test(n)); assert.equal(hits.length, 1); return hits[0][1]; }, prog);
    const evL = fresh(SHIPPED.netlist, (e) => e.memories.get('ram'), prog);
    for (let c = 0; c < CYCLES; c++) {
      for (const n of NETS) { assert.equal(evY.read(n), evL.read(n), `${label}, cycle ${c}: net ${n}`); values++; }
      evY.clock(); evL.clock();
    }
  }
  t.diagnostic(`${RTL_PROGRAMS.length} programs, ${values} net values compared`);
});
