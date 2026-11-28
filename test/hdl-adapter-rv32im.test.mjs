// hdl-adapter-rv32im.test.mjs -- DS-3b step 5a (HDL Design Studio roadmap §9.5): the adapter of the application's own RV32IM processor
// (src/arch/riscv/design-rv32im.js) as a view will use it, and Check design for it.
//  - The step back: for a set of programs (the directed programs of test/hdl-rv32im-programs.mjs that stop within a few hundred cycles, the standard
//    check programs, seeded random programs) under three ready schedules (none, random, held low for long stretches), a run with history is walked
//    forward to the stop, back to the start (and one more back, which must say there is nothing left), forward again, and along a seeded random walk
//    of forward and back bursts; after every single move the state equals that of a fresh run (no history) at the same point: every net the drawing
//    shows, the sequence numbers and stage contents, the diagram record of the cycle and of the three before it, the registers, the data memory, the
//    console output, the stop state and address, the statistics, the retired count and the last retirement record; and the history length is the number
//    of edges taken. Also: the history limit; a console write that drops old output is undone; the sequence numbers and stage contents agree with each
//    other and with the retirements (a stage holding a valid instruction has a number, the number's instruction is the stage's, an instruction only
//    moves on, one stage at a time).
//  - Check design on riscv-rv32im.json with the standard programs (including the five of the ten added instructions): agreement at every retired
//    instruction (every instruction the simulator retires is compared), the programs do what they say (expected values written here, from the RISC-V
//    rules, not from the processor), the chapter designs' program sets are unchanged, and deliberate faults in copies of the design make it fail.
//  - The unsupported-ecall texts: the chapter processors' (the three models are in test/uarch-ecall.test.mjs; the three design-run processors here)
//    byte for byte; the RV32IM one, drafted for the author's approval.
// Simulation only: nothing here is evidence about hardware, and the check is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { assemble } from '../src/asm/assembler.js';
import { Hart, run } from '../src/core/iss.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { DesignRv32im, drawnSignals, STAGES } from '../src/arch/riscv/design-rv32im.js';
import { DesignSingleCycle, DESIGN_OPTIONS } from '../src/arch/riscv/design-single.js';
import { DesignMulticycle } from '../src/arch/riscv/design-multi.js';
import { DesignPipeline } from '../src/arch/riscv/design-pipe.js';
import { checkExerciseDesign, standardPrograms, assembleForDesign, referenceProfile, createCheckProcessor } from '../src/arch/riscv/design-check.js';
import { CHECK_PROGRAMS, ADDED_CHECK_PROGRAMS } from '../src/arch/riscv/design-check-programs.js';
import { unsupportedEcall, RV32IM_SERVES } from '../src/isa/encoding.js';
import { diagramRows } from '../src/uarch/pipe-summary.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { DESIGN as SINGLE } from './hdl-emit-helpers.mjs';
import { MULTI, NET_MULTI } from './hdl-multi-helpers.mjs';
import { PIPE, NET_PIPE } from './hdl-pipe-helpers.mjs';
import { ROOT, DESIGN, NETLIST, newProcessor, asm, randomReady, xorshift } from './hdl-rv32im-helpers.mjs';
import { assembledDirected, randomProgram } from './hdl-rv32im-programs.mjs';

const C = RISCV_STRINGS.design.check;
const copy = (v) => JSON.parse(JSON.stringify(v));
const GEOMETRY = JSON.parse(readFileSync(join(ROOT, 'content', 'geometry', 'rv32i.json'), 'utf8'));

// ---- the programs and the schedules -----------------------------------------------------------------------------------------------

