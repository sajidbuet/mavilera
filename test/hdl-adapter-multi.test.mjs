// hdl-adapter-multi.test.mjs -- the adapter of the multicycle view's second run source (src/arch/riscv/design-multi.js, HDL Design Studio
// DS-3 step 3) against the teaching model (src/uarch/multi.js Multicycle with the JALR state merged), both through the interface the view
// and the shell use: on every program test/hdl-multi-helpers.mjs lists, after every step, every signal of MULTI_SIGNALS, the state, the
// table rows used, the decoded mnemonic, the halt flag, the registers (pc, ir, instr_pc, rs1_q, rs2_q, alu_q, mdr), the cycle and
// instruction counts, the registers and the memory, the history the strip reads, and the same stop cycle with the same stop result and
// error text; a walk forward, back and forward again gives identical records, also by whole instructions; the stop and error cases from
// words; the M design against the instruction-level simulator at halt and at every retired instruction; the settings in which the design
// source is unavailable. It shows that the adapter on the lowered design agrees with the model on those programs; it says nothing about the
// book's RTL and is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assemble } from '../src/asm/assembler.js';
import { Multicycle } from '../src/uarch/multi.js';
import { MULTI_SIGNALS } from '../src/uarch/signals.js';
import { Hart } from '../src/core/iss.js';
import { DesignMulticycle, designFrom } from '../src/arch/riscv/design-multi.js';
import { designUnavailable } from '../src/arch/riscv/design-source.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { issRecord } from '../src/arch/riscv/design-check.js';
import { MULTI, MULTI_M, NET_MULTI, NET_MULTI_M, TABLES, T7_JALR, CAP, PROFILE_M, multiPrograms, mPrograms, issRun } from './hdl-multi-helpers.mjs';

const make = (netlist, design, prog, options) => { const d = new DesignMulticycle(netlist, design, options); d.load(prog); return d; };
const makeBase = (prog, options) => make(NET_MULTI, MULTI, prog, options);
const makeM = (prog, options) => make(NET_MULTI_M, MULTI_M, prog, options);
const modelOf = (prog, options = {}) => { const m = new Multicycle(TABLES, T7_JALR, { jalr: true, ...options }); m.load(prog); return m; };
const wordsProgram = (words) => ({ segments: [{ address: 0, executable: true, bytes: Uint8Array.from(words.flatMap((w) => [w, w >>> 8, w >>> 16, w >>> 24].map((b) => b & 0xff))) }] });
const u = (v) => v >>> 0;

/** Everything the view and the shell read from a model in one cycle (the last few history entries: what the strip shows). */
function record(m) {
  const c = m.evaluate();
  const h = m.history;
  return JSON.stringify({
    // rows.state is the state's column in the design's own state table (the order of the state codes), in the model the column of the merged
    // teaching table (JALR last): the view draws the state by name, so it is not compared
    signals: MULTI_SIGNALS.map((d) => u(c.signals[d.name])), state: c.state, next: c.next, rows: { alu: c.rows.alu, branch: c.rows.branch }, cls: c.cls, mnemonic: c.mnemonic, halt: c.halt,
    pc: u(m.pc), ir: u(m.ir), instr_pc: u(m.instr_pc), rs1_q: u(m.rs1_q), rs2_q: u(m.rs2_q), alu_q: u(m.alu_q), mdr: u(m.mdr),
    cycle: m.cycle, retired: m.retired, halted: m.halted, haltPc: m.haltPc, error: m.error, instrAddress: u(m.instrAddress),
    x: Array.from(m.x), mem: Array.from(m.mem.words),
    last: m.last ? { state: m.last.state, rd: m.last.rd, old: m.last.old, mem: m.last.mem, memOld: m.last.memOld, at: m.last.at, wait: m.last.wait ?? null } : null,
    strip: { n: h.length, tail: h.slice(-12).map((r) => [r.state, u(r.at), u(r.ir), u(r.instr_pc)]) }, dropped: m.dropped,
  });
}
const fullHistory = (m) => JSON.stringify(m.history.map((r) => [r.state, u(r.at), u(r.ir), u(r.pc), u(r.instr_pc), r.rd, r.mem, r.done]));

