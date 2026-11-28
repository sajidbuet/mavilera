// hdl-multi-helpers.mjs -- shared by test/hdl-multi-*.test.mjs (DS-3 step 1, HDL Design Studio roadmap §9.4): the multicycle designs
// (content/designs/riscv-multi.json, riscv-multi-m.overlay.json) and their lowered netlists, the programs the Chapter 7 profile accepts (shipped
// examples and templates, the book's Chapter 7 programs), the RV32M test programs, the lock-step of a lowered netlist with the
// multicycle model on every signal of MULTI_SIGNALS, and the run of a netlist to its halt for the comparison with the instruction-level
// simulator. It holds no test. Nothing from the book's RTL is read here.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

import { assemble } from '../src/asm/assembler.js';
import { Multicycle } from '../src/uarch/multi.js';
import { MULTI_SIGNALS } from '../src/uarch/signals.js';
import { Hart, run } from '../src/core/iss.js';
import { PROFILES, profileWithIsa } from '../src/core/profiles.js';
import { WordMemory } from '../src/core/memory.js';
import { HALT_WORD } from '../src/isa/encoding.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { ROOT, BOOK, TABLES, T7_JALR, xorshift } from './hdl-emit-helpers.mjs';
import { programsCh07 } from './programs-ch07.mjs';
import { shippedDesign } from './design-files-helpers.mjs';

export { ROOT, BOOK, TABLES, T7_JALR, xorshift };
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
export const MULTI = await shippedDesign('riscv-multi');
export const MULTI_M = await shippedDesign('riscv-multi-m'); // derived from its overlay and the base design, as the application does
export const GEOMETRY7 = json('content', 'geometry', 'ch07.json');
export const NET_MULTI = lower(MULTI, LIBRARY);
export const NET_MULTI_M = lower(MULTI_M, LIBRARY);
export const CAP = 20000; // cycles; a program that does not halt is compared for this many
export const M_EXT = ['div', 'divu', 'mul', 'mulh', 'mulhsu', 'mulhu', 'rem', 'remu'];
/** The Chapter 7 profile with the RV32M instructions in its instruction set: the assembler's and the simulator's view of the M design. */
export const PROFILE_M = profileWithIsa('ch07', [...PROFILES.ch07.isa, ...M_EXT]);
export const copy = (v) => JSON.parse(JSON.stringify(v));

/** The shipped examples and templates that assemble under ch07, and the book's Chapter 7 programs where the book is present: [{label, prog, book}]. */
export function multiPrograms() {
  const out = [];
  for (const dir of ['examples', 'templates']) {
    for (const e of json('content', dir, 'index.json')[dir]) {
      if ((e.lang ?? 'asm') !== 'asm') continue;
      const prog = assemble([{ name: e.file, text: readFileSync(join(ROOT, 'content', dir, e.file), 'utf8') }], { profile: 'ch07' });
      if (prog.ok && prog.profileErrors.length === 0) out.push({ label: `${dir}/${e.file}`, prog, book: false });
    }
  }
  for (const p of programsCh07(BOOK)) {
    out.push({ label: `book:chapter07/${p.name}`, prog: assemble([{ name: p.src, text: readFileSync(p.src, 'utf8') }], { profile: 'ch07' }), book: true });
  }
  return out;
}

/** The 256-word memory image of a program, as the model's memory holds it (code and data in one array). */
export function imageOf(prog, words = 256) {
  const wm = new WordMemory(words);
  for (const seg of prog.segments) wm.loadBytes(seg.address, seg.bytes);
  return Array.from({ length: words }, (_, i) => wm.words[i] >>> 0);
}

/** A new evaluator of `netlist` with the program in its memory `mem`, reset for two edges and released: the first FETCH is the next cycle. */
export function startMulti(netlist, prog) {
  const ev = new Evaluator(netlist);
  const mem = ev.memories.get('mem');
  imageOf(prog, mem.size).forEach((w, i) => mem.set(i, w));
  ev.poke('reset', 1); ev.poke('clk', 0); ev.settle(); ev.clock(); ev.clock(); ev.poke('reset', 0); ev.settle();
  return ev;
}

/** The model the lock-step compares with: the Chapter 7 tables with the JALR state merged, the JALR state on. */
export const newModel = (prog) => { const m = new Multicycle(TABLES, T7_JALR, { jalr: true }); m.load(prog); return m; };

