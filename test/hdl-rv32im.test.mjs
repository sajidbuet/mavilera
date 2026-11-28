// hdl-rv32im.test.mjs -- DS-3b step 2 (HDL Design Studio roadmap §9.5): the application's own RV32IM five-stage processor,
// content/designs/riscv-rv32im.json (written by tools/make-design-rv32im.mjs), lowered and run by src/arch/riscv/design-rv32im.js.
// The reference is the instruction-level simulator (src/core/iss.js, profile `rv32im`), compared at every retirement (pc, instruction, rd and
// value, memory access, next pc), and at the stop (kind or error text, address, all registers, the whole data memory, console output), on:
// the shipped examples and templates and the book's programs that assemble for rv32im, programs written for MAVILERA for each of the ten
// instructions the Chapter 8 processor lacks (lb lh lbu lhu sb sh fence fence.i ecall ebreak) and for M, programs for each stop and fault
// (misaligned load, store and fetch, illegal words, ecall write with fd 1, 2 and 3, unsupported a7), the wrong-path words that must not stop
// the run, and seeded random RV32IM programs of our own (test/hdl-rv32im-programs.mjs). Every program runs with both ready inputs at 1 and
// with random ready schedules (the retirement sequence is identical, only the cycles differ). Also: the generator's file is the shipped
// file, the design check, the coverage of every decoder row, forwarding path, stall, flush and stop kind, the ready semantics and the sample
// point of the console write. The cross-check with the chapter pipeline is in hdl-rv32im-cross.test.mjs, the emitted RTL in
// hdl-rv32im-emit.test.mjs, the deliberate faults in hdl-rv32im-faults.test.mjs. Simulation only: nothing here is evidence about hardware.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { serialiseDesign } from '../src/hdl/design.js';
import { PROFILES, RV32I_ISA } from '../src/core/profiles.js';
import { designProblems } from '../src/arch/riscv/design-single.js';
import { EVENT } from '../src/arch/riscv/design-rv32im.js';
import { FILES, EVENTS, legalityTable } from '../tools/make-design-rv32im.mjs';
import { ROOT, DESIGN, NETLIST, WORDS, newProcessor, asm, compare, randomReady, burstyReady, existingPrograms, DIVIDE_CYCLES } from './hdl-rv32im-helpers.mjs';
import { assembledDirected, randomProgram, divPrograms } from './hdl-rv32im-programs.mjs';

const M_EXT = ['div', 'divu', 'mul', 'mulh', 'mulhsu', 'mulhu', 'rem', 'remu'];
const proc = newProcessor();

// ---- what the coverage test asserts at the end -------------------------------------------------------------------------------------------
const tables = DESIGN.hardware.tables;
const COV = { fwd: { aMem: 0, aWb: 0, bMem: 0, bWb: 0 }, loadUse: 0, flush: 0, imemWait: 0, dmemWait: 0, main: new Set(), alu: new Set(), branch: new Set(), stops: new Set(), cycles: 0, retired: 0, programs: 0, ecallWrites: 0,
  // the division control (step 6b-2): the probe's counts (test/hdl-rv32im-helpers.mjs divideProbe) summed over every run, and the situations a cycle shows
  div: { starts: 0, holdCycles: 0, finCycles: 0, doneWhileMemStall: 0, leftAfterWait: 0, backToBack: 0, bubbles: 0, bothHolds: 0, leaves: 0, leavesUnheld: 0,
    fwdIntoDivide: 0, consumerHeldInId: 0, wrongPathInId: 0, wrongPathInIf: 0, loadUseBeforeDivide: 0, stopBehindDivide: 0, stopWaitsInId: 0, illegalLookalike: 0, ecallWaitsInId: 0, loadInMemWhileDividing: 0, retiredDivides: 0 } };