const totals = { programs: 0, cycles: 0, ended: 0, capped: [] };

for (const { label, prog } of multiPrograms()) {
  test(`multicycle adapter vs Multicycle: ${label}, every record after every step, the stop cycle and result`, () => {
    const model = modelOf(prog);
    const d = makeBase(prog);
    assert.equal(record(d), record(model), 'before the first step');
    let end = 'cap'; let n = 0;
    for (; n < CAP; n++) {
      const a = model.step();
      const b = d.step();
      assert.equal(b, a, `cycle ${n}: step result`);
      assert.equal(record(d), record(model), `after step ${n + 1}`);
      if (a !== 'step') { end = a; break; }
    }
    assert.equal(d.error, model.error);
    assert.deepEqual(Array.from(d.golden()), model.golden());
    assert.equal(fullHistory(d), fullHistory(model), 'the whole history');
    totals.programs++; totals.cycles += n; if (end === 'cap') totals.capped.push(label); else totals.ended++;
  });

  test(`multicycle adapter: ${label}, forward, back and forward again (also by instruction) give identical records; reset and load restart`, () => {
    const d = makeBase(prog);
    const model = modelOf(prog);
    const fwd = [record(d)];
    const N = 53; const M = 19;
    let stepped = 0;
    for (; stepped < N; stepped++) { if (d.step() !== 'step') break; model.step(); fwd.push(record(d)); }
    assert.equal(fwd.length, stepped + 1);
    if (d.halted || d.error) { assert.equal(d.back(), true, 'the stop is undone first'); assert.equal(record(d), fwd[stepped]); }
    const back = Math.min(M, stepped);
    for (let k = 1; k <= back; k++) { assert.equal(d.back(), true); assert.equal(record(d), fwd[stepped - k], `back ${k}`); }
    for (let k = stepped - back + 1; k <= stepped; k++) { assert.equal(d.step(), 'step'); assert.equal(record(d), fwd[k], `forward again to ${k}`); }
    // by instruction: the same records as the model's, going forward and back
    const a = makeBase(prog); const b = modelOf(prog);
    for (let i = 0; i < 6; i++) { const ra = a.stepInstruction(); const rb = b.stepInstruction(); assert.equal(ra, rb); assert.equal(record(a), record(b), `stepInstruction ${i}`); if (ra !== 'step') break; }
    for (let i = 0; i < 4; i++) { const ra = a.backInstruction(); const rb = b.backInstruction(); assert.equal(ra, rb); assert.equal(record(a), record(b), `backInstruction ${i}`); }
    // all the way back, then the first step again
    for (let k = stepped - 1; k >= 0; k--) { assert.equal(d.back(), true); assert.equal(record(d), fwd[k], `back to ${k}`); }
    assert.equal(d.back(), false, 'nothing before the first cycle');
    d.reset();
    assert.equal(record(d), fwd[0], 'reset');
    d.step();
    d.load(prog);
    assert.equal(record(d), fwd[0], 'load again');
    assert.equal(d.lastRetirement, null);
  });
}