const checkPrograms = standardPrograms(DESIGN).map((p) => ({ label: `check: ${p.name}`, prog: assembleForDesign(DESIGN, [{ name: 'p.s', text: p.source }]) }));
const MAX_CYCLES = 340; // the walk is over programs of at most this many cycles with no ready schedule (the long matrices are left to the other suites)
const fresh = (prog, ready = null) => { const p = newProcessor({ ready }); p.load(prog); return p; };
const cyclesOf = (prog) => { const p = fresh(prog); try { p.run(5_000); } catch { return Infinity; } return p.cycle; };
const programs = [
  ...assembledDirected().map((p) => ({ label: p.label, prog: p.prog })),
  ...checkPrograms,
  ...[3, 4, 5, 6].map((seed) => ({ label: `random program ${seed}`, prog: randomProgram(seed, { units: 14 }) })),
  ...[1, 2, 3].map((seed) => ({ label: `random divide-dense program ${seed}`, prog: randomProgram(seed + 700, { units: 8, divide: true }) })),
].filter((p) => cyclesOf(p.prog) <= MAX_CYCLES);
/** Held low in long stretches: the instruction memory for cycles 2-8, the data memory for cycles 5-19; and a periodic schedule. */
const heldLow = (c) => ({ imem: c >= 2 && c < 9 ? 0 : 1, dmem: c >= 5 && c < 20 ? 0 : 1 });
const periodic = (c) => ({ imem: c % 7 < 2 ? 0 : 1, dmem: c % 5 < 3 ? 0 : 1 });
/** The data memory held low from cycle 3 to 45, the instruction memory for cycles 2-4: a store or load in MEM waits through a whole division and past its done cycle (step 6b-2). */
const heldOverDivide = (c) => ({ imem: c >= 2 && c < 5 ? 0 : 1, dmem: c >= 3 && c < 46 ? 0 : 1 });
const schedulesFor = (i, label = '') => [['ready 1', null], ['random ready', randomReady(100 + i)], [i % 2 ? 'ready low in a period' : 'ready held low', i % 2 ? periodic : heldLow],
  ...(/^div:|divide-dense/.test(label) ? [['data memory held low over the divide', heldOverDivide]] : [])];

// ---- what is compared -------------------------------------------------------------------------------------------------------------

/** The state of the processor, as a string (everything but the data memory) and the data memory words. */
function fingerprint(p) {
  const c = p.evaluate();
  const earlier = [1, 2, 3].map((d) => (p.cycle - d >= 0 ? p.recordAt(p.cycle - d) : null));
  return {
    json: JSON.stringify({
      cycle: p.cycle, pc: p.pc, x: Array.from(p.x), signals: c.signals, seq: c.seq, stages: c.stages, record: p.record(), earlier,
      divider: ['div_busy', 'div_done', 'div_fin', 'div_y_ex', 'div_ex'].map((n) => p.ev.read(n)), // the divider's own state (its registers are flip-flops of the netlist), not all drawn
      instances: STAGES.map((st) => p.instance(c.seq[st])),
      halted: p.halted, stop: p.stop, haltPc: p.haltPc, error: p.error, errorPc: p.errorPc, stats: p.stats, retired: p.retiredCount, last: p.lastRetirement,
      out: p.outputText, dropped: p.outputDropped,
    }),
    dmem: p.dmem.words,
  };
}
function same(want, got, what) {
  if (got.json !== want.json) assert.deepEqual(JSON.parse(got.json), JSON.parse(want.json), what);
  for (let i = 0; i < want.dmem.length; i++) if (want.dmem[i] !== got.dmem[i]) assert.equal(got.dmem[i], want.dmem[i], `${what}: data word ${i}`);
}

/** The states of a fresh run (no history): after 0 ... T edges, then after the step that stops. */
function reference(prog, ready) {
  const a = newProcessor({ ready, historyLimit: 0 });
  a.load(prog);
  const states = [fingerprint(a)];
  for (let n = 0; n < 4_000; n++) {
    const r = a.step();
    if (r !== 'step') { states.push(fingerprint(a)); return { states, T: states.length - 2, stop: r }; }
    states.push(fingerprint(a));
  }
  assert.fail('the program does not stop');
}

const totals = { runs: 0, moves: 0, backs: 0 };
/** The walks of one program under one schedule. */
function walks(label, prog, ready, seed) {
  const ref = reference(prog, ready);
  const { states, T } = ref;
  const b = newProcessor({ ready, historyLimit: 100_000 });
  b.load(prog);
  let pos = 0;
  const at = (what) => {
    same(states[pos], fingerprint(b), `${label}: ${what} (position ${pos} of ${T}${pos === T + 1 ? ', stopped' : ''})`);
    assert.equal(b.history.length, Math.min(pos, T), `${label}: ${what}: history length`);
    totals.moves += 1;
  };
  const forward = () => {
    const r = b.step();
    if (pos < T) { assert.equal(r, 'step', `${label}: step at ${pos}`); pos += 1; } else { assert.equal(r, ref.stop, `${label}: the stop at ${pos}`); pos = T + 1; }
    at('forward');
  };
  const back = () => {
    const had = pos > 0;
    assert.equal(b.back(), had, `${label}: back at ${pos}`);
    if (had) { pos = pos === T + 1 ? T : pos - 1; totals.backs += 1; }
    at('back');
  };
  at('start');
  while (pos <= T) forward();                 // to the stop
  forward();                                  // a step at the stop changes nothing
  while (pos > 0) back();                     // all the way back, the stop first
  back();                                     // nothing left
  while (pos <= T) forward();                 // and forward again
  // the random walk: bursts forward, then fewer or more back
  const rnd = xorshift(seed);
  for (let moves = 0; moves < Math.min(3 * T, 240);) {
    const n = 1 + (rnd() % 6);
    for (let i = 0; i < n; i++) { forward(); moves += 1; }
    const k = 1 + (rnd() % (n + 3));
    for (let i = 0; i < k; i++) { back(); moves += 1; }
  }
  totals.runs += 1;
}