/**
 * Runs `netlist` and the model side by side from reset release; every signal of MULTI_SIGNALS is compared before each clock edge, up to
 * the cycle the model stops (halt or error) or `cap` cycles. Returns {cycles, compared, end, ev, model}; throws (assert) at the first
 * difference, naming the cycle, the state and the signal.
 */
export function lockstep(netlist, prog, { cap = CAP, seen = null } = {}) {
  const model = newModel(prog);
  const ev = startMulti(netlist, prog);
  let cycles = 0; let compared = 0; let end = 'cap';
  for (; cycles < cap; cycles++) {
    const got = model.evaluate().signals;
    if (seen) { seen.states.add(model.state); seen.alu.add(model.cache.rows.alu); if (model.cache.rows.branch >= 0) seen.branch.add(model.cache.rows.branch); }
    for (const s of MULTI_SIGNALS) {
      compared++;
      assert.equal(ev.read(s.name), got[s.name] >>> 0, `cycle ${cycles} (state ${model.state}, pc ${got.pc.toString(16)}): ${s.name}`);
    }
    const r = model.step();
    if (r !== 'step') { end = r; cycles++; break; }
    ev.clock();
  }
  return { cycles, compared, end, ev, model };
}

/** Runs a netlist from reset release until FETCH reads the halt word (not executed); returns {ev, cycles} or throws after `cap` cycles. */
export function runToHalt(netlist, prog, cap = 100000) {
  const ev = startMulti(netlist, prog);
  for (let cycles = 0; cycles < cap; cycles++) {
    if (ev.read('state') === 0 && ev.read('rdata') === HALT_WORD) return { ev, cycles };
    ev.clock();
  }
  throw new Error(`no halt within ${cap} cycles`);
}

/** The instruction-level simulator run to its halt on the Chapter 7 memory organisation with the M instructions: {x, words}. */
export function issRun(prog) {
  const hart = new Hart(prog, { profile: PROFILE_M });
  run(hart, 1_000_000);
  return { x: Array.from(hart.x), words: Array.from(hart.mem.words), instret: hart.instret };
}

/** Compares the final registers and memory of a halted netlist with the simulator's; returns the number of values compared. */
export function compareFinal(ev, iss, label) {
  const rf = ev.memories.get('rf'); const mem = ev.memories.get('mem');
  let n = 0;
  for (let i = 0; i < 32; i++) { n++; assert.equal(rf.get(i), iss.x[i] >>> 0, `${label}: x${i}`); }
  for (let i = 0; i < mem.size; i++) { n++; assert.equal(mem.get(i), iss.words[i] >>> 0, `${label}: memory word ${i}`); }
  return n;
}

// ---- RV32M programs ----------------------------------------------------------------------------------------------------------

const POOL = [0, 1, 2, 3, 7, 10, 0x7fffffff, 0x80000000, 0x80000001, 0xffffffff, 0xfffffffe, 0xfffffff9, 0x55555555, 0xaaaaaaaa, 0x12345678, 0xdeadbeef, 0x0000ffff, 0xffff0000, 0x7fff, 0x8000];
const hex = (v) => `0x${(v >>> 0).toString(16)}`;
const OPS = ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu']; // the funct3 order of the M instructions

/** Assembly that applies all eight operations to each pair and stores the 8 results of each pair at 0x200 + 32 * pair. */
function pairsProgram(title, pairs) {
  const lines = [`# ${title}: ${pairs.length} operand pairs, the eight M operations on each, results stored from 0x200`];
  pairs.forEach(([a, b], k) => {
    lines.push(`        li   x10, ${hex(a)}`, `        li   x11, ${hex(b)}`);
    OPS.forEach((op, j) => lines.push(`        ${op.padEnd(6)} x${12 + j}, x10, x11`));
    OPS.forEach((op, j) => lines.push(`        sw   x${12 + j}, ${0x200 + 32 * k + 4 * j}(x0)`));
  });
  lines.push('halt:   jal  x0, halt', '');
  return lines.join('\n');
}