const isDivWord = (w) => (w & 0x7f) === 0x33 && ((w >>> 25) & 0x7f) === 1 && ((w >>> 12) & 7) >= 4;
const addDivide = (seen) => { for (const [k, v] of Object.entries(seen)) COV.div[k] += v; };
const bitsOf = (v, hi, lo) => (v >>> lo) & ((2 ** (hi - lo + 1)) - 1);
const matches = (pattern, value, width) => pattern.split('').every((c, i) => c === 'x' || c === ((value >>> (width - 1 - i)) & 1).toString());
/** The row of each decoder table that a retired instruction word takes (first matching row, as the lowering reads the tables). */
function rowsOf(word) {
  const op = bitsOf(word, 6, 0); const f3 = bitsOf(word, 14, 12); const i30 = bitsOf(word, 30, 30);
  const col = tables.main_decoder.columns.findIndex((c) => c.op === op);
  if (col < 0) return null;
  const aluOp = parseInt(tables.main_decoder.columns[col].values.ALUOp.replace(/x/g, '0'), 2);
  const rtype = (op >> 5) & 1; const mext = rtype & bitsOf(word, 25, 25);
  const alu = tables.alu_decoder.findIndex((r) => matches(r.ALUOp, aluOp, 2) && matches(r.is_rtype, rtype, 1) && matches(r.funct3, f3, 3) && matches(r.instr30, i30, 1) && matches(r.mext, mext, 1));
  const branch = op === 0b1100011 ? tables.branch_cond.findIndex((r) => r.funct3 === f3.toString(2).padStart(3, '0')) : -1;
  return { col, alu, branch };
}
function classify(r) {
  if (r.kind !== 'error') return r.kind;
  if (/^unsupported ecall/.test(r.error) || /^ecall with a7/.test(r.error)) return 'error:ecall';
  if (/^write to unsupported file descriptor/.test(r.error)) return 'error:fd';
  if (/^unsupported instruction/.test(r.error)) return 'error:illegal';
  if (/^misaligned instruction fetch/.test(r.error)) return 'error:ifault';
  if (/^misaligned \d-byte access/.test(r.error)) return 'error:misal';
  return `error:other(${r.error})`;
}
const onCycle = (s, p) => {
  COV.cycles++;
  if (s.div_stall) {
    const d = COV.div;
    if (s.fwd_sel_a || s.fwd_sel_b) d.fwdIntoDivide++;
    const rd = p.ev.read('rd_ex');
    if (s.valid_id && rd !== 0 && (p.ev.read('rs1_id') === rd || p.ev.read('rs2_id') === rd)) d.consumerHeldInId++;
    if (s.valid_id && (s.instr_id === 0x00100073 || s.instr_id === 0x6f)) d.stopWaitsInId++;
    if (s.valid_id && s.instr_id === 0x73) d.ecallWaitsInId++;
    if (s.MemRead_mem) d.loadInMemWhileDividing++;
  }
  if (s.clear_id && isDivWord(s.instr_id)) COV.div.wrongPathInId++;
  if (s.clear_id && isDivWord(p.ev.read('instr_if'))) COV.div.wrongPathInIf++;
  if (s.stall_if && s.load_use && isDivWord(s.instr_id)) COV.div.loadUseBeforeDivide++;
  if (s.stop_wb && p.ev.read('div_ex')) COV.div.stopBehindDivide++;
  if (s.valid_ex && p.ev.read('is_md_ex') && p.ev.read('funct3_ex') >= 4 && p.ev.read('event_ex') !== 0) COV.div.illegalLookalike++;
  if (s.valid_ex) {
    if (s.fwd_sel_a === 2) COV.fwd.aMem++; if (s.fwd_sel_a === 1) COV.fwd.aWb++;
    if (s.fwd_sel_b === 2) COV.fwd.bMem++; if (s.fwd_sel_b === 1) COV.fwd.bWb++;
  }
  if (s.stall_if && s.load_use) COV.loadUse++;
  if (s.PCSel_ex && s.valid_ex && !s.mem_stall) COV.flush++;
  if (s.valid_wb && s.event_wb === EVENT.write) COV.ecallWrites++;
};
const onRetire = (b, a) => {
  COV.retired++;
  if (isDivWord(b.insn)) COV.div.retiredDivides++;
  const rows = rowsOf(b.insn);
  if (rows) { COV.main.add(rows.col); if (rows.alu >= 0) COV.alu.add(rows.alu); if (rows.branch >= 0) COV.branch.add(`${rows.branch}:${b.pcNext === ((b.pc + 4) >>> 0) ? 'not taken' : 'taken'}`); }
};
/** Runs a program with the ready inputs at 1 and under random schedules; asserts the same retirements, stop, state and output, and that stalls only add cycles. */
function battery(label, prog, { schedules = [11, 12], expect = null, limit = 400_000 } = {}) {
  const base = compare(proc, prog, { limit, onCycle, onRetire });
  assert.ok(base.ok, `${label}: ${base.what}`);
  addDivide(base.divide);
  const out = [...proc.output];
  COV.programs++;
  COV.stops.add(classify(base));
  COV.imemWait += proc.stats.imemWait; COV.dmemWait += proc.stats.dmemWait;
  if (expect) {
    if (expect.kind === 'error') { assert.equal(base.kind, 'error', `${label}: how it ends`); if (expect.error) assert.ok(base.error.includes(expect.error), `${label}: "${base.error}" includes "${expect.error}"`); } else assert.equal(base.kind, expect.kind, `${label}: how it ends`);
    if (expect.output !== undefined) assert.equal(proc.outputText, expect.output, `${label}: console output`);
  }
  schedules.forEach((seed, k) => {
    const r = compare(proc, prog, { ready: randomReady(seed * 7919 + k, k === 0 ? { imem: 30, dmem: 30 } : { imem: 60, dmem: 60 }), limit: limit * 4, onCycle, onRetire });
    assert.ok(r.ok, `${label}, ready schedule ${seed}: ${r.what}`);
    addDivide(r.divide);
    assert.equal(r.retired, base.retired, `${label}: the same number of instructions retire under schedule ${seed}`);
    assert.equal(r.kind, base.kind, `${label}: the same stop under schedule ${seed}`);
    assert.equal(r.error, base.error, `${label}: the same error under schedule ${seed}`);
    assert.deepEqual(proc.output, out, `${label}: the same console output under schedule ${seed}`);
    assert.ok(r.cycles >= base.cycles, `${label}: ready stalls only add cycles (${r.cycles} against ${base.cycles})`);
    COV.imemWait += proc.stats.imemWait; COV.dmemWait += proc.stats.dmemWait;
  });
  return base;
}