test('summary of the multicycle adapter comparison', (t) => {
  assert.ok(totals.programs >= 5);
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles compared after every step; the model stopped (halt or error) in ${totals.ended}; hit the ${CAP}-cycle cap: ${totals.capped.join(', ') || 'none'}`);
});

// ---- the stop and error cases ---------------------------------------------------------------------------------------------------

const ADDI = (rd, rs1, imm) => ((imm & 0xfff) << 20) | (rs1 << 15) | (rd << 7) | 0x13;
const LW = (rd, rs1, imm) => ((imm & 0xfff) << 20) | (rs1 << 15) | (0b010 << 12) | (rd << 7) | 0x03;
const JALR = (rd, rs1, imm) => ((imm & 0xfff) << 20) | (rs1 << 15) | (rd << 7) | 0x67;
const HALT = 0x0000006f;
const CASES = {
  'halt at the first word': [HALT],
  'ebreak': [ADDI(1, 0, 5), 0x00100073],
  'ecall with a7 = 93 (exit)': [ADDI(17, 0, 93), 0x00000073],
  'ecall with another a7': [ADDI(17, 0, 64), 0x00000073],
  'an instruction outside the base design (mul)': [ADDI(1, 0, 3), 0x02108133, HALT],
  'an unknown opcode': [ADDI(1, 0, 3), 0xffffffff, HALT],
  'a misaligned lw': [ADDI(1, 0, 1), LW(2, 1, 0), HALT],
};
for (const [name, words] of Object.entries(CASES)) {
  test(`multicycle stop case: ${name}: the same cycle, result and error text as the model, and a step back undoes the stop`, () => {
    const prog = wordsProgram(words);
    const model = modelOf(prog);
    const d = makeBase(prog);
    for (let n = 0; n < 30; n++) {
      const a = model.step(); const b = d.step();
      assert.equal(b, a, `step ${n}`);
      assert.equal(record(d), record(model));
      if (a !== 'step') break;
    }
    assert.notEqual(d.step(), 'step', 'a stopped processor stays stopped');
    assert.equal(d.error, model.error);
    assert.ok(d.halted || d.error);
    assert.equal(d.back(), true);
    assert.equal(model.back(), true);
    assert.equal(record(d), record(model));
  });
}

test('jalr runs on the design and stops on the teaching model without the JALR state (W-D43)', () => {
  const prog = wordsProgram([ADDI(1, 0, 12), JALR(2, 1, 0), ADDI(3, 0, 99), HALT]); // jump to 12 (the halt), x2 = 8
  const d = makeBase(prog);
  assert.equal(d.run(), 'halt');
  assert.equal(d.x[2], 8);
  assert.equal(d.x[3], 0, 'the instruction after jalr was skipped');
  const plain = new Multicycle(TABLES, T7_JALR, { jalr: false });
  plain.load(prog);
  assert.equal(plain.run(), 'error');
  assert.match(plain.error, /jalr/);
  assert.ok(d.jalrAvailable && d.jalr);
});

test('the state names come from the design\'s own state table; a design without one is refused with its reason', () => {
  const d = makeBase(wordsProgram([HALT]));
  assert.equal(d.state, 'FETCH');
  assert.equal(d.evaluate().rows.state, 0);
  const broken = JSON.parse(JSON.stringify(MULTI));
  delete broken.hardware.tables.fsm_outputs;
  assert.throws(() => new DesignMulticycle(NET_MULTI, broken), /state-output table/);
  assert.throws(() => new DesignMulticycle(NET_MULTI, { ...MULTI, hardware: { ...MULTI.hardware, isa: [] } }), /instruction set/);
});

// ---- the M design --------------------------------------------------------------------------------------------------------------

/** The simulator's records of a program on the multicycle memory organisation with the M instructions, then its halt. */
function issRecords(prog) {
  const hart = new Hart(prog, { profile: PROFILE_M });
  const out = [];
  for (let i = 0; i < 20000; i++) {
    let rec;
    try { rec = hart.step(); } catch (e) { return { records: out, end: 'error' }; }
    if (!rec || rec.halt) return { records: out, end: 'halt', pc: hart.pc };
    out.push(issRecord(hart, rec, i));
  }
  return { records: out, end: 'cap' };
}

let mCompared = 0; let mRecords = 0;
for (const { label, prog } of mPrograms()) {
  test(`M design (multicycle): ${label}: the registers and memory at halt equal the instruction-level simulator's, and so does every retirement record`, () => {
    const d = makeM(prog);
    assert.equal(d.run(200000), 'halt');
    const iss = issRun(prog);
    for (let i = 0; i < 32; i++) assert.equal(d.x[i], u(iss.x[i]), `x${i}`);
    const words = d.mem.words;
    for (let i = 0; i < words.length; i++) assert.equal(words[i], u(iss.words[i]), `memory word ${i}`);
    assert.equal(d.retired, iss.instret, 'instructions retired');
    // every retirement record, in order
    const ref = issRecords(prog);
    assert.equal(ref.end, 'halt');
    const e = makeM(prog);
    const got = [];
    for (let guard = 0; guard < 200000; guard++) {
      const before = e.retired;
      const r = e.step();
      if (r !== 'step') break;
      if (e.retired > before) got.push(e.lastRetirement);
    }
    assert.equal(got.length, ref.records.length);
    got.forEach((rec, i) => assert.deepEqual(rec, ref.records[i], `retirement ${i} (pc ${u(rec.pc).toString(16)})`));
    mCompared += 32 + words.length; mRecords += got.length;
  });
}