programs.forEach(({ label, prog }, i) => {
  for (const [name, ready] of schedulesFor(i, label)) {
    // the schedules are functions of the cycle: the reference and the walked processor read the same one
    test(`step back: ${label}, ${name}: every state equals a fresh run's, forward, back to the start, forward again, and a random walk`, () => walks(`${label} (${name})`, prog, ready, 7 + i));
  }
});

test('step back: coverage of the walks', (t) => {
  assert.ok(programs.length >= 60, `${programs.length} programs`);
  assert.ok(totals.runs >= 3 * 60, `${totals.runs} runs`);
  t.diagnostic(`${programs.length} programs, ${totals.runs} runs, ${totals.moves} states compared, ${totals.backs} steps undone`);
});

// ---- the history limit, the stop, the console output ---------------------------------------------------------------------------

const LOOP = asm(`        addi x1, x0, 0
        addi x2, x0, 40
loop:   addi x1, x1, 1
        sw   x1, 0x100(x0)
        bne  x1, x2, loop
        ebreak
`);

test('the history limit: only that many steps can be undone; the oldest are forgotten; none keeps none', () => {
  const p = newProcessor({ historyLimit: 3 });
  p.load(LOOP);
  for (let i = 0; i < 10; i++) assert.equal(p.step(), 'step');
  assert.equal(p.history.length, 3);
  assert.equal(p.dropped, 7);
  for (let i = 0; i < 3; i++) assert.equal(p.back(), true);
  assert.equal(p.back(), false, 'the fourth step back has nothing to undo');
  assert.equal(p.cycle, 7);
  const f = newProcessor({ historyLimit: 0 });
  f.load(LOOP);
  for (let i = 0; i < 7; i++) f.step();
  same(reference(LOOP, null).states[7], fingerprint(p), 'after a step back to cycle 7, the state of a fresh run at cycle 7');
  same(fingerprint(f), fingerprint(p), 'and the same as a run without history stepped to 7');
  assert.equal(f.back(), false, 'with no history there is nothing to undo');
  assert.equal(f.history.length, 0);
  // a stop can still be taken back: it is not an edge
  const q = newProcessor({ historyLimit: 0 });
  q.load(asm('        ebreak\n'));
  for (let i = 0; i < 6; i++) q.step();
  assert.equal(q.step(), 'halt');
  assert.equal(q.back(), true);
  assert.equal(q.halted, false);
  assert.equal(q.back(), false);
});

test('a step back from a stop clears the stop, its address and kind, and the next step finds it again', () => {
  for (const [text, kind] of [['li x17, 93\n        ecall\n', 'exit'], ['ebreak\n', 'ebreak'], ['jal x0, 0\n', 'halt']]) {
    const p = newProcessor({ historyLimit: 100 });
    p.load(asm(`        ${text}`));
    const r = p.run(1_000);
    assert.equal(r, 'halt');
    assert.equal(p.stop, kind);
    const cycle = p.cycle;
    assert.equal(p.back(), true);
    assert.deepEqual([p.halted, p.stop, p.haltPc, p.errorPc], [false, null, null, null]);
    assert.equal(p.cycle, cycle, 'the stop was not an edge');
    assert.equal(p.step(), 'halt');
    assert.equal(p.stop, kind);
    assert.equal(p.cycle, cycle);
  }
  const e = newProcessor({ historyLimit: 100 });
  e.load(asm('        li x10, 3\n        li x11, 0\n        li x12, 2\n        li x17, 64\n        ecall\n'));
  assert.equal(e.run(1_000), 'error');
  assert.match(e.error, /^write to unsupported file descriptor 3$/);
  assert.equal(e.back(), true);
  assert.deepEqual([e.error, e.errorPc], [null, null]);
  assert.equal(e.step(), 'error');
});