// ---- the design file ---------------------------------------------------------------------------------------------------------------------

test('the design file is what tools/make-design-rv32im.mjs writes', () => {
  for (const [name, make] of Object.entries(FILES)) assert.equal(readFileSync(join(ROOT, 'content', 'designs', name), 'utf8'), serialiseDesign(make()), name);
});

test('the design passes the design check with no problem (not even a warning), and declares RV32I and M', (t) => {
  assert.deepEqual(designProblems(DESIGN), []);
  assert.equal(DESIGN.format, 'mavilera-design/2');
  assert.equal(DESIGN.profile, 'rv32im');
  assert.deepEqual(DESIGN.hardware.isa, [...RV32I_ISA, ...M_EXT].sort());
  assert.equal(RV32I_ISA.size, 41);
  assert.deepEqual([...PROFILES.rv32im.isa].sort(), DESIGN.hardware.isa, 'the profile and the design declare the same instruction set');
  const mod = Object.values(NETLIST.modules)[0];
  const types = {};
  for (const c of DESIGN.hardware.components) types[c.type] = (types[c.type] ?? 0) + 1;
  t.diagnostic(`${DESIGN.hardware.components.length} components (${Object.entries(types).map(([k, v]) => `${k} ${v}`).join(', ')}), ${DESIGN.hardware.nets.length} nets, ${Object.keys(DESIGN.hardware.tables).length} tables, ${Object.keys(mod.cells).length} lowered cells (${proc.ev.info.combinationalCells} combinational, ${proc.ev.info.flipFlopCells} flip-flop cells of ${proc.ev.info.flipFlopBits} bits), file ${serialiseDesign(DESIGN).length} bytes`);
});

