// hdl-multi-lower.test.mjs -- the multicycle designs of DS-3 step 1 (HDL Design Studio roadmap §9.4): content/designs/riscv-multi.json (the
// Chapter 7 processor from the component library, the JALR state included) and riscv-multi-m.overlay.json (the same with RV32M), lowered by
// src/hdl/lower.js and run by src/hdl/evaluator.js.
//  - riscv-multi, and riscv-multi-m on programs without M instructions, are in per-cycle lock-step with the multicycle model
//    (src/uarch/multi.js, the Chapter 7 tables with the JALR state merged as src/uarch/ch07-jalr.js does it, the JALR state on) on every
//    signal of MULTI_SIGNALS: every shipped example and template that the ch07 profile accepts, and the book's Chapter 7 programs
//    where the book repository is present (MES_BOOK). A program that does not halt is compared for 20,000 cycles.
//  - riscv-multi-m on RV32M programs written for this test (corner operands, division by zero, overflow, a loop): the registers and the
//    memory at the halt equal those of the instruction-level simulator (src/core/iss.js, the Chapter 7 profile with the M instructions).
//  - the design check that the next-state table's classes agree with the main decoder's columns fires on broken copies; deliberate
//    faults (a wrong transition, a missing write-back, a missing JALR state, a disabled M result) make the comparisons fail.
// It shows that the lowered designs agree with the model and the simulator on those programs; it is not the verification record of
// spec §15 and says nothing about RTL (the comparison with the book's RTL is test/hdl-multi-yosys-lockstep.test.mjs).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assemble } from '../src/asm/assembler.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { validate, CELL_TYPES, SEQUENTIAL_TYPES } from '../src/hdl/netlist.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { validateDesign, serialiseDesign } from '../src/hdl/design.js';
import { MULTI_SIGNALS, MC_STATES } from '../src/uarch/signals.js';
import { OPCODE } from '../src/isa/encoding.js';
import { PROFILES } from '../src/core/profiles.js';
import { baseDesign, withM } from '../tools/make-design-multi.mjs';
import {
  MULTI, MULTI_M, GEOMETRY7, NET_MULTI, NET_MULTI_M, CAP, M_EXT, PROFILE_M, copy, multiPrograms, mPrograms, lockstep, runToHalt, issRun, compareFinal,
  startMulti, TABLES, BOOK,
} from './hdl-multi-helpers.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const OPTIONS = { signals: MULTI_SIGNALS, blocks: GEOMETRY7.elements.map((e) => e.id), opcodes: Object.values(OPCODE) };
const DESIGNS = [['riscv-multi', MULTI, NET_MULTI], ['riscv-multi-m', MULTI_M, NET_MULTI_M]];

// ---- the designs and their netlists --------------------------------------------------------------------------------------------