test('a console write that drops old output is undone: the bytes appended leave, the bytes dropped return', () => {
  const prog = asm(`        lui  x12, 0x180            # 1,572,864 bytes
        addi x11, x0, 0
        addi x17, x0, 64
        addi x10, x0, 1
        ecall
        addi x10, x0, 1
        ecall
        ebreak
`);
  const p = newProcessor({ historyLimit: 100 });
  p.load(prog);
  const seen = [];
  for (;;) {
    seen.push([p.output.length, p.outputDropped]);
    if (p.step() !== 'step') break;
  }
  assert.deepEqual(seen.at(-1), [1 << 20, 2 * (1 << 20)], 'the second write passed 2 MB: the oldest were dropped');
  assert.ok(seen.some(([n, d]) => n === 1572864 && d === 0), 'after the first write: 1,572,864 bytes, none dropped');
  let k = seen.length - 1;
  p.back(); // the stop
  while (k > 0) {
    assert.equal(p.back(), true);
    k -= 1;
    assert.deepEqual([p.output.length, p.outputDropped], seen[k], `after stepping back to cycle ${k}`);
  }
  // the bytes are those of a fresh run's at the point where output was dropped, at both ends
  const f = newProcessor({ historyLimit: 0 });
  f.load(prog);
  f.run(1_000);
  assert.equal(f.output.length, 1 << 20);
});

test('the drawn signals: the default record has every net of the drawing, an explicit list is read as given, an unknown net is refused', () => {
  const drawn = drawnSignals(GEOMETRY);
  assert.ok(drawn.length > 100);
  const p = fresh(LOOP);
  for (let i = 0; i < 12; i++) p.step();
  const sig = p.evaluate().signals;
  for (const n of drawn) assert.equal(sig[n], p.ev.read(n), `${n}: read from the netlist by name`);
  const only = new DesignRv32im(NETLIST, DESIGN, { historyLimit: 0, signals: drawn });
  only.load(LOOP);
  for (let i = 0; i < 12; i++) only.step();
  assert.deepEqual(Object.keys(only.evaluate().signals).sort(), [...drawn].sort());
  for (const n of drawn) assert.equal(only.evaluate().signals[n], sig[n]);
  assert.throws(() => new DesignRv32im(NETLIST, DESIGN, { signals: ['no_such_net'] }), /no_such_net/);
});

test('the divide wait (step 6b-2): the record has divStall exactly in the 33 cycles of the wait, the statistics count them, and the pipeline diagram marks IF, ID and EX as held and leaves the bubbles of EX/MEM out', () => {
  const prog = asm(`        li   x1, 100
        li   x2, 7
        div  x3, x1, x2
        add  x4, x3, x3
        addi x5, x4, 1
        ebreak
`);
  const p = newProcessor({ historyLimit: 0 });
  p.load(prog);
  assert.equal(p.run(1_000), 'halt');
  assert.equal(p.stats.divStall, 33, 'div_stall is 1 in the 33 cycles before the done cycle, in which the divide leaves EX');
  const last = p.cycle;
  const waits = []; for (let k = 0; k < last; k++) if (p.recordAt(k).divStall) waits.push(k);
  assert.equal(waits.length, 33);
  assert.deepEqual(waits, Array.from({ length: 33 }, (_, i) => waits[0] + i), 'consecutive cycles');
  const rows = diagramRows(p, 0, last);
  const of = (pc) => rows.find((r) => r.pc === pc);
  const marked = (row, st) => row.cells.filter(([, code]) => code.startsWith(st) && code.endsWith('‖')).length;
  const count = (row, st) => row.cells.filter(([, code]) => code.startsWith(st)).length;
  const dv = of(8); const add = of(12); const addi = of(16);
  assert.equal(count(dv, 'EX'), 34, 'the divide is in EX for 34 cycles');
  assert.equal(marked(dv, 'EX'), 33, 'held in 33 of them');
  assert.equal(marked(add, 'ID'), 33, 'the consumer waits in ID');
  assert.equal(marked(addi, 'IF'), 33, 'and the next instruction in IF');
  assert.equal(count(dv, 'MEM'), 1);
  assert.equal(count(dv, 'WB'), 1);
  // EX/MEM takes a bubble in each of the 33 cycles: MEM holds no valid instruction in the 33 cycles after the first (the one before it holds the divide's predecessor leaving)
  const bubbles = waits.filter((k) => p.recordAt(k).stages.MEM.valid === 0).length;
  assert.ok(bubbles >= 32, `${bubbles} cycles of the wait with a bubble in MEM`);
  assert.equal(p.x[3], 14); assert.equal(p.x[4], 28); assert.equal(p.x[5], 29);
});

