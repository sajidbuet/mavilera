// hdl-divider.test.mjs -- DS-3b step 6b (HDL Design Studio roadmap §9.5, decision D6): the library part `divider`, the sequential
// radix-2 restoring shift-subtract divider for div, divu, rem and remu that replaces the combinational divider of `muldiv` in the
// processor design (step 6b-2). Each check is made on the one-component design of tinyDesign (test/hdl-emit-helpers.mjs):
//   - the reference is written here from the RISC-V rules with BigInt (`refDivide`) and, for the reference itself, compared with the
//     instruction-level simulator (src/core/iss.js, profile rv32im) on every pair of a corner list and with the table of hand cases;
//   - the timing contract of the part (documented in src/hdl/library.js) is checked against literal numbers (33 edges from start to
//     result for 32 bits, busy in 32 cycles, done in one) and against `Model`, a cycle-accurate model of the contract that has no
//     algorithm in it (it asks `refDivide` for the result and counts cycles);
//   - the lowered netlist run by the evaluator: all four operations on every pair of corner operands (0, 1, -1, 2^(w-1)-1, -2^(w-1),
//     all ones, every power of two and its negative), a seeded random set (DIVIDER_SWEEP=1: 20,000 pairs per operation instead of
//     5,000), every pair of the widths 2 to 6 and 8 bits, a width that is not a power of two (12), a start while busy, a start in the
//     done cycle, a reset in the middle of a division at every cycle and a long seeded random walk with random resets;
//   - the emitted SystemVerilog under Icarus Verilog (-Wall clean) equal to the evaluator cycle by cycle on busy, done and y, on every
//     pair of a smaller corner list and a seeded random subset, and a random walk with resets; the same through Yosys (the elaborated
//     netlist run by the evaluator; `synth -noabc` flattened: no latch, no multiple driver, `check -assert`, and its written Verilog
//     simulated by Icarus, equal to the evaluator);
//   - deliberate faults of the emitted text and of the lowered netlist, each caught by the same checks;
//   - the part is small: no `$div`, `$mod` or `$mul` cell and no `/`, `%` or `*` in the emitted module.
// The tests that need Icarus Verilog or Yosys are skipped, saying why, without them (PATH or the OSS CAD Suite). Simulation only:
// nothing here is evidence about hardware, and nothing is claimed about the book's RTL.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { validateDesign } from '../src/hdl/design.js';
import { validate, CELL_TYPES, SEQUENTIAL_TYPES } from '../src/hdl/netlist.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { assemble } from '../src/asm/assembler.js';
import { Hart } from '../src/core/iss.js';
import { tinyDesign, xorshift, findTool } from './hdl-emit-helpers.mjs';

const SWEEP = process.env.DIVIDER_SWEEP === '1';
const N_RANDOM = SWEEP ? 20000 : 5000; // random operand pairs per operation (width 32, evaluator)
const OPS = ['div', 'divu', 'rem', 'remu']; // op = funct3[1:0]: 0 1 2 3

// ---- the reference, from the RISC-V rules, and the model of the contract ------------------------------------------------------------------------

/** What div (op 0), divu (1), rem (2) or remu (3) gives for the `w`-bit operands a and b: the rules of RV32M with BigInt arithmetic (division truncates towards zero). */
function refDivide(op, a, b, w) {
  const M = 1n << BigInt(w); const half = M >> 1n;
  const A = BigInt(a); const B = BigInt(b);
  const signed = op === 0 || op === 2;
  const sg = (x) => (x >= half ? x - M : x);
  let q; let r;
  if (B === 0n) { q = M - 1n; r = A; } // division by zero: all ones, the dividend
  else if (signed) {
    const x = sg(A); const y = sg(B);
    if (x === -half && y === -1n) { q = x; r = 0n; } // overflow: -2^(w-1) / -1
    else { q = x / y; r = x % y; } // BigInt: quotient towards zero, remainder of the dividend's sign
  } else { q = A / B; r = A % B; }
  return BigInt.asUintN(w, op >= 2 ? r : q);
}

/**
 * The contract of the part, cycle by cycle, with no algorithm: phase 0 idle, 1 to w busy, w + 1 done. A start is taken only in phase
 * 0 (a start while busy or in the done cycle is ignored); y is the last result (0 after a reset) and is not defined while busy.
 */
class Model {
  constructor(w) { this.w = w; this.clear(); }
  clear() { this.phase = 0; this.y = 0n; this.pending = 0n; }
  get busy() { return this.phase >= 1 && this.phase <= this.w ? 1 : 0; }
  get done() { return this.phase === this.w + 1 ? 1 : 0; }
  advance(c) {
    if (c.reset) { this.clear(); return; }
    if (this.phase === 0) { if (c.start) { this.pending = refDivide(c.op, c.a, c.b, this.w); this.phase = 1; } }
    else if (this.phase <= this.w) { this.phase++; if (this.phase === this.w + 1) this.y = this.pending; }
    else this.phase = 0;
  }
}

// ---- the one-component design, run by the evaluator -------------------------------------------------------------------------------------------

const hex = (v) => BigInt(v).toString(16);

/** The one-component design of the divider of `w` bits, lowered and checked: {design, netlist}. */
function lowered(w) {
  const { design } = tinyDesign('divider', { width: w }, `divider${w}`);
  assert.deepEqual(validateDesign(design, LIBRARY).filter((p) => p.severity === 'error'), [], `the divider of ${w} bits alone is a valid design`);
  const netlist = lower(design, LIBRARY);
  assert.deepEqual(validate(netlist), [], 'it lowers to a valid netlist');
  return { design, netlist };
}