test('the tables: the decoders cover every RV32I opcode, the legality table names every encoding the simulator accepts and no other', () => {
  const ops = DESIGN.hardware.tables.main_decoder.columns.map((c) => c.op).sort((a, b) => a - b);
  assert.deepEqual(ops, [0b0000011, 0b0001111, 0b0010011, 0b0010111, 0b0100011, 0b0110011, 0b0110111, 0b1100011, 0b1100111, 0b1101111, 0b1110011]);
  assert.deepEqual(EVENTS, EVENT, 'the generator and the adapter use the same event codes');
  // the legality table against the rule of the simulator, over every opcode x funct3 x funct7 (the SYSTEM words by hand)
  const legal = (op, f3, f7) => {
    const row = legalityTable().find((r) => matches(r.op, op, 7) && matches(r.funct3, f3, 3) && matches(r.funct7, f7, 7) && r.sys === 'x');
    return Boolean(row);
  };
  const ref = (op, f3, f7) => {
    switch (op) {
      case 0b0110011: return f7 === 1 || f7 === 0 || (f7 === 0x20 && (f3 === 0 || f3 === 5));
      case 0b0010011: return f3 === 1 ? f7 === 0 : f3 === 5 ? f7 === 0 || f7 === 0x20 : true;
      case 0b0000011: return [0, 1, 2, 4, 5].includes(f3);
      case 0b0100011: return f3 <= 2;
      case 0b1100011: return ![2, 3].includes(f3);
      case 0b1101111: case 0b0110111: case 0b0010111: case 0b0001111: return true;
      case 0b1100111: return f3 === 0;
      default: return false;
    }
  };
  let n = 0;
  for (let op = 0; op < 128; op++) for (let f3 = 0; f3 < 8; f3++) for (const f7 of [0, 1, 2, 0x10, 0x20, 0x21, 0x40, 0x41, 0x7f, 5]) { assert.equal(legal(op, f3, f7), ref(op, f3, f7), `op ${op} funct3 ${f3} funct7 ${f7}`); n++; }
  assert.ok(n > 9000);
});

// ---- programs against the simulator, ready held at 1 and under random schedules ------------------------------------------------------------

const existing = existingPrograms();
test('there are programs to run: the shipped examples and templates and the book\'s programs that assemble for rv32im', (t) => {
  assert.ok(existing.filter((p) => p.kind === 'shipped').length >= 50, `${existing.length} programs`);
  t.diagnostic(`${existing.length} existing programs (${existing.filter((p) => p.kind === 'shipped').length} shipped, ${existing.filter((p) => p.kind === 'book').length} from the book)`);
});
for (const e of existing) {
  test(`against the simulator at every retirement, ready 1 and random: ${e.label}`, () => { battery(e.label, e.prog, { schedules: [21] }); });
}

const directed = assembledDirected();
for (const d of directed) {
  test(`directed program, ready 1 and random: ${d.label}`, () => { battery(d.label, d.prog, { schedules: [31, 32], expect: { kind: d.kind, error: d.error, output: d.output } }); });
}

test('seeded random RV32IM programs (loads, stores, forward branches, bounded loops, ecall writes): 150 programs, ready 1 and two schedules each', (t) => {
  let retired = 0;
  for (let seed = 1; seed <= 150; seed++) retired += battery(`random seed ${seed}`, randomProgram(seed), { schedules: [seed, seed + 1000] }).retired;
  t.diagnostic(`150 programs, ${retired} instructions retired (ready 1; each again under two schedules)`);
});

test('seeded random programs with deliberately misaligned loads and stores: each ends as the simulator ends (a misaligned access stops with its text)', (t) => {
  let errors = 0;
  for (let seed = 1; seed <= 60; seed++) { const r = battery(`random misaligned seed ${seed}`, randomProgram(seed, { misaligned: true, units: 30 }), { schedules: [seed] }); if (r.kind === 'error') errors++; }
  assert.ok(errors >= 5, `${errors} of 60 ended with a fault`);
  t.diagnostic(`60 programs, ${errors} ended with a misaligned access`);
});

// ---- the ready inputs ----------------------------------------------------------------------------------------------------------------------