for (const [name, design, netlist] of DESIGNS) {
  test(`${name}: the design is valid with no error and no warning, and the netlist is accepted by validate() and the evaluator without a warning`, (t) => {
    assert.deepEqual(validateDesign(design, LIBRARY, OPTIONS), []);
    assert.deepEqual(validate(netlist), []);
    const cells = Object.values(netlist.modules[design.hardware.name].cells);
    const allowed = new Set([...CELL_TYPES, ...SEQUENTIAL_TYPES]);
    for (const c of cells) assert.ok(allowed.has(c.type), `cell type ${c.type}`);
    const by = {};
    for (const c of cells) by[c.type] = (by[c.type] ?? 0) + 1;
    const ev = new Evaluator(netlist);
    assert.deepEqual(ev.warnings, []);
    t.diagnostic(`${design.hardware.components.length} components, ${design.hardware.nets.length} nets, ${Object.keys(design.hardware.tables).length} tables; ${cells.length} cells (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')}); ${ev.info.flipFlopCells} flip-flop cell(s), ${ev.info.flipFlopBits} flip-flop bit(s); memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
  });

  test(`${name}: the net names are the ${MULTI_SIGNALS.length} names of MULTI_SIGNALS with their widths; the memories are named mem and rf; the profile is ch07`, () => {
    const ev = new Evaluator(netlist);
    const have = new Map(ev.signals().map((s) => [s.name, s.width]));
    const nets = new Map(design.hardware.nets.map((n) => [n.name, n.width]));
    for (const s of MULTI_SIGNALS) { assert.equal(have.get(s.name), s.width, `netlist: ${s.name}`); assert.equal(nets.get(s.name), s.width, `design: ${s.name}`); }
    for (const n of design.hardware.nets) assert.equal(have.get(n.name), n.width, n.name);
    assert.deepEqual([...ev.memories.keys()].sort(), ['mem', 'rf']);
    assert.equal(ev.clockSignal, 'clk');
    assert.equal(design.profile, 'ch07');
    assert.ok(PROFILES[design.profile]);
    assert.deepEqual(Object.keys(design.teaching.signals).sort(), MULTI_SIGNALS.map((s) => s.name).sort());
  });

  test(`${name}: component ids are the drawing's block names where one component is one block; the controller's components are the block cu`, () => {
    const blocks = new Set(GEOMETRY7.elements.map((e) => e.id));
    const ids = new Set(design.hardware.components.map((c) => c.id));
    for (const b of blocks) if (b !== 'cu') assert.ok(ids.has(b), `the component ${b} (a block of the drawing)`);
    assert.deepEqual([...new Set(Object.values(design.layout.blocks))].sort(), [...blocks].sort());
    for (const [id, b] of Object.entries(design.layout.blocks)) if (id !== b) assert.equal(b, 'cu', id);
  });

  test(`${name}: the lowered netlist is byte-identical on every run and does not depend on the order of keys in the design`, () => {
    const a = JSON.stringify(lower(design, LIBRARY));
    assert.equal(JSON.stringify(lower(copy(design), LIBRARY)), a);
    const shuffle = (v) => (Array.isArray(v) ? v.map(shuffle) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, shuffle(v[k])])) : v);
    assert.equal(JSON.stringify(lower(shuffle(design), LIBRARY)), a);
  });
}

test('the files are what tools/make-design-multi.mjs writes, and the M design is the base design with the RV32M change only', () => {
  assert.equal(serialiseDesign(MULTI), serialiseDesign(baseDesign()));
  assert.equal(serialiseDesign(MULTI_M), serialiseDesign(withM(baseDesign())));
  const ids = (d) => new Set(d.hardware.components.map((c) => c.id));
  const added = [...ids(MULTI_M)].filter((i) => !ids(MULTI).has(i)).sort();
  assert.deepEqual(added, ['aqm', 'g_mext', 'is_md', 'md', 'md_const', 's_instr25']);
  assert.deepEqual([...ids(MULTI)].filter((i) => !ids(MULTI_M).has(i)), []);
  const changed = MULTI.hardware.components.filter((c) => JSON.stringify(c) !== JSON.stringify(MULTI_M.hardware.components.find((x) => x.id === c.id))).map((c) => c.id).sort();
  assert.deepEqual(changed, ['alu_decoder', 'aq']);
  for (const k of Object.keys(MULTI.hardware.tables)) if (k !== 'alu_decoder') assert.deepEqual(MULTI_M.hardware.tables[k], MULTI.hardware.tables[k], k);
  assert.deepEqual(MULTI_M.teaching, MULTI.teaching);
  assert.deepEqual(MULTI_M.layout, MULTI.layout);
});

test('the instruction sets: the Chapter 7 profile for riscv-multi (JALR included), with the eight M instructions for riscv-multi-m; both lists sorted', () => {
  assert.deepEqual(MULTI.hardware.isa, [...PROFILES.ch07.isa].sort());
  assert.ok(MULTI.hardware.isa.includes('jalr'));
  assert.deepEqual(MULTI_M.hardware.isa, [...PROFILES.ch07.isa, ...M_EXT].sort());
  assert.equal(MULTI_M.hardware.isa.length, MULTI.hardware.isa.length + 8);
  assert.deepEqual([...PROFILE_M.isa].sort(), MULTI_M.hardware.isa);
});

test('the tables are the book\'s: the Chapter 6 tables and the Chapter 7 controller with the JALR state (14 states, 24 transitions)', () => {
  const t = MULTI.hardware.tables;
  for (const k of ['alu_decoder', 'alu_ops', 'branch_cond', 'imm_sel', 'main_decoder']) assert.deepEqual(t[k], TABLES[k], k);
  assert.deepEqual(t.fsm_outputs.columns.map((c) => c.state), MC_STATES);
  assert.deepEqual(t.fsm_outputs.columns.map((c) => c.code), MC_STATES.map((_, i) => i));
  assert.equal(t.fsm_next.transitions.length, 24);
  assert.ok(t.fsm_next.transitions.some((r) => r.from === 'JALR' && r.to === 'JAL'));
});

// ---- reset ---------------------------------------------------------------------------------------------------------------------

for (const [name, , netlist] of DESIGNS) {
  test(`${name}: reset in the middle of a store does not write the memory (writes are gated with NOT reset), and holds the processor in FETCH at pc 0`, () => {
    const prog = assemble([{ name: 'r.s', text: 'addi x5, x0, 7\nsw x5, 0x200(x0)\nloop: jal x0, loop\n' }], { profile: 'ch07' });
    const ev = startMulti(netlist, prog);
    let n = 0;
    while (ev.read('state') !== 5 && n++ < 50) ev.clock(); // MEMWR: MemWrite is 1 in this cycle
    assert.equal(ev.read('state'), 5);
    assert.equal(ev.read('MemWrite'), 1);
    const mem = ev.memories.get('mem');
    assert.equal(mem.get(0x200 >>> 2), 0);
    ev.poke('reset', 1); ev.settle();
    ev.clock();
    assert.equal(mem.get(0x200 >>> 2), 0, 'the store did not happen on the reset edge');
    assert.equal(ev.read('state'), 0);
    assert.equal(ev.read('pc'), 0);
    for (const r of ['ir', 'instr_pc', 'mdr', 'rs1_q', 'rs2_q', 'alu_q']) assert.equal(ev.read(r), 0, r);
    ev.poke('reset', 0); ev.settle();
    for (let k = 0; k < 4 + 4 + 4; k++) ev.clock(); // the program runs again from the start
    assert.equal(mem.get(0x200 >>> 2), 7);
    assert.equal(ev.memories.get('rf').get(5), 7);
  });
}

// ---- lock-step with the model --------------------------------------------------------------------------------------------------

const programs = multiPrograms();
const seen = { states: new Set(), alu: new Set(), branch: new Set() };
const totals = { multi: { programs: 0, cycles: 0, compared: 0, ended: 0, capped: [] }, 'multi-m': { programs: 0, cycles: 0, compared: 0, ended: 0, capped: [] } };
const record = (key, label, r) => { const t = totals[key]; t.programs++; t.cycles += r.cycles; t.compared += r.compared; if (r.end === 'cap') t.capped.push(label); else t.ended++; };

test('the shipped examples and templates that assemble under ch07, and the book\'s Chapter 7 programs, are found', (t) => {
  assert.ok(programs.filter((p) => !p.book).length >= 10, 'shipped programs');
  const skipBook = !existsSync(join(BOOK, 'code', 'chapter07', 'programs'));
  if (!skipBook) assert.ok(programs.filter((p) => p.book).length >= 4, 'the book\'s programs');
  t.diagnostic(`${programs.length} programs assemble under ch07: ${programs.filter((p) => p.label.startsWith('examples')).length} examples, ${programs.filter((p) => p.label.startsWith('templates')).length} templates, ${programs.filter((p) => p.book).length} of the book${skipBook ? ' (book repository not found: set MES_BOOK)' : ''}`);
});

for (const [key, name, netlist] of [['multi', 'riscv-multi', NET_MULTI], ['multi-m', 'riscv-multi-m', NET_MULTI_M]]) {
  for (const p of programs) {
    test(`lock-step ${name}: ${p.label}, every MULTI_SIGNALS signal of every cycle equals the model's`, (t) => {
      const r = lockstep(netlist, p.prog, key === 'multi' ? { seen } : {});
      record(key, p.label, r);
      if (p.book) assert.equal(r.end, 'halt', 'a program of the book halts');
      t.diagnostic(`${r.cycles} cycles, ${r.compared} values, model ended: ${r.end}`);
    });
  }
}