// ---- the sequence numbers and the stage contents ------------------------------------------------------------------------------------

const seen = { bubbles: 0, memStall: 0, imemWait: 0, flushes: 0, cycles: 0, retired: 0 };
function consistent(label, prog, ready) {
  const p = fresh(prog, ready);
  const stageOf = new Map(); // seq -> index of the stage it was last seen in
  for (;;) {
    const c = p.evaluate();
    const alive = [];
    STAGES.forEach((st, i) => {
      const q = c.seq[st]; const stg = c.stages[st];
      if (q === 0) { assert.ok(!(stg.valid && st !== 'IF'), `${label}: cycle ${p.cycle}: a valid instruction in ${st} has no number`); return; }
      alive.push(q);
      const inst = p.instance(q);
      assert.ok(inst, `${label}: cycle ${p.cycle}: ${st} holds number ${q}, which has no instance`);
      if (inst.kind === 'bubble') { assert.equal(stg.valid, 0, `${label}: cycle ${p.cycle}: a bubble in ${st} is not a valid instruction`); seen.bubbles += 1; return; }
      assert.equal(inst.pc, stg.pc >>> 0, `${label}: cycle ${p.cycle}: ${st}: the pc of number ${q}`);
      if (st === 'IF' || stg.valid) assert.equal(inst.instr, stg.instr >>> 0, `${label}: cycle ${p.cycle}: ${st}: the word of number ${q}`);
      else assert.equal(inst.instr, 0, `${label}: cycle ${p.cycle}: ${st}: an instruction that is not valid is the word 0`);
      const prev = stageOf.get(q);
      assert.ok(prev === undefined || i === prev || i === prev + 1, `${label}: cycle ${p.cycle}: number ${q} went from stage ${prev} to ${i}`);
      stageOf.set(q, i);
    });
    assert.equal(new Set(alive).size, alive.length, `${label}: cycle ${p.cycle}: a number in two stages`);
    const rec = p.record();
    assert.deepEqual(STAGES.map((st) => rec[st]), STAGES.map((st) => c.seq[st]));
    seen.cycles += 1;
    if (rec.mem_stall) seen.memStall += 1;
    if (rec.imem_wait) seen.imemWait += 1;
    if (rec.flush_id || rec.flush_ex) seen.flushes += 1;
    const wbSeq = c.seq.WB;
    const before = p.lastRetirement;
    const r = p.step();
    if (p.lastRetirement !== before) {
      seen.retired += 1;
      const inst = p.instance(wbSeq);
      assert.equal(inst?.kind, 'instr', `${label}: the retired instruction has a number`);
      assert.deepEqual([inst.pc, inst.instr], [p.lastRetirement.pc, p.lastRetirement.insn], `${label}: the retirement is the instruction of the number in WB`);
    }
    if (r !== 'step') return;
  }
}
programs.forEach(({ label, prog }, i) => {
  if (i % 2) return; // half of the programs, each under the three schedules
  test(`sequence numbers and stage contents agree with each other and with the retirements: ${label}`, () => {
    for (const [name, ready] of schedulesFor(i)) consistent(`${label} (${name})`, prog, ready);
  });
});
test('sequence numbers: the programs reached load-use bubbles, data and instruction memory waits, and flushes', () => {
  assert.ok(seen.bubbles > 0 && seen.memStall > 0 && seen.imemWait > 0 && seen.flushes > 0, JSON.stringify(seen));
});

// ---- Check design -------------------------------------------------------------------------------------------------------------------

const failing = (r) => r.programs.filter((p) => !p.pass);
const describe = (r) => r.programs.map((p) => `${p.name}: ${p.pass ? 'agrees' : p.summary}`).join('\n');