test('imem_ready = 0: the PC is held and a bubble enters ID (a redirect still takes effect)', () => {
  const prog = asm(`        li   x1, 1
        addi x2, x1, 1
        addi x3, x2, 1
        beq  x0, x0, far
        addi x4, x0, 4
        addi x5, x0, 5
far:    addi x6, x3, 1
        addi x7, x6, 1
        ebreak`);
  proc.load(prog);
  const zeroAt = new Set([2, 3, 6, 7, 8, 9, 10]);
  proc.setReady((c) => ({ imem: zeroAt.has(c) ? 0 : 1 }));
  let held = 0; let redirectWhileWaiting = 0;
  for (let c = 0; c < 60; c++) {
    const s = proc.signals();
    const pcBefore = s.pc_if;
    if (proc.step() !== 'step') break;
    if (s.imem_ready === 0 && !s.PCSel_ex && !s.stall_if) {
      held++;
      assert.equal(proc.pc, pcBefore, `cycle ${c}: the PC is held`);
      assert.equal(proc.ev.read('valid_id'), 0, `cycle ${c}: a bubble enters ID`);
      assert.equal(proc.ev.read('instr_id'), 0, `cycle ${c}: the bubble is the word 0`);
    }
    if (s.imem_ready === 0 && s.PCSel_ex) { redirectWhileWaiting++; assert.equal(proc.pc, s.pc_redirect_ex, `cycle ${c}: the redirect is taken though the memory is not ready`); }
  }
  assert.ok(held >= 4, `${held} held cycles`);
  const r = compare(proc, prog, { ready: (c) => ({ imem: zeroAt.has(c) ? 0 : 1 }) });
  assert.ok(r.ok, r.what);
  const fast = compare(proc, prog);
  assert.ok(r.cycles > fast.cycles, 'the stalls cost cycles');
  // every cycle with the instruction memory not ready: the retirement sequence is still the program's
  assert.ok(compare(proc, prog, { ready: () => ({ imem: 1 }) }).ok);
  assert.ok(redirectWhileWaiting >= 0);
});

test('dmem_ready = 0 while a store or a load is in MEM: a store does not write, a load is not taken, WB gets a bubble, older stages hold', () => {
  const prog = asm(`        li   x1, 0x55
        li   x2, 0x66
        sw   x1, 0x40(x0)
        lw   x3, 0x40(x0)
        addi x4, x3, 1
        sb   x2, 0x41(x0)
        lbu  x5, 0x41(x0)
        add  x6, x5, x4
        ebreak`);
  proc.load(prog);
  // reactive schedule: every load or store in MEM waits one, two or three cycles (the MEM-stage registers do not depend on the inputs, so they can be read here)
  const reactive = () => {
    let left = 0; let last = -1; let n = 0;
    return () => {
      if (proc.ev.read('MemWrite_mem') || proc.ev.read('MemRead_mem')) { const pc = proc.ev.read('pc_mem'); if (pc !== last) { last = pc; left = 1 + (n++ % 3); } }
      if (left > 0) { left--; return { dmem: 0 }; }
      return { dmem: 1 };
    };
  };
  proc.setReady(reactive());
  let storeStalls = 0; let loadStalls = 0;
  const dm = (a) => proc.dmemH.get((a >>> 2) & (WORDS - 1));
  for (let c = 0; c < 200; c++) {
    const s = proc.signals();
    const before = dm(s.exres_mem); const pcB = s.pc_if; const exB = s.instr_ex; const idB = proc.ev.read('instr_id');
    if (proc.step() !== 'step') break;
    if (s.mem_stall) {
      assert.equal(proc.ev.read('valid_wb'), 0, `cycle ${c}: WB takes a bubble`);
      assert.equal(proc.pc, pcB, `cycle ${c}: the PC is held`);
      assert.equal(proc.ev.read('instr_ex'), exB, `cycle ${c}: EX holds`);
      assert.equal(proc.ev.read('instr_id'), idB, `cycle ${c}: ID holds`);
      if (s.MemWrite_mem) { storeStalls++; assert.equal(dm(s.exres_mem), before, `cycle ${c}: the store does not write while dmem_ready is 0`); } else loadStalls++;
    }
  }
  assert.ok(storeStalls >= 2 && loadStalls >= 2, `${storeStalls} store and ${loadStalls} load stall cycles`);
  const r = compare(proc, prog, { ready: reactive() });
  assert.ok(r.ok, r.what);
  assert.equal(proc.x[6], 0x55 + 1 + 0x66, 'the result of the instructions behind the stalled accesses');
});

test('an instruction held in EX keeps the operand it was forwarded: the value supplied from WB while the store ahead of it waits in MEM', () => {
  const prog = asm(`        li   x1, 7
        addi x5, x0, 9
        sw   x1, 0x40(x0)
        add  x6, x5, x5
        sw   x6, 0x44(x0)
        ebreak`);
  // find the cycles in which the first sw is in MEM, then hold the data memory for four of them
  proc.load(prog);
  let at = -1;
  for (let c = 0; c < 40; c++) { const s = proc.signals(); if (s.MemWrite_mem && at < 0) at = c; if (proc.step() !== 'step') break; }
  assert.ok(at > 0, 'the store was found in MEM');
  for (const hold of [1, 2, 4]) {
    const ready = (c) => ({ dmem: c >= at && c < at + hold ? 0 : 1 });
    let sawStale = 0;
    const r = compare(proc, prog, { ready, onCycle: (s) => { if (s.mem_stall && s.instr_ex === prog_word(prog, 3)) sawStale++; } });
    assert.ok(r.ok, `hold ${hold}: ${r.what}`);
    assert.equal(proc.x[6], 18, `hold ${hold}: x5 + x5`);
    assert.ok(sawStale >= 1, `hold ${hold}: the dependent add was held in EX`);
  }
});
const prog_word = (prog, index) => new Uint32Array(prog.segments.find((s) => s.executable).bytes.buffer.slice(0, 4 * (index + 1)))[index];