test('summary of the lock-step runs, and the golden dump of one program from the netlist', (t) => {
  for (const [k, v] of Object.entries(totals)) {
    assert.ok(v.programs >= 10, `${k}: programs were compared`);
    t.diagnostic(`${k}: ${v.programs} programs, ${v.cycles} cycles, ${v.compared} signal values compared (${MULTI_SIGNALS.length} signals); the model stopped (halt or error) in ${v.ended}; hit the ${CAP}-cycle cap: ${v.capped.join(', ') || 'none'}`);
  }
  const p = programs.find((x) => x.label.endsWith('full') || x.label.includes('full'));
  assert.ok(p, 'a program named full');
  for (const [, , netlist] of DESIGNS) {
    const r = lockstep(netlist, p.prog);
    const rf = r.ev.memories.get('rf'); const mem = r.ev.memories.get('mem');
    for (let i = 0; i < 32; i++) assert.equal(rf.get(i), r.model.x[i], `x${i}`);
    for (let i = 0; i < 256; i++) assert.equal(mem.get(i), r.model.mem.words[i], `mem[${i}]`);
  }
});

test('states, ALU decoder rows and branch rows reached by the lock-step programs (coverage of the oracle)', (t) => {
  const nAlu = TABLES.alu_decoder.length; const nBr = TABLES.branch_cond.length;
  const miss = (set, n) => Array.from({ length: n }, (_, i) => i).filter((i) => !set.has(i));
  t.diagnostic(`states ${seen.states.size}/${MC_STATES.length}; ALU decoder rows ${[...seen.alu].filter((i) => i >= 0).length}/${nAlu} (not reached: ${miss(seen.alu, nAlu).join(',') || 'none'}); branch rows ${seen.branch.size}/${nBr} (not reached: ${miss(seen.branch, nBr).join(',') || 'none'})`);
  assert.equal(seen.states.size, MC_STATES.length, `every state is reached (missing: ${MC_STATES.filter((s) => !seen.states.has(s)).join(', ')})`);
});