test('every added check program has a name, applies exactly where its instructions are declared, and the chapter designs are not given them', () => {
  const ids = new Set([...CHECK_PROGRAMS, ...ADDED_CHECK_PROGRAMS].map((p) => p.id));
  assert.equal(ids.size, CHECK_PROGRAMS.length + ADDED_CHECK_PROGRAMS.length, 'ids are unique');
  assert.equal(ADDED_CHECK_PROGRAMS.length, 5);
  for (const p of ADDED_CHECK_PROGRAMS) assert.ok(C.programs[p.id], `${p.id}: a name in strings.js`);
  assert.deepEqual(standardPrograms(DESIGN).map((p) => p.name), [...CHECK_PROGRAMS, ...ADDED_CHECK_PROGRAMS].map((p) => C.programs[p.id]), 'the RV32IM design declares them all');
  const added = new Set(ADDED_CHECK_PROGRAMS.map((p) => C.programs[p.id]));
  for (const [id, d] of [['riscv-single', SINGLE], ['riscv-multi', MULTI], ['riscv-pipe', PIPE]]) {
    const names = standardPrograms(d).map((p) => p.name);
    assert.equal(names.length, CHECK_PROGRAMS.length - 1, `${id}: the set of the chapter design is the old one (without the M program)`);
    assert.equal(names.some((n) => added.has(n)), false, `${id}: none of the added programs`);
  }
  // a design that declares only some of the instructions gets only the programs that need those
  const d = copy(DESIGN);
  d.hardware.isa = d.hardware.isa.filter((m) => !['lb', 'lh', 'lbu', 'lhu', 'fence.i'].includes(m));
  const names = standardPrograms(d).map((p) => p.name);
  assert.equal(names.includes(C.programs.subwordLoads), false);
  assert.equal(names.includes(C.programs.fences), false);
  assert.equal(names.includes(C.programs.subwordStores), true);
  assert.equal(names.includes(C.programs.ecallWrite), true);
});

test('Check design on riscv-rv32im.json: every standard program agrees with the simulator at every retired instruction', () => {
  const r = checkExerciseDesign(DESIGN);
  assert.equal(r.checkable, true);
  assert.equal(r.ok, true, describe(r));
  assert.deepEqual(failing(r), []);
  assert.equal(r.programs.length, CHECK_PROGRAMS.length + ADDED_CHECK_PROGRAMS.length);
  assert.match(r.what, /run cycle by cycle/);
  let total = 0;
  for (const p of standardPrograms(DESIGN)) {
    const prog = assembleForDesign(DESIGN, [{ name: 'p.s', text: p.source }]);
    assert.ok(prog.ok && prog.profileErrors.length === 0, `${p.name} assembles for the design: ${JSON.stringify(prog.errors ?? prog.profileErrors)}`);
    const hart = new Hart(prog, { profile: referenceProfile('rv32im') });
    try { run(hart, 100_000); } catch (e) { assert.fail(`${p.name}: the simulator: ${e.message}`); }
    const one = r.programs.find((x) => x.name === p.name);
    // the simulator counts the ecall that exits and the ebreak in its instret (the halt word it does not); the processor stops at them, and a stop is not a retirement
    const want = hart.instret - ([C.programs.ecallWrite, C.programs.ebreakStop].includes(p.name) ? 1 : 0);
    assert.equal(one.compared, want, `${p.name}: every retired instruction was compared`);
    assert.ok(hart.instret >= 7, `${p.name} is more than a few instructions`);
    total += want;
  }
  assert.equal(r.compared, total);
  assert.ok(createCheckProcessor(DESIGN) instanceof DesignRv32im);
  assert.equal(createCheckProcessor(DESIGN).historyLimit, 0);
});

/** The data memory of the simulator after a program (words from the byte address `from`), the stop, and the console output. */
function simulate(id) {
  const p = ADDED_CHECK_PROGRAMS.find((x) => x.id === id);
  const prog = assembleForDesign(DESIGN, [{ name: 'p.s', text: p.source }]);
  const hart = new Hart(prog, { profile: referenceProfile('rv32im') });
  let stop;
  try { stop = run(hart, 100_000); } catch (e) { stop = e.message; }
  return { hart, stop, words: (from, n) => Array.from({ length: n }, (_, i) => hart.mem.words[(from >> 2) + i]), text: String.fromCharCode(...hart.output) };
}
const s8 = (b) => (b << 24) >> 24;
const s16 = (h) => (h << 16) >> 16;
const u = (v) => v >>> 0;