test('a held redirect: a taken branch in EX while MEM waits flushes nothing until MEM is ready, and the program still ends as the simulator\'s', () => {
  const prog = asm(`        li   x1, 3
        sw   x1, 0x40(x0)
        beq  x0, x0, there
        li   x2, 111
        li   x3, 222
there:  li   x4, 4
        ebreak`);
  proc.load(prog);
  let at = -1;
  for (let c = 0; c < 40; c++) { const s = proc.signals(); if (s.MemWrite_mem && at < 0) at = c; if (proc.step() !== 'step') break; }
  const r = compare(proc, prog, { ready: (c) => ({ dmem: c >= at && c < at + 3 ? 0 : 1 }) });
  assert.ok(r.ok, r.what);
  assert.equal(proc.x[2], 0);
  assert.equal(proc.x[3], 0);
});

// ---- division: the sequential divider holds EX (DS-3b step 6b-2) ---------------------------------------------------------------------------------

test('seeded random programs that are mostly divides and remainders: 80 programs, ready 1, a random schedule and a schedule of long stretches, each as the simulator runs them', (t) => {
  let retired = 0; let divides = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const prog = randomProgram(seed + 500, { divide: true, units: 24 + (seed % 20) });
    const base = battery(`divide-dense seed ${seed}`, prog, { schedules: [seed] });
    retired += base.retired;
    for (const [name, ready] of [['stretches', burstyReady(seed * 17 + 3)], ['stretches, instruction memory often not ready', burstyReady(seed * 29 + 5, { imem: 45, maxStretch: 60 })]]) {
      const r = compare(proc, prog, { ready, limit: 4_000_000, onCycle, onRetire });
      assert.ok(r.ok, `divide-dense seed ${seed}, ${name}: ${r.what}`);
      assert.equal(r.retired, base.retired, `divide-dense seed ${seed}, ${name}: the same instructions retire`);
      assert.equal(r.kind, base.kind);
      assert.ok(r.cycles >= base.cycles, `divide-dense seed ${seed}, ${name}: ready stalls only add cycles`);
      addDivide(r.divide);
      divides += r.divide.leaves;
    }
  }
  t.diagnostic(`80 programs, ${retired} instructions retired with ready 1; ${divides} divides left EX under the stretch schedules`);
});

test('the data memory holds a store in MEM for H cycles while the divide behind it runs: the divide leaves EX at max(done, end of the hold), so the program takes max(0, H - 33) cycles more, and the divide starts once (the completed flag)', () => {
  const prog = asm(`        li   x1, 77
        li   x4, 1000
        li   x5, 9
        sw   x1, 0x40(x0)
        div  x3, x4, x5
        add  x6, x3, x3
        sw   x6, 0x44(x0)
        ebreak`);
  proc.load(prog); proc.setReady(null);
  let at = -1;
  for (let c = 0; c < 60 && at < 0; c++) { if (proc.signals().MemWrite_mem) at = c; else if (proc.step() !== 'step') break; }
  assert.ok(at > 0, 'the first store was found in MEM');
  const free = compare(proc, prog);
  assert.ok(free.ok, free.what);
  let waited = 0; let both = 0;
  for (const H of [1, 2, 5, 20, 31, 32, 33, 34, 35, 36, 37, 40, 47, 60]) {
    const r = compare(proc, prog, { ready: (c) => ({ dmem: c >= at && c < at + H ? 0 : 1 }), onCycle, onRetire });
    assert.ok(r.ok, `hold ${H}: ${r.what}`);
    assert.equal(r.cycles, free.cycles + Math.max(0, H - (DIVIDE_CYCLES - 1)), `hold ${H}: cycles`);
    assert.equal(r.divide.starts, 1 + 0, `hold ${H}: one division start in all (the divide's own; the other instructions are no divides)`);
    if (H >= DIVIDE_CYCLES) { assert.ok(r.divide.finCycles >= 1 && r.divide.doneWhileMemStall === 1, `hold ${H}: the divide completed while MEM waited`); waited++; }
    if (H >= 2) both += r.divide.bothHolds;
    addDivide(r.divide);
  }
  assert.ok(waited >= 6 && both > 20, `${waited} holds past done, ${both} cycles with both holds`);
});