/** A netlist (or Yosys JSON with its top) run by the evaluator: inputs `i_*` and `reset`, outputs `o_busy`, `o_done`, `o_y`. */
class Unit {
  constructor(netlist, top) { this.ev = new Evaluator(netlist, top); this.ev.poke('clk', 0); }
  in(o) { for (const [k, v] of Object.entries(o)) this.ev.poke(k === 'reset' ? 'reset' : `i_${k}`, v); this.ev.settle(); }
  edge() { this.ev.clock(); }
  get busy() { return this.ev.read('o_busy'); }
  get done() { return this.ev.read('o_done'); }
  get y() { return this.ev.read('o_y'); }
  /** One reset edge, then reset released, start low. */
  reset() { this.in({ reset: 1, start: 0 }); this.edge(); this.in({ reset: 0 }); }
}
const unitOf = (w) => new Unit(lowered(w).netlist);

// ---- operands ---------------------------------------------------------------------------------------------------------------------------------

/** Corner operands of width w (Numbers): 0, 1, 2, 3, 5, 7, all ones and the two below, 2^(w-1) and its neighbours, 0x5.. and 0xa.., every power of two and its negative (every fifth if `small`). */
function corners(w, small = false) {
  const mask = (1n << BigInt(w)) - 1n; const half = 1n << BigInt(w - 1);
  const s = new Set([0n, 1n, 2n, 3n, 5n, 7n, mask, mask - 1n, mask - 2n, half, half - 1n, half + 1n, half + 2n, mask / 3n, (mask / 3n) * 2n].filter((v) => v >= 0n && v <= mask));
  for (let k = 0; k < w; k += small ? 5 : 1) { s.add(1n << BigInt(k)); s.add(BigInt.asUintN(w, -(1n << BigInt(k)))); }
  return [...s].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)).map(Number);
}
const allPairs = (xs) => xs.flatMap((a) => xs.map((b) => [a, b]));
/** A random operand of w bits: a corner one time in four, else random bits shifted right by a random amount (so that the quotients are not mostly 0). */
function operand(w, rnd, pool) {
  const mask = w >= 32 ? 0xffffffff : 2 ** w - 1;
  if (rnd() % 4 === 0) return pool[rnd() % pool.length];
  return ((rnd() & mask) >>> (rnd() % w)) >>> 0;
}
/** `n` seeded random pairs, with some b = a, b = -a and b = 0. */
function randomPairs(w, n, seed) {
  const rnd = xorshift(seed); const pool = corners(w, true); const mask = w >= 32 ? 0xffffffff : 2 ** w - 1;
  return Array.from({ length: n }, () => {
    const a = operand(w, rnd, pool); const k = rnd() % 16;
    return [a, k === 0 ? a : k === 1 ? (-a & mask) >>> 0 : k === 2 ? 0 : operand(w, rnd, pool)];
  });
}

/**
 * Divides every pair of `pairs` with operation `op` as a pipeline that holds the instruction in EX does: start stays 1 from cycle 0
 * through the done cycle (w + 2 cycles per division), the operands change at cycle 0 of the next. Checks busy and done in every
 * cycle and y in the done cycle.
 */
function sweep(u, w, op, pairs, label) {
  u.reset();
  for (const [a, b] of pairs) {
    u.in({ start: 1, op, a, b });
    if (u.busy !== 0 || u.done !== 0) assert.fail(`${label}: ${a}, ${b}: cycle 0 has busy ${u.busy}, done ${u.done}`);
    for (let k = 1; k <= w; k++) {
      u.edge();
      if (u.busy !== 1 || u.done !== 0) assert.fail(`${label}: ${a}, ${b}: cycle ${k} has busy ${u.busy}, done ${u.done}`);
    }
    u.edge();
    if (u.busy !== 0 || u.done !== 1) assert.fail(`${label}: ${a}, ${b}: cycle ${w + 1} has busy ${u.busy}, done ${u.done}`);
    const want = refDivide(op, a, b, w);
    if (BigInt(u.y) !== want) assert.fail(`${label}: ${a.toString(16)} ${OPS[op]} ${b.toString(16)}: y ${hex(u.y)}, want ${hex(want)}`);
    u.edge(); // the done cycle's edge, start still 1: ignored
  }
}

/** A seeded random walk: start in runs, operands and op redrawn often (so a start while busy carries other operands), a reset now and then. */
function walk(w, n, seed, resetOneIn = 50) {
  const rnd = xorshift(seed); const pool = corners(w, true);
  const out = []; let cur = { op: 0, a: 0, b: 1 }; let start = 0;
  for (let k = 0; k < n; k++) {
    if (rnd() % 5 === 0) cur = { op: rnd() % 4, a: operand(w, rnd, pool), b: operand(w, rnd, pool) };
    if (rnd() % 6 === 0) start ^= 1;
    out.push({ reset: k < 2 || rnd() % resetOneIn === 0 ? 1 : 0, start, ...cur });
  }
  return out;
}

