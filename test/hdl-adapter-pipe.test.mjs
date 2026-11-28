// hdl-adapter-pipe.test.mjs -- the adapter of the pipelined view's second run source (src/arch/riscv/design-pipe.js, HDL Design Studio
// DS-3 step 3) against the teaching model (src/uarch/pipe.js Pipeline, hazard mode full, no predictor, branches resolved in EX), both through
// the interface the view, the pipeline summary and the shell use: on every program test/hdl-pipe-helpers.mjs lists, after every step, every
// signal of PIPE_SIGNALS and PIPE_EXT_SIGNALS, the sequence numbers of the stages, the hazard reasons, the table rows used, the instances of
// the sequence numbers and the diagram record of each cycle (trace, recordAt, instance), the statistics, the PC, the halt PC, the registers
// and the data memory, and the same stop cycle with the same stop result and error text; a walk forward, back and forward again gives
// identical records; the stop and error cases from words; the M design against the instruction-level simulator at halt and at every retired
// instruction; the settings in which the design source is unavailable. It shows that the adapter on the lowered design agrees with the
// model on those programs; it says nothing about the book's RTL and is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assemble } from '../src/asm/assembler.js';
import { Pipeline } from '../src/uarch/pipe.js';
import { hazardSummary, cpiParts, diagramRows, pipeEvents, predictionStats } from '../src/uarch/pipe-summary.js';
import { PIPE_SIGNALS, PIPE_EXT_SIGNALS } from '../src/uarch/signals.js';
import { Hart } from '../src/core/iss.js';
import { DesignPipeline, designFrom } from '../src/arch/riscv/design-pipe.js';
import { designUnavailable } from '../src/arch/riscv/design-source.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { issRecord } from '../src/arch/riscv/design-check.js';
import { PIPE, PIPE_M, NET_PIPE, NET_PIPE_M, TABLES, CAP, PROFILE_PM, pipePrograms, pipeMPrograms, issRun, stageDesign } from './hdl-pipe-helpers.mjs';
import { DesignMulticycle } from '../src/arch/riscv/design-multi.js';
import { MULTI, NET_MULTI } from './hdl-multi-helpers.mjs';
import { lower } from '../src/hdl/lower.js';
import { LIBRARY } from '../src/hdl/library.js';

const make = (netlist, design, prog, options) => { const d = new DesignPipeline(netlist, design, options); d.load(prog); return d; };
const makeBase = (prog, options) => make(NET_PIPE, PIPE, prog, options);
const makeM = (prog, options) => make(NET_PIPE_M, PIPE_M, prog, options);
const modelOf = (prog, options = {}) => { const m = new Pipeline(TABLES, { hazard: 'full', predictor: 'none', early: false, ...options }); m.load(prog); return m; };
const wordsProgram = (words) => ({ segments: [{ address: 0, executable: true, bytes: Uint8Array.from(words.flatMap((w) => [w, w >>> 8, w >>> 16, w >>> 24].map((b) => b & 0xff))) }] });
const u = (v) => v >>> 0;
const NAMES = [...PIPE_SIGNALS, ...PIPE_EXT_SIGNALS].map((d) => d.name);

/** Everything the view, the summary and the shell read from a model in one cycle. */
function record(m, { diagram = true } = {}) {
  const c = m.evaluate();
  const t = m.trace;
  const seqs = Object.values(c.seq);
  return JSON.stringify({
    signals: NAMES.map((n) => u(c.signals[n])), seq: c.seq, lwStall: c.lwStall, brStall: c.brStall, stale: c.stale, rows: c.rows, bp: c.bp, halt: c.halt,
    pc: u(m.pc), cycle: m.cycle, halted: m.halted, haltPc: m.haltPc, error: m.error, stats: m.stats, x: Array.from(m.x), dmem: Array.from(m.dmem.words),
    imem: Array.from(m.imem.words), last: m.last ? { rd: m.last.rd, old: m.last.old, mem: m.last.mem, memOld: m.last.memOld } : null,
    now: m.recordAt(m.cycle), ...(diagram ? { traceN: t.length, tail: t.slice(-8), instances: seqs.map((q) => m.instance(q)) } : {}), dropped: m.dropped,
    penalty: m.penalty, early: m.early, hazard: m.hazard, bpKind: m.bp.kind, bpTable: Array.from(m.bp.table),
  });
}
const wholeTrace = (m) => JSON.stringify([m.trace, [...m.instances.entries()]]);
const summaries = (m) => JSON.stringify([hazardSummary(m), cpiParts(m), diagramRows(m, 0, Math.max(m.cycle, m.trace.length - 1)), pipeEvents(m.evaluate()), predictionStats(m.stats)]);