// ---- RV32M against the instruction-level simulator -----------------------------------------------------------------------------

const mProgs = mPrograms();
const mTotals = { programs: 0, instructions: 0, cycles: 0, values: 0 };
for (const m of mProgs) {
  test(`riscv-multi-m: RV32M program "${m.label}": registers and memory at the halt equal the instruction-level simulator's`, (t) => {
    const iss = issRun(m.prog);
    const { ev, cycles } = runToHalt(NET_MULTI_M, m.prog);
    const values = compareFinal(ev, iss, m.label);
    assert.ok(iss.words.some((w, i) => i >= 128 && w !== 0), 'the program leaves results in memory');
    mTotals.programs++; mTotals.instructions += iss.instret; mTotals.cycles += cycles; mTotals.values += values;
    t.diagnostic(`${iss.instret} instructions, ${cycles} cycles, ${values} values (32 registers, 256 memory words)`);
  });
}

test('summary of the RV32M comparison; riscv-multi (no M unit) does not give the simulator\'s results on an M program', (t) => {
  assert.ok(mTotals.programs >= 10);
  t.diagnostic(`${mTotals.programs} M programs, ${mTotals.instructions} instructions, ${mTotals.cycles} cycles, ${mTotals.values} values compared with the instruction-level simulator`);
  // the M instructions are an R-type encoding the base design does not decode as M: it must differ (control for the comparison)
  const m = mProgs.find((x) => x.label.startsWith('corner operands 1'));
  const iss = issRun(m.prog);
  const { ev } = runToHalt(NET_MULTI, m.prog);
  assert.throws(() => compareFinal(ev, iss, 'base design'), /memory word|x\d+/);
});

