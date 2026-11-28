// hdl-design-check.test.mjs -- HDL Design Studio DS-2 step 2: the design adapter on any form-2 design, its retirement records,
// the profile with a design's own instruction set, the assembler widened (or narrowed) by it, and the comparison of a design
// with the instruction-level simulator at every retired instruction (src/arch/riscv/design-check.js). It shows that the
// migrated shipped design agrees with the ISS, at retirement, on the programs of the DS-1 lock-step tests, and that a hand-edited
// design is accepted or refused and compared as stated; it is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assemble } from '../src/asm/assembler.js';
import { PROFILES, profileWithIsa, RV32I_ISA } from '../src/core/profiles.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { DesignSingleCycle, createDesignProcessor } from '../src/arch/riscv/design-single.js';
import { compareWithIss, assembleForDesign, REFERENCE_PROFILE } from '../src/arch/riscv/design-check.js';
import { DESIGN, CAP, programs } from './hdl-emit-helpers.mjs';

const clone = (d) => JSON.parse(JSON.stringify(d));
/** A copy of the shipped design with `edit(hardware)` applied. */
const edited = (edit) => { const d = clone(DESIGN); edit(d.hardware); return d; };
const removeBlt = (hw) => {
  hw.tables.branch_cond = hw.tables.branch_cond.filter((r) => r.instr !== 'blt');
  hw.isa = hw.isa.filter((m) => m !== 'blt');
};

// ---- the shipped design against the ISS ----------------------------------------------------------------------------------

const totals = { programs: 0, retired: 0, halted: 0, limit: 0, errored: 0 };
for (const { label, prog } of programs()) {
  test(`design vs ISS at every retired instruction: ${label}`, () => {
    const r = compareWithIss(DESIGN, prog, { maxRetired: CAP });
    assert.equal(r.ok, true, JSON.stringify(r.mismatch));
    assert.ok(['halt', 'error', 'limit'].includes(r.stop));
    if (r.stop === 'limit') assert.equal(r.retired, CAP);
    totals.programs++; totals.retired += r.retired;
    totals[r.stop === 'halt' ? 'halted' : r.stop === 'limit' ? 'limit' : 'errored']++;
  });
}

test('summary of the design-vs-ISS comparison', (t) => {
  assert.ok(totals.programs >= 30, `programs: ${totals.programs}`);
  t.diagnostic(`${totals.programs} programs, ${totals.retired} retired instructions compared; both halted in ${totals.halted}, both stopped with an error in ${totals.errored}, ${CAP}-instruction limit in ${totals.limit}`);
});

// ---- hand-edited designs --------------------------------------------------------------------------------------------------

const BLT_PROGRAM = [
  'addi x1, x0, 1', 'addi x2, x0, 2', 'blt x1, x2, taken', 'addi x3, x0, 9', 'taken: addi x4, x0, 4', 'halt: jal x0, halt', '',
].join('\n');
const SW_LW_PROGRAM = [
  'addi x1, x0, 77', 'sw x1, 8(x0)', 'lw x2, 8(x0)', 'addi x0, x0, 5', 'halt: jal x0, halt', '',
].join('\n');