const totals = { programs: 0, cycles: 0, ended: 0, capped: [] };

for (const { label, prog } of pipePrograms()) {
  test(`pipelined adapter vs Pipeline: ${label}, every record after every step, the stop cycle and result`, () => {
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
    assert.equal(wholeTrace(d), wholeTrace(model), 'the whole diagram record and every instance');
    assert.equal(summaries(d), summaries(model), 'the hazard summary, CPI parts, diagram rows, events and prediction statistics');
    totals.programs++; totals.cycles += n; if (end === 'cap') totals.capped.push(label); else totals.ended++;
  });

  test(`pipelined adapter: ${label}, forward, back and forward again give identical records; reset and load restart`, () => {
    const d = makeBase(prog);
    // the diagram record of the cycles run before is kept over a step back, as in the model, so it is left out of this walk's records
    // and compared with the model's after the same walk
    const W = { diagram: false };
    const fwd = [record(d, W)];
    const N = 53; const M = 19;
    let stepped = 0;
    for (; stepped < N; stepped++) { if (d.step() !== 'step') break; fwd.push(record(d, W)); }
    assert.equal(fwd.length, stepped + 1);
    if (d.halted || d.error) { assert.equal(d.back(), true, 'the stop is undone first'); assert.equal(record(d, W), fwd[stepped]); }
    const back = Math.min(M, stepped);
    for (let k = 1; k <= back; k++) { assert.equal(d.back(), true); assert.equal(record(d, W), fwd[stepped - k], `back ${k}`); }
    for (let k = stepped - back + 1; k <= stepped; k++) { assert.equal(d.step(), 'step'); assert.equal(record(d, W), fwd[k], `forward again to ${k}`); }
    // the same walk on the model: the records agree after the walk, including the diagram records kept over the step back
    const model = modelOf(prog);
    for (let k = 0; k < stepped; k++) model.step();
    for (let k = 0; k < back; k++) model.back();
    for (let k = 0; k < back; k++) model.step();
    assert.equal(record(d), record(model), 'after the same walk on the model');
    for (let k = stepped - 1; k >= 0; k--) { assert.equal(d.back(), true); assert.equal(record(d, W), fwd[k], `back to ${k}`); }
    assert.equal(d.back(), false, 'nothing before the first cycle');
    d.reset();
    assert.equal(record(d, W), fwd[0], 'reset');
    d.step();
    d.load(prog);
    assert.equal(record(d, W), fwd[0], 'load again');
    assert.equal(d.lastRetirement, null);
  });
}