/** [{label, text}]: M programs written for this test (no existing program or answer is copied). */
export function mSources() {
  const out = [];
  const corner = [[0x80000000, 0xffffffff], [0x80000000, 0], [0xffffffff, 0xffffffff], [0x7fffffff, 0xffffffff], [0, 0], [0x80000000, 1], [0x80000000, 0x80000000], [0xffffffff, 1]];
  for (let k = 0; k < corner.length; k += 4) out.push({ label: `corner operands ${k / 4 + 1}`, text: pairsProgram('overflow, division by zero and the extremes', corner.slice(k, k + 4)) });
  const rnd = xorshift(0x2545f491);
  for (let n = 0; n < 8; n++) {
    const pairs = Array.from({ length: 5 }, () => [POOL[rnd() % POOL.length], rnd() % 3 === 0 ? POOL[rnd() % POOL.length] : (rnd() >>> (rnd() % 32))]);
    out.push({ label: `random operands ${n + 1}`, text: pairsProgram('operands from a pool of corner values and random bits', pairs) });
  }
  out.push({ label: 'division by zero of every operation', text: `# every M operation with a zero divisor or multiplier; x0 as the second operand too
        li   x1, 0x80000001
        li   x2, 0
        div  x3, x1, x2
        divu x4, x1, x2
        rem  x5, x1, x2
        remu x6, x1, x2
        mul  x7, x1, x2
        mulh x8, x1, x2
        div  x9, x1, x0
        rem  x10, x1, x0
        sw   x3, 0x200(x0)
        sw   x4, 0x204(x0)
        sw   x5, 0x208(x0)
        sw   x6, 0x20c(x0)
        sw   x7, 0x210(x0)
        sw   x8, 0x214(x0)
        sw   x9, 0x218(x0)
        sw   x10, 0x21c(x0)
halt:   jal  x0, halt
` });
  out.push({ label: 'loop: sum of squares, factorial, gcd and digits', text: `# a loop with mul, div, rem and divu, remu: dependencies between the results and the next instruction
        li   x5, 1                # i
        li   x6, 0                # sum of squares
        li   x7, 20
sq:     mul  x8, x5, x5
        add  x6, x6, x8
        addi x5, x5, 1
        bge  x7, x5, sq           # 1..20: 2870
        sw   x6, 0x200(x0)
        li   x5, 1
        li   x9, 1                # 12 factorial = 479001600
        li   x7, 12
fac:    mul  x9, x9, x5
        addi x5, x5, 1
        bge  x7, x5, fac
        sw   x9, 0x204(x0)
        li   x10, 1071            # gcd(1071, 462) = 21 by the remainder
        li   x11, 462
gcd:    beq  x11, x0, gdone
        rem  x12, x10, x11
        mv   x10, x11
        mv   x11, x12
        jal  x0, gcd
gdone:  sw   x10, 0x208(x0)
        li   x13, 40507           # digits of 40507, least significant first, stored as words
        li   x14, 10
        li   x15, 0x20c
digit:  remu x16, x13, x14
        sw   x16, 0(x15)
        divu x13, x13, x14
        addi x15, x15, 4
        bne  x13, x0, digit
        mulh x17, x9, x9          # the high words of a product that does not fit in 32 bits
        mulhu x18, x9, x9
        mulhsu x19, x9, x9
        sw   x17, 0x240(x0)
        sw   x18, 0x244(x0)
        sw   x19, 0x248(x0)
halt:   jal  x0, halt
` });
  out.push({ label: 'M results feed the next instructions', text: `# a chain: each result is the operand of the next instruction (EXEC_R reads rs1_q and rs2_q, loaded the cycle before)
        li   x1, 123456789
        li   x2, 987
        mul  x3, x1, x2
        div  x4, x3, x2
        sub  x5, x4, x1           # 0: the quotient is the first operand
        rem  x6, x3, x1
        mulhu x7, x3, x3
        addi x8, x7, 1
        mul  x8, x8, x8
        beq  x5, x0, ok
        li   x9, -1
ok:     sw   x3, 0x200(x0)
        sw   x4, 0x204(x0)
        sw   x5, 0x208(x0)
        sw   x6, 0x20c(x0)
        sw   x7, 0x210(x0)
        sw   x8, 0x214(x0)
        lw   x10, 0x200(x0)
        div  x11, x10, x2
        sw   x11, 0x218(x0)
halt:   jal  x0, halt
` });
  return out;
}

/** The M programs assembled for the M design: [{label, prog}]. */
export function mPrograms() {
  return mSources().map((s) => {
    const prog = assemble([{ name: `${s.label}.s`, text: s.text }], { profile: PROFILE_M });
    assert.ok(prog.ok && prog.profileErrors.length === 0, `${s.label} assembles: ${JSON.stringify(prog.errors ?? prog.profileErrors).slice(0, 300)}`);
    return { label: s.label, prog };
  });
}

/** Is the file there (the book's programs, tools): a skip reason or false. */
export const missing = (path, what) => (existsSync(path) ? false : `${what} not found`);