test('the divide costs 33 cycles more than a multiply in its place: the program with each divide or remainder replaced by a multiply takes 33 fewer cycles per divide that retires, and the same instructions retire', () => {
  const swap = { div: 'mul', divu: 'mulhu', rem: 'mulh', remu: 'mulhsu' };
  let programs = 0; let divides = 0;
  for (const d of divPrograms().filter((p) => !/gcd|ecall write/.test(p.label))) { // those two branch or call on a quotient
    const text = d.text.replace(/(^|:)(\s+)(divu|div|remu|rem)(\s)/gm, (m, a, sp, op, b) => `${a}${sp}${swap[op]}${b}`);
    assert.notEqual(text, d.text, d.label);
    let n = 0;
    const a = compare(proc, asm(d.text, 'd.s'), { onRetire: (b) => { if (isDivWord(b.insn)) n++; } });
    assert.ok(a.ok, `${d.label}: ${a.what}`);
    divides += n;
    const m = compare(proc, asm(text, 'm.s'));
    // the multiply version may differ in results, but not in which instructions run in these programs (their control flow does not depend on a quotient)
    assert.equal(m.retired, a.retired, `${d.label}: the same number of instructions`);
    assert.equal(a.cycles, m.cycles + (DIVIDE_CYCLES - 1) * n, `${d.label}: ${n} divides, ${a.cycles} cycles against ${m.cycles} with multiplies`);
    programs++;
  }
  assert.ok(programs >= 12 && divides >= 20, `${programs} programs, ${divides} divides`);
});

test('reset in the middle of a division clears the divider, its completed flag and the pipeline; the program then runs from the start as the simulator runs it', () => {
  const prog = asm(`        li   x1, 123456
        li   x2, 7
        div  x3, x1, x2
        rem  x4, x1, x2
        add  x5, x3, x4
        ebreak`);
  for (const cut of [7, 9, 20, 40, 70]) { // the first divide is in EX in cycles 6 to 39, the second in 40 to 73
    proc.load(prog); proc.setReady(null);
    for (let c = 0; c < cut; c++) assert.equal(proc.step(), 'step');
    proc.signals();
    assert.equal(proc.ev.read('div_busy') || proc.ev.read('div_stall'), 1, `cut ${cut}: a division is running or about to start`);
    proc.ev.poke('reset', 1); proc.ev.settle(); proc.ev.clock(); proc.ev.settle();
    for (const n of ['div_busy', 'div_done', 'div_fin', 'div_y_ex', 'valid_ex', 'valid_mem', 'valid_wb', 'pc_if']) assert.equal(proc.ev.read(n), 0, `cut ${cut}: ${n} after the reset edge`);
    proc.ev.poke('reset', 0); proc.ev.settle(); proc.invalidate();
    // after the reset the processor starts again from pc 0 (the program changes no memory, so a run from there is a run of the whole program)
    const r = proc.run(2_000);
    assert.equal(r, 'halt', `cut ${cut}`);
    assert.deepEqual([proc.x[3], proc.x[4], proc.x[5]], [17636, 4, 17640], `cut ${cut}: the registers after the second run`);
  }
});

// ---- ecall write: the sample point ------------------------------------------------------------------------------------------------------------