test('M design (multicycle): summary', (t) => { assert.ok(mRecords > 100); t.diagnostic(`${mRecords} retirement records and ${mCompared} final values compared with the instruction-level simulator`); });

test('the base design stops at an M instruction as the teaching model does; the M design runs it', () => {
  const prog = wordsProgram([ADDI(1, 0, 6), ADDI(2, 0, 7), 0x02208333, HALT]); // mul x6, x1, x2
  const base = makeBase(prog); assert.equal(base.run(), 'error'); assert.match(base.error, /not implemented by the multicycle processor/);
  const m = makeM(prog); assert.equal(m.run(), 'halt'); assert.equal(m.x[6], 42);
});

test('retirement records on the base design equal the simulator\'s on a program with loads, stores, branches, jal and jalr', () => {
  const text = `
        li   x1, 0x200
        li   x2, 5
        sw   x2, 0(x1)
        lw   x3, 0(x1)
        add  x4, x3, x2
        beq  x4, x2, skip
        addi x5, x0, 7
skip:   jal  x6, fn
        addi x7, x0, 9
        jal  x0, end
fn:     jalr x0, 0(x6)
end:    jal  x0, end
`;
  const prog = assemble([{ name: 'r.s', text }], { profile: 'ch07' });
  assert.ok(prog.ok, JSON.stringify(prog.errors));
  const ref = issRecords(prog);
  const d = makeBase(prog);
  const got = [];
  for (let guard = 0; guard < 1000; guard++) { const b = d.retired; if (d.step() !== 'step') break; if (d.retired > b) got.push(d.lastRetirement); }
  assert.equal(got.length, ref.records.length);
  got.forEach((rec, i) => assert.deepEqual(rec, ref.records[i], `retirement ${i}`));
  // a step back to the first instruction leaves no retirement
  while (d.back());
  assert.equal(d.lastRetirement, null);
});

// ---- the settings the design does not have, and the exported text ----------------------------------------------------------------

test('the multicycle design is unavailable with a memory system, with a stated reason', () => {
  assert.equal(designUnavailable({ view: 'multi' }), null);
  assert.equal(designUnavailable({ view: 'multi', memsys: { timed: true } }), 'memsys');
  const reasons = RISCV_STRINGS.multi.designUnavailable;
  assert.deepEqual(Object.keys(reasons).sort(), ['memsys']);
  assert.match(reasons.memsys, /generated design/);
});

test('the adapter has no memory system; the design is lowered once and emitted deterministically', () => {
  const d = makeBase(wordsProgram([HALT]));
  assert.equal(d.memsys, null);
  const f = designFrom(MULTI);
  assert.equal(f.name, 'riscv_multi');
  assert.equal(JSON.stringify(f.emit().files.map((x) => x.name)), JSON.stringify(designFrom(MULTI).emit().files.map((x) => x.name)));
  assert.equal(f.create(null, { historyLimit: 0 }) instanceof DesignMulticycle, true);
});

test('a history limit: the oldest cycles are dropped as in the model', () => {
  const prog = assemble([{ name: 'h.s', text: 'loop: addi x1, x1, 1\njal x0, loop\n' }], { profile: 'ch07' });
  const model = modelOf(prog, { historyLimit: 10 });
  const d = makeBase(prog, { historyLimit: 10 });
  for (let i = 0; i < 40; i++) { model.step(); d.step(); }
  assert.equal(d.dropped, model.dropped);
  assert.equal(d.history.length, 10);
  let backs = 0; while (d.back()) backs++;
  let mbacks = 0; while (model.back()) mbacks++;
  assert.equal(backs, mbacks);
  assert.equal(record(d), record(model));
});