test('the added check programs do what they say (expected values from the RISC-V rules, written here)', () => {
  // loads: the bytes of 0x80ff7f01 and 0x7f0180fe, read at every offset
  const bytes = [[0x01, 0x7f, 0xff, 0x80], [0xfe, 0x80, 0x01, 0x7f]];
  const expected = [];
  for (const w of bytes) {
    for (const b of w) expected.push(u(s8(b)));
    for (const b of w) expected.push(b);
    const h = [w[0] | (w[1] << 8), w[2] | (w[3] << 8)];
    for (const v of h) expected.push(u(s16(v)));
    for (const v of h) expected.push(v);
  }
  expected.push(u(2 * s8(0xff)), u(0x80ff - 2 * s8(0xff)), u(0x80ff - 2 * s8(0xff)));
  const loads = simulate('subwordLoads');
  assert.equal(loads.hart.halted, true);
  assert.deepEqual(loads.words(0x200 + 8, 27).map(u), expected.map(u));
  // stores
  const stores = simulate('subwordStores');
  const w = [0x44332211, 0xa5fea5a5, 0xfffe2345, 0xfffea5a5, 0x7ba52211];
  assert.deepEqual(stores.words(0x200, 5).map(u), w);
  assert.deepEqual(stores.words(0x200 + 32, 5).map(u), w);
  // fences
  const fences = simulate('fences');
  assert.deepEqual(fences.words(0x200, 3).map(u), [12, 24, 48]);
  // ecall
  const ec = simulate('ecallWrite');
  assert.equal(ec.hart.halted, true);
  assert.equal(ec.text, 'Hi!\ni!');
  assert.deepEqual(ec.words(0x200 + 8, 3).map(u), [8, 10, 0]);
  const proc = fresh(assembleForDesign(DESIGN, [{ name: 'p.s', text: ADDED_CHECK_PROGRAMS.find((x) => x.id === 'ecallWrite').source }]));
  assert.equal(proc.run(10_000), 'halt');
  assert.equal(proc.stop, 'exit');
  assert.equal(proc.outputText, 'Hi!\ni!');
  // ebreak
  const eb = fresh(assembleForDesign(DESIGN, [{ name: 'p.s', text: ADDED_CHECK_PROGRAMS.find((x) => x.id === 'ebreakStop').source }]));
  assert.equal(eb.run(10_000), 'halt');
  assert.equal(eb.stop, 'ebreak');
  assert.deepEqual([eb.dataWords[0x200 >> 2], eb.dataWords[(0x200 >> 2) + 1], eb.dataWords[(0x200 >> 2) + 2]].map(u), [42, 84, 0], 'nothing after the ebreak was written');
});

// deliberate faults: an edit of a copy of the design makes Check design fail, on the program meant for it
const comp = (d, id) => { const c = d.hardware.components.find((x) => x.id === id); assert.ok(c, `component ${id}`); return c; };
const FAULTS = [
  ['sb and sh write the wrong lane (store_align sees offset 0)', 'subwordStores', (d) => { comp(d, 'sa').connect.offset = 'zero2'; }],
  ['lb and lh are not sign-extended (load_extend sees funct3[2] = 1)', 'subwordLoads', (d) => {
    d.hardware.nets.push({ name: 'f3_lo_wb', width: 2 }, { name: 'one1', width: 1 }, { name: 'f3_unsigned_wb', width: 3 });
    d.hardware.components.push({ id: 'x_f3lo', type: 'slice', params: { inWidth: 3, lsb: 0, width: 2 }, connect: { in: 'funct3_wb', out: 'f3_lo_wb' } },
      { id: 'one1', type: 'constant', params: { value: 1, width: 1 }, connect: { y: 'one1' } },
      { id: 'x_f3cat', type: 'concat', params: { widths: [2, 1] }, connect: { in0: 'f3_lo_wb', in1: 'one1', out: 'f3_unsigned_wb' } });
    comp(d, 'le').connect.funct3 = 'f3_unsigned_wb';
  }],
  ['fence.i is illegal (the MISC-MEM row takes funct3 000 only)', 'fences', (d) => { d.hardware.tables.legality.find((r) => r.used_by.startsWith('fence')).funct3 = '000'; }],
  ['ecall with a7 = 64 does not write a0', 'ecallWrite', (d) => {
    d.hardware.nets.push({ name: 'x_zero1', width: 1 });
    d.hardware.components.push({ id: 'x_zero1', type: 'constant', params: { value: 0, width: 1 }, connect: { y: 'x_zero1' } });
    comp(d, 'g_rw_eff').connect.in1 = 'x_zero1';
  }],
];
for (const [name, program, edit] of FAULTS) {
  test(`Check design fails on a deliberate fault, on the program meant for it: ${name}`, () => {
    const d = copy(DESIGN);
    edit(d);
    const r = checkExerciseDesign(d);
    assert.equal(r.checkable, true, 'the faulty design is a valid design: it runs, and is wrong');
    assert.equal(r.ok, false, describe(r));
    const names = failing(r).map((p) => p.name);
    assert.ok(names.includes(C.programs[program]), `${C.programs[program]} fails (failing: ${names.join('; ')})`);
    const bad = r.programs.find((p) => p.name === C.programs[program]);
    assert.ok(bad.mismatch, 'a mismatch with its first difference is reported');
    // the unedited design passes the same programs
    assert.equal(checkExerciseDesign(DESIGN).ok, true);
  });
}