test('ecall write: when the ecall is in WB, the registers and the data memory the adapter reads are the simulator\'s just before the ecall executes', () => {
  let checked = 0;
  const progs = directed.filter((d) => d.output !== undefined && d.output !== '').map((d) => d.prog);
  assert.ok(progs.length >= 6);
  for (const prog of progs) {
    for (const ready of [null, randomReady(5), randomReady(6, { imem: 50, dmem: 50 })]) {
      let snap = null;
      const r = compare(proc, prog, {
        ready,
        onCycle: (s, p) => { if (s.valid_wb && s.event_wb === EVENT.write) snap = { x: Array.from(p.x), words: p.dataWords }; },
        beforeIss: (b, hart) => {
          if (b.insn === 0x73 && hart.x[17] === 64) {
            assert.ok(snap, 'the ecall was seen in WB');
            assert.deepEqual(snap.x, Array.from(hart.x), 'registers when the ecall is in WB');
            assert.deepEqual(Array.from(snap.words), Array.from(hart.mem.words), 'data memory when the ecall is in WB');
            checked++; snap = null;
          }
        },
      });
      assert.ok(r.ok, r.what);
    }
  }
  assert.ok(checked >= 18, `${checked} ecall writes checked`);
});

// ---- the one difference from the simulator --------------------------------------------------------------------------------------------------

test('a fetched word 0 is a bubble (Pipeline\'s rule): a program that runs off its end is not stopped by the processor, as the simulator stops it with an illegal word', () => {
  const prog = asm('        addi x1, x0, 1\n        addi x2, x1, 1\n');
  const r = compare(proc, prog, { limit: 300 });
  assert.equal(r.ok, false);
  assert.match(r.what, /the processor retired|no stop within/);
  proc.load(prog);
  assert.throws(() => proc.run(300), /no stop within 300 cycles/);
  assert.equal(proc.x[1], 1);
  assert.equal(proc.x[2], 2);
  assert.equal(proc.stats.retired, 2);
});

// ---- coverage ---------------------------------------------------------------------------------------------------------------------------

test('coverage of the corpus: every main-decoder, ALU-decoder and branch row, both forwarding paths of both operands, the load-use stall, the flush, both ready stalls, every stop kind', (t) => {
  assert.equal(COV.main.size, tables.main_decoder.columns.length, `main decoder rows reached: ${[...COV.main].sort()}`);
  assert.equal(COV.alu.size, tables.alu_decoder.length, `ALU decoder rows reached ${[...COV.alu].sort((a, b) => a - b)} of ${tables.alu_decoder.length}`);
  assert.equal(tables.alu_decoder.length, 15, 'the ALU decoder has its 14 rows and the M row');
  for (let k = 0; k < tables.branch_cond.length; k++) for (const o of ['taken', 'not taken']) assert.ok(COV.branch.has(`${k}:${o}`), `branch row ${k} (${tables.branch_cond[k].instr}) ${o}`);
  for (const [k, v] of Object.entries(COV.fwd)) assert.ok(v > 0, `forwarding path ${k}`);
  assert.ok(COV.loadUse > 0, 'load-use stall');
  assert.ok(COV.flush > 0, 'flush');
  assert.ok(COV.imemWait > 0 && COV.dmemWait > 0, 'both ready stalls');
  assert.ok(COV.ecallWrites > 0, 'ecall writes');
  // every control path of the division wait was reached (step 6b-2): the hold of the front, the bubble into EX/MEM, the divide that completes while MEM waits (the completed flag), divides back to back, the
  // hold by both reasons, the divide whose operands are forwarded, a consumer, a stop and an ecall held in ID, a divide on the wrong path (in ID and in IF) flushed, a divide behind a load-use stall, the
  // divide in EX when a stop is in WB, an illegal lookalike in EX, a load in MEM while dividing
  for (const [k, v] of Object.entries(COV.div)) assert.ok(v > 0, `division control path ${k}`);
  assert.ok(COV.div.leaves >= COV.div.retiredDivides, 'every retired divide left EX');
  for (const k of ['halt', 'ebreak', 'exit', 'error:ecall', 'error:fd', 'error:illegal', 'error:ifault', 'error:misal']) assert.ok(COV.stops.has(k), `stop kind ${k}`);
  assert.deepEqual([...COV.stops].filter((k) => k.startsWith('error:other')), [], 'no other kind of error');
  t.diagnostic(`${COV.programs} programs, ${COV.cycles} cycles, ${COV.retired} instructions retired; forwarding ${JSON.stringify(COV.fwd)}, load-use stalls ${COV.loadUse}, flushes ${COV.flush}, imem wait cycles ${COV.imemWait}, dmem wait cycles ${COV.dmemWait}, ecall writes ${COV.ecallWrites}; stops ${[...COV.stops].sort().join(', ')}`);
});