test('a design without hardware.isa is refused, by the adapter, the comparison and the assembler, with a clear message', () => {
  const d = clone(DESIGN); delete d.hardware.isa;
  const message = /declares no instruction set \(hardware\.isa/;
  assert.throws(() => createDesignProcessor(d), message);
  assert.throws(() => new DesignSingleCycle(lower(DESIGN, LIBRARY), d), message);
  assert.throws(() => compareWithIss(d, assemble(BLT_PROGRAM, { profile: 'ch06' })), message);
  assert.throws(() => assembleForDesign(d, BLT_PROGRAM), message);
});

test('removing blt from the branch table and from isa: a program with blt is refused; adding both back, it assembles and the comparison passes', () => {
  const without = edited(removeBlt);
  const refused = assembleForDesign(without, BLT_PROGRAM);
  assert.equal(refused.profileErrors.length, 1);
  assert.equal(refused.profileErrors[0].mnemonic, 'blt');
  assert.equal(refused.profileErrors[0].chapter, null, 'the diagnostic names the design set, not Chapter 6');
  const ok0 = assembleForDesign(DESIGN, BLT_PROGRAM);
  assert.equal(ok0.profileErrors.length, 0);
  assert.equal(ok0.ok, true);

  // add the row and the mnemonic back to the edited design
  const back = clone(without);
  back.hardware.tables.branch_cond.splice(2, 0, { funct3: '100', instr: 'blt', BranchTaken: 'lt' });
  back.hardware.isa = [...back.hardware.isa, 'blt'].sort();
  const prog = assembleForDesign(back, BLT_PROGRAM);
  assert.equal(prog.profileErrors.length, 0);
  assert.equal(prog.ok, true);
  const r = compareWithIss(back, prog);
  assert.deepEqual(r, { ok: true, retired: 4, stop: 'halt' }); // the taken blt skips one addi
});

test('assembling for a design accepts the mnemonics the student added to isa and no others', () => {
  const wider = clone(DESIGN); wider.hardware.isa = [...wider.hardware.isa, 'lbu'].sort();
  assert.equal(assembleForDesign(wider, 'lbu x1, 0(x0)\n').profileErrors.length, 0);
  assert.equal(assembleForDesign(DESIGN, 'lbu x1, 0(x0)\n').profileErrors[0].mnemonic, 'lbu');
  assert.equal(assembleForDesign(DESIGN, 'mul x1, x2, x3\n').profileErrors[0].mnemonic, 'mul');
  const lab = clone(DESIGN); lab.hardware.isa = [...PROFILES.ch06.subsets.lab].sort();
  assert.equal(assembleForDesign(lab, 'bgeu x1, x2, 0\n').profileErrors[0].mnemonic, 'bgeu');
});

test('a planted wrong branch row (blt taken on ~lt): the comparison fails at the blt, with its order, pc, mnemonic and field', () => {
  const bad = edited((hw) => { hw.tables.branch_cond.find((r) => r.instr === 'blt').BranchTaken = '~lt'; });
  const r = compareWithIss(bad, assembleForDesign(bad, BLT_PROGRAM));
  assert.equal(r.ok, false);
  assert.equal(r.stop, 'mismatch');
  assert.equal(r.retired, 2);
  assert.deepEqual(r.mismatch, { order: 2, pc: 8, insn: r.mismatch.insn, mnemonic: 'blt', field: 'pcNext', expected: 16, actual: 12 });
});

test('a planted wrong ALU decoder row (xori decoded as or): the comparison fails at the xori, on the value written', () => {
  const bad = edited((hw) => { hw.tables.alu_decoder.find((r) => r.funct3 === '100').ALUCtrl = '0110'; });
  const prog = assembleForDesign(bad, 'addi x1, x0, 15\nxori x2, x1, 60\nhalt: jal x0, halt\n');
  const r = compareWithIss(bad, prog);
  assert.equal(r.ok, false);
  assert.equal(r.retired, 1);
  assert.deepEqual(r.mismatch, { order: 1, pc: 4, insn: r.mismatch.insn, mnemonic: 'xori', field: 'rdWdata', expected: 15 ^ 60, actual: 15 | 60 });
});

test('a design without blt run on a program with blt: the stop differs (the simulator retires it, the design stops with an error)', () => {
  const without = edited(removeBlt);
  const r = compareWithIss(without, assemble(BLT_PROGRAM, { profile: 'ch06' }));
  assert.equal(r.ok, false);
  assert.equal(r.mismatch.field, 'stop');
  assert.equal(r.mismatch.mnemonic, 'blt');
  assert.equal(r.mismatch.order, 2);
  assert.equal(r.mismatch.pc, 8);
  assert.equal(r.mismatch.expected, 'retire');
  assert.equal(r.mismatch.actual, 'error');
  assert.match(r.mismatch.detail, /not implemented by the single-cycle processor/);
});

test('both stop with an error at the same pc: agreement (a misaligned lw)', () => {
  const prog = assemble('addi x1, x0, 1\nlw x2, 0(x1)\nhalt: jal x0, halt\n', { profile: 'ch06' });
  assert.deepEqual(compareWithIss(DESIGN, prog), { ok: true, retired: 1, stop: 'error' });
});

test('the limit: a program that does not halt is compared for maxRetired instructions', () => {
  const prog = assemble('loop: addi x1, x1, 1\njal x0, loop\n', { profile: 'ch06' });
  assert.deepEqual(compareWithIss(DESIGN, prog, { maxRetired: 1000 }), { ok: true, retired: 1000, stop: 'limit' });
});

// ---- retirement records, profiles ---------------------------------------------------------------------------------------------

test('the adapter\'s retirement records: register write, no write for x0, store, load, a taken branch\'s next pc', () => {
  const p = createDesignProcessor(DESIGN);
  p.load(assemble(SW_LW_PROGRAM, { profile: 'ch06' }));
  const recs = [];
  while (p.step() === 'step') recs.push(p.lastRetirement);
  assert.equal(recs.length, 4);
  assert.deepEqual(recs[0], { order: 0, pc: 0, insn: recs[0].insn, pcNext: 4, rd: 1, rdWdata: 77, memAddr: 0, memRmask: 0, memRdata: 0, memWmask: 0, memWdata: 0 });
  assert.deepEqual(recs[1], { order: 1, pc: 4, insn: recs[1].insn, pcNext: 8, rd: 0, rdWdata: 0, memAddr: 8, memRmask: 0, memRdata: 0, memWmask: 0b1111, memWdata: 77 });
  assert.deepEqual(recs[2], { order: 2, pc: 8, insn: recs[2].insn, pcNext: 12, rd: 2, rdWdata: 77, memAddr: 8, memRmask: 0b1111, memRdata: 77, memWmask: 0, memWdata: 0 });
  assert.equal(recs[3].rd, 0, 'a write to x0 is no register write');
  assert.equal(recs[3].rdWdata, 0);
  p.back(); // the stop is undone first
  p.back();
  assert.equal(p.lastRetirement.order, 2, 'a step back returns to the record before');
});

test('profileWithIsa: a derived profile with the given set; the shipped profiles are not changed; the simulator accepts a profile object', () => {
  const before = [...PROFILES.ch06.isa].join();
  const d = profileWithIsa('ch06', ['add', 'beq']);
  assert.deepEqual([...d.isa], ['add', 'beq']);
  assert.equal(d.memory, 'harvard');
  assert.equal(d.words, 256);
  assert.equal(d.chapter, null);
  assert.ok(!('subsets' in d));
  assert.ok(Object.isFrozen(d));
  assert.equal([...PROFILES.ch06.isa].join(), before);
  assert.ok('subsets' in PROFILES.ch06);
  assert.throws(() => profileWithIsa('nope', []), /unknown profile/);
  assert.equal(REFERENCE_PROFILE.isa.size, RV32I_ISA.size);
  assert.ok(REFERENCE_PROFILE.isa.has('lbu') && REFERENCE_PROFILE.isa.has('sb'));
  assert.ok(!REFERENCE_PROFILE.isa.has('mul'));
});