test('an M instruction takes the four cycles of an R-type instruction; the I instructions keep their cycle counts', () => {
  const prog = assemble([{ name: 'c.s', text: 'li x1, 100\nli x2, 7\nmul x3, x1, x2\ndiv x4, x1, x2\nadd x5, x1, x2\nloop: jal x0, loop\n' }], { profile: PROFILE_M });
  const { cycles } = runToHalt(NET_MULTI_M, prog); // halt word is `loop: jal x0, loop`
  assert.equal(cycles, 4 * 5, 'five instructions of four cycles each');
});

// ---- the design check: next-state classes against the main decoder -----------------------------------------------------------------

test('class agreement: the unchanged designs have none of the problems; a broken copy gives each error and the warning', () => {
  const codes = (d) => validateDesign(d, LIBRARY, OPTIONS).map((p) => p.code);
  assert.deepEqual(codes(MULTI), []);
  const a = copy(MULTI); a.hardware.tables.fsm_next.classes.find((c) => c.class === 'lw').op = 7; // lw is opcode 3 in the decoder
  const pa = validateDesign(a, LIBRARY, OPTIONS);
  assert.deepEqual(pa.map((p) => p.code), ['class-opcode-mismatch']);
  assert.equal(pa[0].severity, 'error'); assert.equal(pa[0].component, 'fsm_next'); assert.equal(pa[0].table, 'fsm_next'); assert.equal(pa[0].field, 'class');
  assert.match(pa[0].message, /class "lw" has the opcode 7.*opcode 3/);

  const b = copy(MULTI); b.hardware.tables.fsm_next.classes.find((c) => c.class === 'sw').class = 'store'; // the decoder calls opcode 35 "sw"
  b.hardware.tables.fsm_next.transitions.forEach((r) => { if (Array.isArray(r.on)) r.on = r.on.map((c) => (c === 'sw' ? 'store' : c)); });
  const pb = validateDesign(b, LIBRARY, OPTIONS);
  assert.deepEqual(pb.map((p) => p.code), ['class-name-mismatch']);
  assert.match(pb[0].message, /"store".*opcode 35.*calls "sw"/);

  const c = copy(MULTI); c.hardware.tables.fsm_next.classes.push({ class: 'fence', op: 15 }); // no such column in the decoder
  const pc = validateDesign(c, LIBRARY, OPTIONS);
  assert.deepEqual(pc.map((p) => p.code), ['class-not-in-decoder']);
  assert.equal(pc[0].severity, 'error');

  const d = copy(MULTI); // a decoder column the next-state table does not know: its opcode takes the "other" row (a warning)
  d.hardware.tables.fsm_next.classes = d.hardware.tables.fsm_next.classes.filter((x) => x.class !== 'auipc');
  d.hardware.tables.fsm_next.transitions = d.hardware.tables.fsm_next.transitions.filter((r) => !(Array.isArray(r.on) && r.on.includes('auipc')));
  const pd = validateDesign(d, LIBRARY, OPTIONS);
  assert.deepEqual(pd.map((p) => p.code), ['class-missing-in-next-state']);
  assert.equal(pd[0].severity, 'warning'); assert.equal(pd[0].component, 'main_decoder'); assert.equal(pd[0].table, 'main_decoder');
  // the M design too; a decoder with another opcode net is not compared
  const e = copy(MULTI_M); e.hardware.tables.fsm_next.classes.find((x) => x.class === 'jal').op = 100;
  assert.deepEqual(codes(e), ['class-opcode-mismatch']);
});

test('a design profile must be a non-empty string', () => {
  const d = copy(MULTI); d.profile = '';
  assert.deepEqual(validateDesign(d, LIBRARY, OPTIONS).map((p) => p.code), ['bad-profile']);
  delete d.profile;
  assert.deepEqual(validateDesign(d, LIBRARY, OPTIONS), []);
});

// ---- deliberate faults ------------------------------------------------------------------------------------------------------------