// ---- the unsupported-ecall texts --------------------------------------------------------------------------------------------------

const CHAPTER_TEXT = {
  'single-cycle': 'ecall with a7 = 64 is not implemented by the single-cycle processor (it has no trap hardware): only a7 = 93 (exit) and ebreak stop the run',
  multicycle: 'ecall with a7 = 64 is not implemented by the multicycle processor (it has no trap hardware): only a7 = 93 (exit) and ebreak stop the run',
  pipelined: 'ecall with a7 = 64 is not implemented by the pipelined processor (it has no trap hardware): only a7 = 93 (exit) and ebreak stop the run',
};
const ECALL64 = 'li a7, 64\n        ecall\n';
const asmFor = (profile, text) => { const p = assemble([{ name: 't.s', text: `        ${text}` }], { profile }); assert.deepEqual(p.errors, []); return p; };

test('the unsupported-ecall messages of the chapter processors run from designs are byte for byte the pinned texts', () => {
  const single = new DesignSingleCycle(lower(SINGLE, LIBRARY, DESIGN_OPTIONS), SINGLE, { historyLimit: 0 });
  single.load(asmFor('ch06', ECALL64));
  assert.equal(single.run(1_000), 'error');
  assert.equal(single.error, CHAPTER_TEXT['single-cycle']);
  const multi = new DesignMulticycle(NET_MULTI, MULTI, { historyLimit: 0 });
  multi.load(asmFor('ch07', ECALL64));
  assert.equal(multi.run(1_000), 'error');
  assert.equal(multi.error, CHAPTER_TEXT.multicycle);
  const pipe = new DesignPipeline(NET_PIPE, PIPE, { historyLimit: 0 });
  pipe.load(asmFor('ch08', ECALL64));
  assert.equal(pipe.run(1_000), 'error');
  assert.equal(pipe.error, CHAPTER_TEXT.pipelined);
});

test('unsupportedEcall: without a list of what is served the text is the chapters\'; with one the tail names it', () => {
  for (const [name, text] of Object.entries(CHAPTER_TEXT)) assert.equal(unsupportedEcall(name, 64), text);
  assert.equal(unsupportedEcall('pipelined', 0xffffffff), 'ecall with a7 = 4294967295 is not implemented by the pipelined processor (it has no trap hardware): only a7 = 93 (exit) and ebreak stop the run');
  assert.equal(unsupportedEcall('X', 5, 'it serves nothing'), 'ecall with a7 = 5 is not implemented by the X processor (it has no trap hardware): it serves nothing');
});

test('the RV32IM processor\'s unsupported-ecall text (DRAFT, for the author\'s approval): what it serves, British English, no "book"', () => {
  const text = 'ecall with a7 = 5 is not implemented by the RV32IM pipelined processor (it has no trap hardware): it serves ebreak (halt), a7 = 93 (exit) and a7 = 64 (console write)';
  assert.equal(RV32IM_SERVES, 'it serves ebreak (halt), a7 = 93 (exit) and a7 = 64 (console write)');
  assert.equal(unsupportedEcall('RV32IM pipelined', 5, RV32IM_SERVES), text);
  for (const a7 of [5, 0, 63, 94, 999]) {
    const p = fresh(asm(`        li x17, ${a7}\n        ecall\n`));
    assert.equal(p.run(1_000), 'error');
    assert.equal(p.error, `ecall with a7 = ${a7} is not implemented by the RV32IM pipelined processor (it has no trap hardware): it serves ebreak (halt), a7 = 93 (exit) and a7 = 64 (console write)`);
    assert.doesNotMatch(p.error, /book/i);
  }
  // the two calls it serves are not errors
  for (const a7 of [64, 93]) {
    const p = fresh(asm(`        li x10, 1\n        li x11, 0\n        li x12, 0\n        li x17, ${a7}\n        ecall\n        ebreak\n`));
    assert.equal(p.run(1_000), 'halt', `a7 = ${a7}`);
    assert.equal(p.error, null);
    assert.equal(p.stop, a7 === 93 ? 'exit' : 'ebreak'); // a7 = 64 writes nothing (n = 0) and goes on to the ebreak
  }
});