test('summary of the pipelined adapter comparison', (t) => {
  assert.ok(totals.programs >= 5);
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles compared after every step; the model stopped (halt or error) in ${totals.ended}; hit the ${CAP}-cycle cap: ${totals.capped.join(', ') || 'none'}`);
});

// ---- the stop and error cases ---------------------------------------------------------------------------------------------------

const ADDI = (rd, rs1, imm) => ((imm & 0xfff) << 20) | (rs1 << 15) | (rd << 7) | 0x13;
const LW = (rd, rs1, imm) => ((imm & 0xfff) << 20) | (rs1 << 15) | (0b010 << 12) | (rd << 7) | 0x03;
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
  test(`pipelined stop case: ${name}: the same cycle, result and error text as the model, and a step back undoes the stop`, () => {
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

// ---- the M design and the retirement records ------------------------------------------------------------------------------------

/** The simulator's records of a program (Harvard organisation of Chapter 8, with the M instructions), then how it ended. */
function issRecords(prog, profile = PROFILE_PM) {
  const hart = new Hart(prog, { profile });
  const out = [];
  for (let i = 0; i < 20000; i++) {
    let rec;
    try { rec = hart.step(); } catch (e) { return { records: out, end: 'error' }; }
    if (!rec || rec.halt) return { records: out, end: 'halt', pc: hart.pc };
    out.push(issRecord(hart, rec, i));
  }
  return { records: out, end: 'cap' };
}

/** The retirement records the design gives, in order, up to its halt (the records of a design that stops with an error are those before it). */
function retirements(d, guard = 200000) {
  const got = [];
  for (let i = 0; i < guard; i++) {
    const before = d.lastRetirement;
    if (d.step() !== 'step') break;
    if (d.lastRetirement !== before) got.push(d.lastRetirement);
  }
  return got;
}

let mCompared = 0; let mRecords = 0;
for (const { label, prog } of pipeMPrograms()) {
  test(`M design (pipelined): ${label}: the registers and memory at halt equal the instruction-level simulator's, and so does every retirement record`, () => {
    const d = makeM(prog);
    assert.equal(d.run(200000), 'halt');
    const iss = issRun(prog, PROFILE_PM);
    for (let i = 0; i < 32; i++) assert.equal(d.x[i], u(iss.x[i]), `x${i}`);
    const words = d.dmem.words;
    for (let i = 0; i < words.length; i++) assert.equal(words[i], u(iss.words[i]), `data word ${i}`);
    assert.equal(d.stats.retired, iss.instret, 'instructions retired');
    const ref = issRecords(prog);
    assert.equal(ref.end, 'halt');
    const got = retirements(makeM(prog));
    assert.equal(got.length, ref.records.length);
    got.forEach((rec, i) => assert.deepEqual(rec, ref.records[i], `retirement ${i} (pc ${u(rec.pc).toString(16)})`));
    mCompared += 32 + words.length; mRecords += got.length;
  });
}

test('M design (pipelined): summary', (t) => { assert.ok(mRecords > 100); t.diagnostic(`${mRecords} retirement records and ${mCompared} final values compared with the instruction-level simulator`); });

test('retirement records of the base design equal the simulator\'s on every shipped program that halts, in order', () => {
  let programs = 0; let records = 0;
  for (const { label, prog } of pipePrograms()) {
    const ref = issRecords(prog);
    if (ref.end !== 'halt') continue;
    const d = makeBase(prog);
    const got = retirements(d);
    assert.equal(got.length, ref.records.length, `${label}: the number retired`);
    got.forEach((rec, i) => assert.deepEqual(rec, ref.records[i], `${label}: retirement ${i}`));
    assert.equal(d.stats.retired, ref.records.length, `${label}: stats.retired`);
    programs++; records += got.length;
  }
  assert.ok(programs >= 20 && records > 500, `${programs} programs, ${records} records`);
});

test('the base design stops at an M instruction as the teaching model does; the M design runs it', () => {
  const prog = wordsProgram([ADDI(1, 0, 6), ADDI(2, 0, 7), 0x02208333, HALT]); // mul x6, x1, x2
  const model = modelOf(prog); const base = makeBase(prog);
  assert.equal(base.run(), model.run());
  assert.equal(base.error, model.error);
  assert.match(base.error, /not implemented by the pipelined processor/);
  const m = makeM(prog); assert.equal(m.run(), 'halt'); assert.equal(m.x[6], 42);
});

test('retirement of a step back: the last record returns to the one before the undone cycle', () => {
  const prog = assemble([{ name: 'r.s', text: 'addi x1, x0, 1\naddi x2, x1, 2\naddi x3, x2, 3\naddi x4, x3, 4\naddi x5, x4, 5\nloop: jal x0, loop\n' }], { profile: 'ch08' });
  const d = makeBase(prog);
  const seen = [d.lastRetirement];
  for (let i = 0; i < 9; i++) { d.step(); seen.push(d.lastRetirement); }
  for (let i = 8; i >= 0; i--) { d.back(); assert.deepEqual(d.lastRetirement, seen[i], `back to cycle ${i}`); }
});