const probe = assemble([{ name: 'p.s', text: `        addi x1, x0, 5
        addi x2, x0, 9
        add  x3, x1, x2
        sub  x4, x2, x1
        sw   x3, 0x200(x0)
        lw   x5, 0x200(x0)
        beq  x5, x3, ok
        addi x6, x0, 1
ok:     bne  x5, x3, skip         # not taken: the values are equal
        addi x11, x0, 5
skip:   lui  x7, 0x12345
        auipc x8, 0
        jal  x9, f
        addi x10, x0, 77
        jal  x0, done
f:      jalr x0, 0(x9)
done:   sw   x10, 0x204(x0)
halt:   jal  x0, halt
` }], { profile: 'ch07' });

test('the fault-free designs agree with the model on the probe program (control for the faults below)', () => {
  assert.equal(lockstep(NET_MULTI, probe).end, 'halt');
  assert.equal(lockstep(NET_MULTI_M, probe).end, 'halt');
});

const faults = [
  ['a wrong transition (DECODE goes to EXEC_I for an R-type instruction)', (d) => { d.hardware.tables.fsm_next.transitions.find((r) => r.from === 'DECODE' && r.to === 'EXEC_R').to = 'EXEC_I'; }],
  ['a missing write-back (EXECWB does not write the register file)', (d) => { d.hardware.tables.fsm_outputs.columns.find((c) => c.state === 'EXECWB').values.RegWrite = '0'; }],
  ['a wrong output (FETCH does not load the instruction register)', (d) => { d.hardware.tables.fsm_outputs.columns.find((c) => c.state === 'FETCH').values.IRWrite = '0'; }],
  ['the JALR state taken out (JALR goes back to FETCH)', (d) => { d.hardware.tables.fsm_next.transitions.find((r) => r.from === 'JALR').to = 'FETCH'; }],
  ['a wrong ALU decoder row (sub gives add)', (d) => { d.hardware.tables.alu_decoder.find((r) => r.used_by === 'sub').ALUCtrl = '0000'; }],
  ['a wrong branch condition (bne is taken on zero)', (d) => { d.hardware.tables.branch_cond.find((r) => r.instr === 'bne').BranchTaken = 'zero'; }],
];
for (const [what, edit] of faults) {
  test(`deliberate fault: ${what} makes the lock-step with the model fail`, () => {
    const d = copy(MULTI); edit(d);
    const problems = validateDesign(d, LIBRARY, OPTIONS).filter((p) => p.severity === 'error');
    assert.deepEqual(problems, [], 'the faulty design is still a valid design (the fault is semantic)');
    assert.throws(() => lockstep(lower(d, LIBRARY), probe), /cycle \d+ \(state \w+, pc [0-9a-f]+\): \w+/);
  });
}

test('deliberate fault: the M result not chosen for alu_q (the code of the unit changed) makes the comparison with the simulator fail', () => {
  const d = copy(MULTI_M);
  d.hardware.components.find((c) => c.id === 'md_const').params.value = 13;
  const m = mProgs.find((x) => x.label.startsWith('corner operands 2'));
  const { ev } = runToHalt(lower(d, LIBRARY), m.prog);
  assert.throws(() => compareFinal(ev, issRun(m.prog), 'faulty'), /memory word \d+|x\d+/);
});

test('deliberate fault: the unit\'s operation taken from the wrong field makes the comparison with the simulator fail', () => {
  const d = copy(MULTI_M);
  d.hardware.nets.push({ name: 'op3', width: 3 });
  d.hardware.components.push({ id: 's_op3', type: 'slice', params: { inWidth: 32, lsb: 13, width: 3 }, connect: { in: 'ir', out: 'op3' } });
  d.hardware.components.find((c) => c.id === 'md').connect.op = 'op3'; // bits 15:13, not 14:12
  assert.deepEqual(validateDesign(d, LIBRARY, OPTIONS).filter((p) => p.severity === 'error'), []);
  const m = mProgs.find((x) => x.label.startsWith('random operands 1'));
  const { ev } = runToHalt(lower(d, LIBRARY), m.prog);
  assert.throws(() => compareFinal(ev, issRun(m.prog), 'faulty'), /memory word \d+|x\d+/);
});