/** Runs a stream through the unit and the model; busy and done must agree in every cycle, y in every cycle in which the model says it is defined. Returns the number of values compared. */
function runAgainstModel(u, w, stream, label) {
  const m = new Model(w); let n = 0;
  u.reset(); // the model starts from a cleared unit
  stream.forEach((c, k) => {
    u.in(c);
    if (u.busy !== m.busy || u.done !== m.done) assert.fail(`${label}: cycle ${k}: busy ${u.busy} done ${u.done}, model busy ${m.busy} done ${m.done}`);
    if (!m.busy && BigInt(u.y) !== m.y) assert.fail(`${label}: cycle ${k}: y ${hex(u.y)}, model ${hex(m.y)}`);
    n += 3;
    u.edge(); m.advance(c);
  });
  return n;
}

// ---- 1. the reference ---------------------------------------------------------------------------------------------------------------------------

test('the reference: hand cases of the RISC-V rules (towards zero, remainder of the dividend\'s sign, division by zero, overflow)', () => {
  const w = 32; const u = (x) => BigInt.asUintN(32, BigInt(x));
  const cases = [ // [op, a, b, result]
    [0, -7, 2, -3], [2, -7, 2, -1], [0, 7, -2, -3], [2, 7, -2, 1], [0, -7, -2, 3], [2, -7, -2, -1], [0, 7, 2, 3], [2, 7, 2, 1],
    [0, 5, 0, -1], [2, 5, 0, 5], [0, -5, 0, -1], [2, -5, 0, -5], [1, 5, 0, 0xffffffff], [3, 5, 0, 5], [3, 0xfffffff0, 0, 0xfffffff0],
    [0, 0x80000000, -1, 0x80000000], [2, 0x80000000, -1, 0], [0, 0x80000000, 1, 0x80000000], [2, 0x80000000, 1, 0],
    [1, 0x80000000, 0xffffffff, 0], [3, 0x80000000, 0xffffffff, 0x80000000], [1, 0xffffffff, 2, 0x7fffffff], [3, 0xffffffff, 2, 1],
    [0, 0, 0, -1], [2, 0, 0, 0], [0, 0, -3, 0], [2, 0, -3, 0], [0, 6, 7, 0], [2, 6, 7, 6], [2, -6, 7, -6],
  ];
  for (const [op, a, b, r] of cases) assert.equal(refDivide(op, u(a), u(b), w), u(r), `${OPS[op]} ${a} ${b}`);
});

test('the reference equals the instruction-level simulator (profile rv32im) on every pair of the corner operands, for div, divu, rem and remu', () => {
  const xs = corners(32, true);
  let n = 0;
  for (const [op, mn] of OPS.entries()) {
    const prog = assemble([{ name: 't.s', text: `${mn} x3, x1, x2\nhalt: jal x0, halt\n` }], { profile: 'rv32im' });
    assert.ok(prog.ok && prog.profileErrors.length === 0, mn);
    const h = new Hart(prog, { profile: 'rv32im' });
    for (const [a, b] of allPairs(xs)) {
      h.pc = prog.entry; h.x[1] = a; h.x[2] = b; h.x[3] = 0;
      h.stepFast();
      assert.equal(BigInt(h.x[3] >>> 0), refDivide(op, a, b, 32), `${mn} ${a.toString(16)} ${b.toString(16)}`);
      n++;
    }
  }
  assert.equal(n, 4 * xs.length ** 2);
});

// ---- 2. the part: ports, cells, the contract ---------------------------------------------------------------------------------------------------------