// ---- the design's own fixed settings, and the hazard-laboratory stages as table edits -----------------------------------------------

test('the adapter has the complete hazard unit, no predictor and resolution in EX: the settings it lacks are fixed, not emulated', () => {
  const d = makeBase(wordsProgram([HALT]));
  assert.equal(d.hazard, 'full');
  assert.equal(d.early, false);
  assert.equal(d.bp.kind, 'none');
  assert.equal(d.memsys, null);
  assert.equal(d.penalty, 2);
});

test('a design without the flush (the hazard table lost it) runs and its diagram says so, as the model\'s mode "stall" does', () => {
  const edited = stageDesign(PIPE, 'stall'); // forwarding both rows, the load-use row, no flush row
  const net = lower(edited, LIBRARY);
  const prog = pipePrograms().find((p) => p.label === 'examples/ch08-loop.s')?.prog ?? pipePrograms()[0].prog;
  const model = modelOf(prog, { hazard: 'stall' });
  const d = make(net, edited, prog);
  for (let i = 0; i < 400; i++) {
    const a = model.step(); const b = d.step();
    assert.equal(b, a, `step ${i}`);
    assert.equal(record(d).replace(/"hazard":"[a-z]+"/, ''), record(model).replace(/"hazard":"[a-z]+"/, ''), `after step ${i + 1}`);
    if (a !== 'step') break;
  }
});

// ---- the settings the design does not have, and the exported text ----------------------------------------------------------------

test('the pipelined design is unavailable with a memory system, early resolution, a reduced hazard mode or a predictor, each with a stated reason', () => {
  assert.equal(designUnavailable({ view: 'pipe' }), null);
  assert.equal(designUnavailable({ view: 'pipe', memsys: { timed: true } }), 'memsys');
  assert.equal(designUnavailable({ view: 'pipe', early: true }), 'early');
  assert.equal(designUnavailable({ view: 'pipe', hazard: true }), 'hazard');
  assert.equal(designUnavailable({ view: 'pipe', predictor: true }), 'predictor');
  assert.equal(designUnavailable({ view: 'pipe', predictor: true, hazard: true }), 'hazard');
  const reasons = RISCV_STRINGS.pipe.designUnavailable;
  assert.deepEqual(Object.keys(reasons).sort(), ['early', 'hazard', 'memsys', 'predictor']);
  for (const [k, text] of Object.entries(reasons)) assert.ok(typeof text === 'string' && text.length > 20 && /generated design/.test(text), `reason ${k}`);
});

test('a design without the nets the view reads, or without an instruction set, is refused with its reason', () => {
  assert.throws(() => new DesignPipeline(NET_PIPE, { ...PIPE, hardware: { ...PIPE.hardware, isa: [] } }), /instruction set/);
  // the multicycle design is not a pipelined design (and the pipelined design is not a multicycle one)
  assert.throws(() => new DesignPipeline(NET_MULTI, MULTI), /has no net .*pipelined design/);
  assert.throws(() => new DesignMulticycle(NET_PIPE, PIPE), /state-output table/);
  assert.throws(() => new DesignMulticycle(NET_PIPE, { ...PIPE, hardware: { ...PIPE.hardware, tables: { ...PIPE.hardware.tables, fsm_outputs: MULTI.hardware.tables.fsm_outputs } } }), /has no net .*multicycle/);
  const f = designFrom(PIPE);
  assert.equal(f.name, 'riscv_pipe');
  assert.equal(f.create(null, { historyLimit: 0 }) instanceof DesignPipeline, true);
});

test('a history limit: the oldest cycles are dropped as in the model', () => {
  const prog = assemble([{ name: 'h.s', text: 'loop: addi x1, x1, 1\njal x0, loop\n' }], { profile: 'ch08' });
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