test('ports, kind and cells: sequential and deferred (no combinational path), no divide, remainder or multiply cell, flip-flop bits as counted', () => {
  const line = (p) => LIBRARY.divider.ports(p).map((x) => `${x.dir === 'in' ? '>' : '<'}${x.name}:${x.width}`).join(' ');
  assert.equal(line({ width: 32 }), '>start:1 >op:2 >a:32 >b:32 <busy:1 <done:1 <y:32');
  assert.equal(line({}), line({ width: 32 }), 'the width is 32 unless given');
  assert.equal(line({ width: 8 }), '>start:1 >op:2 >a:8 >b:8 <busy:1 <done:1 <y:8');
  assert.equal(LIBRARY.divider.deferred, true); assert.equal(LIBRARY.divider.clocked, true);
  assert.deepEqual(LIBRARY.divider.paths({}), []);
  assert.deepEqual(LIBRARY.divider.check({ width: 32 }), []); assert.deepEqual(LIBRARY.divider.check({}), []);
  for (const bad of [1, 0, -4, 2.5, '8']) assert.deepEqual(LIBRARY.divider.check({ width: bad }), ['parameter width must be an integer of at least 2'], String(bad));
  const allowed = new Set([...CELL_TYPES, ...SEQUENTIAL_TYPES]);
  for (const w of [32, 8, 12]) {
    const { netlist } = lowered(w);
    const cells = Object.values(Object.values(netlist.modules)[0].cells);
    for (const c of cells) assert.ok(allowed.has(c.type), `${c.type} is a netlist cell`);
    const types = new Set(cells.map((c) => c.type));
    for (const t of ['$div', '$mod', '$mul', '$mem_v2']) assert.ok(!types.has(t), `no ${t} cell`);
    const ffBits = cells.filter((c) => c.type === '$dff').reduce((s, c) => s + c.parameters.WIDTH, 0);
    assert.equal(ffBits, 3 * w + Math.max(1, Math.ceil(Math.log2(w))) + 5, `flip-flop bits at ${w}: R, Q, B, the counter, busy, done and three flags`);
  }
  const e = LIBRARY.divider.emit({ width: 32 });
  assert.equal(e.name, 'mavilera_divider'); assert.deepEqual(e.params, { WIDTH: '32' });
  const text = emitSystemVerilog(tinyDesign('divider', { width: 32 }).design, LIBRARY).files.find((f) => f.name === 'mavilera_divider.sv').text;
  assert.match(text, /Copyright \(c\) 2026 Sajid Muhaimin Choudhury\. Licensed under the Apache License, Version 2\.0\./);
  assert.match(text, /module mavilera_divider #\(/);
  const code = text.split(/\r?\n/).filter((l) => !l.trim().startsWith('//')).map((l) => l.replace(/\/\/.*$/, '')).join('\n');
  assert.ok(!/[/%*]/.test(code), 'no divide, remainder or multiply operator in the module');
  assert.match(code, /always_ff @\(posedge clock\)/);
});

test('the timing contract by literal numbers (32 bits): start in cycle 0, busy in cycles 1 to 32, done in cycle 33 alone, y valid from cycle 33 = 33 edges after cycle 0, 34 cycles in EX', () => {
  for (const [op, a, b, want] of [[0, 0xfffffff9, 2, 0xfffffffd], [1, 0xfffffff9, 2, 0x7ffffffc], [2, 0xfffffff9, 2, 0xffffffff], [3, 0xfffffff9, 2, 1]]) {
    const u = unitOf(32); u.reset();
    assert.deepEqual([u.busy, u.done, u.y], [0, 0, 0], 'after reset: idle, y 0');
    u.in({ start: 1, op, a, b });
    const seen = [];
    for (let cycle = 0; cycle <= 40; cycle++) {
      if (cycle === 34) u.in({ start: 0 }); // start was high in cycles 0 to 33: the done cycle's start is ignored
      seen.push(`${u.busy}${u.done}`); if (cycle === 33) assert.equal(u.y, want, `${OPS[op]}: y in cycle 33`); u.edge();
    }
    assert.deepEqual(seen, ['00', ...Array(32).fill('10'), '01', ...Array(7).fill('00')], `${OPS[op]}: busy and done in cycles 0 to 40 (start high in cycles 0 to 33)`);
    assert.equal(u.y, want, 'y is held');
  }
});

test('the timing contract by literal numbers (8 bits): 9 edges from start to result; start as a one-cycle pulse works too', () => {
  const u = unitOf(8); u.reset();
  u.in({ start: 1, op: 1, a: 200, b: 7 }); u.edge(); u.in({ start: 0, a: 0, b: 0, op: 3 }); // a, b and op are taken at the start edge
  const seen = [];
  for (let cycle = 1; cycle <= 12; cycle++) { seen.push(`${u.busy}${u.done}`); u.edge(); }
  assert.deepEqual(seen, [...Array(8).fill('10'), '01', '00', '00', '00']);
  assert.equal(u.y, 28, '200 / 7 = 28');
});

test('start while busy is ignored (no restart, no queue, the operands and the operation of the first start stay); start in the done cycle is ignored; the next cycle takes a start', () => {
  const u = unitOf(32); u.reset();
  u.in({ start: 1, op: 0, a: 1000, b: 7 }); u.edge(); // start edge
  for (let k = 1; k <= 32; k++) { u.in({ start: 1, op: 3, a: 0xdeadbeef + k, b: 3 + k }); assert.equal(u.busy, 1, `busy in cycle ${k}`); u.edge(); }
  assert.deepEqual([u.busy, u.done, u.y], [0, 1, 142], 'cycle 33: done, 1000 / 7 = 142');
  u.in({ start: 1, op: 3, a: 77, b: 5 }); u.edge(); // start in the done cycle: ignored
  assert.deepEqual([u.busy, u.done, u.y], [0, 0, 142], 'cycle 34: idle, no division started, y held');
  u.in({ start: 0 }); for (let k = 0; k < 40; k++) { u.edge(); assert.deepEqual([u.busy, u.done, u.y], [0, 0, 142]); }
  // a start in cycle 34 itself is taken: back to back, 34 cycles apart, start high all the time
  const v = unitOf(32); v.reset();
  v.in({ start: 1, op: 3, a: 1000, b: 7 });
  for (let k = 0; k < 34; k++) v.edge();
  v.in({ op: 1, a: 99, b: 10 });
  assert.deepEqual([v.busy, v.done, v.y], [0, 0, 6], 'cycle 34 = cycle 0 of the next: idle, y = 1000 rem 7 = 6 until its start edge');
  v.edge();
  assert.equal(v.busy, 1, 'the second division is running');
  for (let k = 0; k < 32; k++) v.edge();
  assert.deepEqual([v.busy, v.done, v.y], [0, 1, 9], '99 / 10 = 9');
});

test('y is held from the done cycle until the next start edge, whatever the inputs do; a start edge changes it afterwards', () => {
  const u = unitOf(32); u.reset();
  const rnd = xorshift(0x4d4d);
  u.in({ start: 1, op: 2, a: 0xfffffff3, b: 5 });
  for (let k = 0; k < 33; k++) u.edge();
  assert.deepEqual([u.done, u.y], [1, 0xfffffffd], '-13 rem 5 = -3');
  u.in({ start: 0 });
  for (let k = 0; k < 100; k++) { u.in({ op: rnd() % 4, a: rnd(), b: rnd() }); u.edge(); assert.equal(u.y, 0xfffffffd, `idle cycle ${k}`); assert.deepEqual([u.busy, u.done], [0, 0]); }
});

test('reset: clears the unit (busy 0, done 0, y 0), wins over a start at the same edge, at every cycle of a division and in the done cycle; the next division is correct', () => {
  for (const w of [32, 8]) {
    for (let k = 0; k <= w + 3; k++) { // a reset at the edge that ends cycle k (cycle 0: the start cycle)
      const u = unitOf(w); u.reset();
      u.in({ start: 1, op: 0, a: 2 ** w - 7, b: 3 }); // -7 / 3
      for (let c = 0; c < k; c++) u.edge();
      u.in({ reset: 1 }); u.edge(); u.in({ reset: 0, start: 0 });
      assert.deepEqual([u.busy, u.done, u.y], [0, 0, 0], `${w} bits, reset at cycle ${k}`);
      for (let c = 0; c < w + 4; c++) { u.edge(); assert.deepEqual([u.busy, u.done, u.y], [0, 0, 0], `${w} bits, reset at cycle ${k}, ${c} cycles later: nothing runs`); }
      sweep(u, w, 0, [[2 ** w - 7, 3], [100 % 2 ** w, 7]], `${w} bits after a reset at cycle ${k}`);
    }
  }
  // reset with start high at the same edge: no division starts
  const u = unitOf(32); u.reset();
  u.in({ reset: 1, start: 1, op: 1, a: 9, b: 3 }); u.edge();
  assert.deepEqual([u.busy, u.done, u.y], [0, 0, 0], 'the reset won over the start at the same edge');
  u.in({ reset: 0 }); // start is still 1: this cycle is a start cycle
  assert.deepEqual([u.busy, u.done, u.y], [0, 0, 0]);
  u.edge();
  assert.equal(u.busy, 1, 'with reset low the start is taken');
});

// ---- 3. the lowered netlist, run by the evaluator -------------------------------------------------------------------------------------------------

test('32 bits: every pair of the corner operands (0, 1, -1, 2^31-1, -2^31, all ones, every power of two and its negative), all four operations', () => {
  const u = unitOf(32); const xs = corners(32); const pairs = allPairs(xs);
  for (const [op, name] of OPS.entries()) sweep(u, 32, op, pairs, `32 bits ${name}`);
  assert.ok(xs.includes(0) && xs.includes(0xffffffff) && xs.includes(0x80000000) && xs.includes(0x7fffffff) && xs.includes(1));
});

test(`32 bits: ${N_RANDOM} seeded random pairs per operation (DIVIDER_SWEEP=1: 20,000)`, () => {
  const u = unitOf(32);
  for (const [op, name] of OPS.entries()) sweep(u, 32, op, randomPairs(32, N_RANDOM, 0x32f00d + op), `32 bits ${name}`);
});

test(`8 bits: every pair of operands (65,536) for ${SWEEP ? 'all four operations' : 'div and rem (the signed ones; DIVIDER_SWEEP=1: all four)'}`, () => {
  const u = unitOf(8); const pairs = allPairs(Array.from({ length: 256 }, (_, i) => i));
  for (const [op, name] of OPS.entries()) if (SWEEP || op === 0 || op === 2) sweep(u, 8, op, pairs, `8 bits ${name}`);
});

test('widths 2, 3, 4, 5 and 6: every pair, all four operations; width 12 (not a power of two, a 4-bit counter that stops at 11) and 16: seeded random pairs; width 12: the cycle count is 13', () => {
  for (const w of [2, 3, 4, 5, 6]) {
    const u = unitOf(w); const pairs = allPairs(Array.from({ length: 2 ** w }, (_, i) => i));
    for (const [op, name] of OPS.entries()) sweep(u, w, op, pairs, `${w} bits ${name}`);
  }
  for (const w of [12, 16]) {
    const u = unitOf(w);
    for (const [op, name] of OPS.entries()) sweep(u, w, op, [...allPairs(corners(w, true)), ...randomPairs(w, 3000, 0x1200 + w + op)], `${w} bits ${name}`);
  }
});

test('a random walk with random resets, start in runs and operands changing under it: busy and done equal the model in every cycle, y whenever it is defined (32, 8 and 12 bits)', () => {
  for (const [w, n] of [[32, 60000], [8, 80000], [12, 40000]]) {
    const values = runAgainstModel(unitOf(w), w, walk(w, n, 0xa11ce + w), `${w} bits`);
    assert.ok(values >= 3 * n);
  }
});

test('a pipeline pattern with idle gaps and garbage operands between the divisions (start low), also checked by the model', () => {
  const rnd = xorshift(0x9a9); const w = 32; const pool = corners(w, true);
  const stream = [{ reset: 1, start: 0, op: 0, a: 0, b: 0 }];
  for (let k = 0; k < 600; k++) {
    const op = rnd() % 4; const a = operand(w, rnd, pool); const b = operand(w, rnd, pool);
    for (let c = 0; c < w + 2; c++) stream.push({ reset: 0, start: 1, op, a, b });
    for (let c = rnd() % 4; c > 0; c--) stream.push({ reset: 0, start: 0, op: rnd() % 4, a: rnd(), b: rnd() });
  }
  runAgainstModel(unitOf(w), w, stream, 'pipeline pattern');
});

// ---- 4. the emitted SystemVerilog: Icarus Verilog, Yosys ----------------------------------------------------------------------------------------------

const iverilog = findTool('iverilog'); const vvp = findTool('vvp'); const yosys = findTool('yosys');
const skipIcarus = !iverilog ? 'Icarus Verilog (iverilog) not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : !vvp ? 'vvp not found' : false;
const skipYosys = yosys ? false : 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)';
const WORK = skipIcarus && skipYosys ? null : mkdtempSync(join(tmpdir(), 'mavilera-divider-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });
let serial = 0;
const fresh = () => { const d = join(WORK, `d${serial++}`); mkdirSync(d, { recursive: true }); return d; };

/** The stimulus of a stream as the hexadecimal lines of a testbench memory: reset, start, op (2 bits), a, b (32 bits each) = 68 bits. */
const stimulusLine = (c) => ((BigInt(c.reset) << 67n) | (BigInt(c.start) << 66n) | (BigInt(c.op) << 64n) | (BigInt(c.a) << 32n) | BigInt(c.b)).toString(16).padStart(17, '0');

/** The evaluator's busy, done and y in every cycle of the stream, before the edge: [[busy, done, y]]. */
function evalTrace(unit, stream) {
  return stream.map((c) => { unit.in(c); const r = [unit.busy, unit.done, unit.y]; unit.edge(); return r; });
}

/**
 * Icarus Verilog on `files` (the top is the one-component design `top`), the stream as stimulus, every cycle's busy, done and y before
 * the edge; the evaluator's trace of the same stream must be equal from cycle 1 (before the first edge the registers are x).
 */
function icarusEqualsEvaluator(files, top, w, stream, netlist, dir, flags = ['-Wall'], label = '') {
  writeFileSync(join(dir, 'stim.hex'), `${stream.map(stimulusLine).join('\n')}\n`);
  const tb = [
    '// testbench written by test/hdl-divider.test.mjs',
    'module tb;',
    "  logic clk = 1'b0; logic reset = 1'b0; logic i_start = 1'b0; logic [1:0] i_op = 2'b0;",
    `  logic [${w - 1}:0] i_a = '0; logic [${w - 1}:0] i_b = '0;`,
    `  logic [67:0] stim [0:${stream.length - 1}];`,
    '  logic [31:0] a32, b32;',
    `  ${top} dut (.clk(clk), .reset(reset), .i_start(i_start), .i_op(i_op), .i_a(i_a), .i_b(i_b));`,
    '  initial begin',
    '    $readmemh("stim.hex", stim);',
    `    for (int k = 0; k < ${stream.length}; k++) begin`,
    '      {reset, i_start, i_op, a32, b32} = stim[k];',
    `      i_a = a32[${w - 1}:0]; i_b = b32[${w - 1}:0];`,
    '      #1 $display("%h %h %h", dut.o_busy, dut.o_done, dut.o_y);',
    "      clk = 1'b1; #1 clk = 1'b0; #1;",
    '    end',
    '    $finish;', '  end', 'endmodule',
  ].join('\n');
  writeFileSync(join(dir, 'tb.sv'), `${tb}\n`);
  const c = spawnSync(iverilog.exe, ['-g2012', ...flags, '-s', 'tb', '-o', 'sim.vvp', ...files, 'tb.sv'], { cwd: dir, env: iverilog.env, encoding: 'utf8', maxBuffer: 1 << 28 });
  const messages = `${c.stdout}${c.stderr}`.split(/\r?\n/).filter(Boolean);
  assert.equal(c.status, 0, messages.slice(0, 20).join('\n'));
  if (flags.includes('-Wall')) assert.deepEqual(messages, [], '-Wall messages are a failure');
  const r = spawnSync(vvp.exe, ['sim.vvp'], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 29 });
  assert.equal(r.status, 0, (r.stderr || r.stdout).slice(0, 500));
  const lines = r.stdout.split(/\r?\n/).filter((l) => /^[0-9a-fxz]+ [0-9a-fxz]+ [0-9a-fxz]+$/i.test(l));
  assert.equal(lines.length, stream.length, 'one sample per cycle');
  const want = evalTrace(new Unit(netlist), stream);
  let compared = 0;
  for (let k = 1; k < stream.length; k++) {
    const [b, d, y] = lines[k].split(' ');
    if (/[xz]/i.test(lines[k])) assert.fail(`${label} cycle ${k}: x or z in the Icarus output: ${lines[k]}`);
    if (parseInt(b, 16) !== want[k][0] || parseInt(d, 16) !== want[k][1] || BigInt(`0x${y}`) !== BigInt(want[k][2])) assert.fail(`${label} cycle ${k}: Icarus busy ${b} done ${d} y ${y}, evaluator busy ${want[k][0]} done ${want[k][1]} y ${hex(want[k][2])}`);
    compared += 3;
  }
  return compared;
}

/** A transaction stream: for each pair, w + 2 cycles with start high (a pipeline holding the instruction in EX), the operation as given. */
function transactionStream(w, ops) {
  const out = [{ reset: 1, start: 0, op: 0, a: 0, b: 0 }, { reset: 1, start: 0, op: 0, a: 0, b: 0 }];
  for (const [op, a, b] of ops) for (let c = 0; c < w + 2; c++) out.push({ reset: 0, start: 1, op, a, b });
  return out;
}
const opPairs = (pairsOf) => OPS.flatMap((_, op) => pairsOf(op).map(([a, b]) => [op, a, b]));

test('Icarus Verilog (-Wall clean): the emitted divider equals the evaluator cycle by cycle on busy, done and y: every pair of the smaller corner list (4 operations) and 2,000 seeded random pairs per operation (32 bits)', { skip: skipIcarus }, (t) => {
  const { design, netlist } = lowered(32);
  const emitted = emitSystemVerilog(design, LIBRARY);
  const dir = fresh(); for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  const small = corners(32, true);
  const ops = opPairs((op) => [...allPairs(small), ...randomPairs(32, 2000, 0x1ca7 + op)]);
  const stream = transactionStream(32, ops);
  const compared = icarusEqualsEvaluator(emitted.files.map((f) => f.name), emitted.top, 32, stream, netlist, dir, ['-Wall'], 'transactions');
  t.diagnostic(`${ops.length} divisions (${small.length}^2 corner pairs and 2,000 random per operation), ${stream.length} cycles, ${compared} values compared`);
  const walkStream = walk(32, 60000, 0x1ca7e);
  const c2 = icarusEqualsEvaluator(emitted.files.map((f) => f.name), emitted.top, 32, walkStream, netlist, dir, ['-Wall'], 'walk');
  t.diagnostic(`random walk with resets: ${walkStream.length} cycles, ${c2} values compared`);
});

test('Icarus Verilog (-Wall clean): the emitted dividers of 8 and 12 bits equal the evaluator on every cycle of a random walk with resets and on seeded random pairs', { skip: skipIcarus }, (t) => {
  for (const w of [8, 12]) {
    const { design, netlist } = lowered(w);
    const emitted = emitSystemVerilog(design, LIBRARY);
    const dir = fresh(); for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
    const names = emitted.files.map((f) => f.name);
    const a = icarusEqualsEvaluator(names, emitted.top, w, walk(w, 25000, 0x808 + w), netlist, dir, ['-Wall'], `${w} bits walk`);
    const b = icarusEqualsEvaluator(names, emitted.top, w, transactionStream(w, opPairs((op) => randomPairs(w, 1000, 0x77 + op))), netlist, dir, ['-Wall'], `${w} bits transactions`);
    t.diagnostic(`${w} bits: ${a + b} values compared`);
  }
});

/** Yosys on the emitted files of the one-component design: elaborated JSON (the flow of test/hdl-emit-yosys.test.mjs). */
function elaborate(files, top, dir, ys = []) {
  const script = `read_verilog -sv ${files.join(' ')}\nhierarchy -check -top ${top}\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\n${ys.join('\n')}\nwrite_json n.json\n`;
  writeFileSync(join(dir, 'elab.ys'), script);
  const r = spawnSync(yosys.exe, ['-q', '-s', 'elab.ys'], { cwd: dir, env: yosys.env, encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, `yosys exited with ${r.status}: ${(r.stderr || r.stdout || '').slice(0, 1500)}`);
  assert.equal(r.stderr, '', 'no warning from Yosys');
  return JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8'));
}

test('Yosys: the elaborated emitted divider run by the evaluator equals the model on 2,000 random pairs per operation and a random walk with resets (32 bits)', { skip: skipYosys }, (t) => {
  const { design } = lowered(32);
  const emitted = emitSystemVerilog(design, LIBRARY);
  const dir = fresh(); for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  const json = elaborate(emitted.files.map((f) => f.name), emitted.top, dir);
  const u = new Unit(json, emitted.top);
  assert.deepEqual(u.ev.warnings, [], JSON.stringify(u.ev.warnings));
  for (const [op, name] of OPS.entries()) sweep(u, 32, op, [...allPairs(corners(32, true)), ...randomPairs(32, 2000, 0x405 + op)], `Yosys ${name}`);
  const n = runAgainstModel(u, 32, walk(32, 30000, 0x405e), 'Yosys walk');
  t.diagnostic(`${n} walk values compared with the model`);
});

test('Yosys: synth -noabc (flattened) on the emitted divider: exit status 0, no latch, no multiple driver, check -assert; the written Verilog of the result, simulated by Icarus, equals the evaluator', { skip: skipYosys || skipIcarus }, (t) => {
  const { design, netlist } = lowered(32);
  const emitted = emitSystemVerilog(design, LIBRARY);
  const dir = fresh(); for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  const names = emitted.files.map((f) => f.name);
  const script = `read_verilog -sv ${names.join(' ')}; hierarchy -check -top ${emitted.top}; setattr -set keep 1 ${emitted.top}/w:*; synth -top ${emitted.top} -flatten -noabc; check -assert; stat; write_verilog -noattr post.v`;
  const r = spawnSync(yosys.exe, ['-p', script], { cwd: dir, env: yosys.env, encoding: 'utf8', timeout: 400000, maxBuffer: 1 << 28 });
  const log = `${r.stdout}\n${r.stderr}`;
  assert.equal(r.status, 0, log.slice(-1500));
  const warnings = log.split('\n').filter((l) => /^Warning:/i.test(l));
  assert.deepEqual(warnings, [], 'no warning at all from Yosys');
  assert.ok(!/(?<!No )latch inferred|\$_?dlatch/i.test(log), 'no latch');
  assert.ok(!/multiple (conflicting )?drivers?|driver.*conflict/i.test(log), 'no multiple driver');
  const stream = [...walk(32, 12000, 0x5ab), ...transactionStream(32, opPairs((op) => randomPairs(32, 120, 0xbad + op))), ...walk(32, 3000, 0x5ac)];
  const compared = icarusEqualsEvaluator(['post.v'], emitted.top, 32, stream, netlist, dir, [], 'post-synthesis');
  t.diagnostic(`post-synthesis netlist (generic gates, no abc) simulated by Icarus: ${stream.length} cycles, ${compared} values compared with the evaluator`);
});

// ---- 5. deliberate faults, each caught by the same checks ---------------------------------------------------------------------------------------------

/** The checks a unit of `w` bits has to pass (fast: width 8): literal timing, a corner and a random sweep for each operation, a random walk against the model. Throws at the first failure. */
function verifyUnit(make, w) {
  const u = make(); u.reset();
  u.in({ start: 1, op: 0, a: 2 ** w - 5, b: 2 });
  const seen = [];
  for (let cycle = 0; cycle <= w + 4; cycle++) { if (cycle === w + 2) u.in({ start: 0 }); seen.push(`${u.busy}${u.done}`); u.edge(); }
  assert.deepEqual(seen, ['00', ...Array(w).fill('10'), '01', '00', '00', '00'], 'the timing contract (busy and done by cycle)');
  for (const [op, name] of OPS.entries()) sweep(make(), w, op, [...allPairs(corners(w, true)), ...randomPairs(w, 400, 0xfa17 + op)], name);
  runAgainstModel(make(), w, walk(w, 4000, 0xfa17), 'walk');
}

test('the checks pass on the part as it is (width 8), and fail on each deliberate fault of the emitted text or the lowered netlist', { skip: skipYosys }, (t) => {
  const w = 8;
  const { design, netlist } = lowered(w);
  verifyUnit(() => new Unit(netlist), w);
  const emitted = emitSystemVerilog(design, LIBRARY);
  const original = emitted.files.find((f) => f.name === 'mavilera_divider.sv').text;
  const faults = [
    ['signed division by zero negates the quotient (a negative dividend gives +1, not -1)', 'negate <= op[1] ? a_negative : (~op[0] & (a[WIDTH-1] ^ b[WIDTH-1]) & ~b_zero);', 'negate <= op[1] ? a_negative : (~op[0] & (a[WIDTH-1] ^ b[WIDTH-1]));'],
    ['the remainder takes the sign of the quotient, not of the dividend', 'negate <= op[1] ? a_negative : (~op[0]', 'negate <= (~op[0]'],
    ['one iteration too few (the count stops at WIDTH - 2: the cycle count and the quotient are wrong)', 'localparam [COUNT_WIDTH-1:0] LAST = WIDTH - 1;', 'localparam [COUNT_WIDTH-1:0] LAST = WIDTH - 2;'],
    ['one quotient bit stuck at 0 (the bit of the fourth iteration)', 'quo_reg <= {quo_reg[WIDTH-2:0], quotient_bit};', "quo_reg <= {quo_reg[WIDTH-2:0], quotient_bit & (count != 3)};"],
    ['the sign of the divisor is ignored (a negative signed divisor is subtracted as a large positive one)', 'assign add_divisor = signed_op & div_reg[WIDTH-1];', "assign add_divisor = 1'b0;"],
    ['the dividend -2^(WIDTH-1) is not taken as negative (its remainder and quotient signs are wrong)', 'assign a_negative = ~op[0] & a[WIDTH-1];', "assign a_negative = ~op[0] & a[WIDTH-1] & (a[WIDTH-2:0] != '0);"],
    ['a start in the done cycle is taken (the unit restarts while the instruction leaves)', 'end else if (start && !done) begin // the start edge', 'end else if (start) begin // the start edge'],
    ['a start while busy restarts the division', 'end else if (busy) begin', 'end else if (busy && !start) begin'],
    ['the result is not held: the registers are cleared at the edge that ends the done cycle', 'end else if (start && !done) begin // the start edge', "end else if (done) begin quo_reg <= '0; rem_reg <= '0; end else if (start) begin // the start edge"],
  ];
  let caught = 0;
  for (const [what, from, to] of faults) {
    assert.equal(original.split(from).length, 2, `fault "${what}": the text to change occurs exactly once`);
    const dir = fresh();
    for (const f of emitted.files) writeFileSync(join(dir, f.name), f.name === 'mavilera_divider.sv' ? original.replace(from, to) : f.text);
    const json = elaborate(emitted.files.map((f) => f.name), emitted.top, dir);
    let message = null;
    try { verifyUnit(() => new Unit(json, emitted.top), w); } catch (e) { message = String(e.message).split('\n')[0]; }
    assert.notEqual(message, null, `fault not caught: ${what}`);
    t.diagnostic(`caught: ${what} -- ${message}`);
    caught++;
  }
  // faults of the lowered netlist
  const mutate = (f) => { const n = JSON.parse(JSON.stringify(netlist)); f(Object.values(n.modules)[0]); return n; };
  const netlistFaults = [
    ['netlist: the adder of the iteration is a subtractor', (mod) => { Object.values(mod.cells).find((c) => c.type === '$add' && c.parameters.Y_WIDTH === w + 3).type = '$sub'; }],
    ['netlist: the final negation is dropped (the multiplexer of y never takes the negated result)', (mod) => { const y = mod.netnames.o_y.bits.join(); Object.values(mod.cells).find((c) => c.type === '$mux' && c.connections.Y.join() === y).connections.S = ['0']; }],
  ];
  for (const [what, f] of netlistFaults) {
    let message = null;
    try { verifyUnit(() => new Unit(mutate(f)), w); } catch (e) { message = String(e.message).split('\n')[0]; }
    assert.notEqual(message, null, `fault not caught: ${what}`);
    t.diagnostic(`caught: ${what} -- ${message}`);
    caught++;
  }
  assert.ok(caught >= 4, `${caught} faults caught`);
  t.diagnostic(`${caught} deliberate faults, all caught`);
});
