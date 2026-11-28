// hdl-rv32im-cross.test.mjs -- DS-3b step 2 (HDL Design Studio roadmap §9.5): the RV32IM processor against the chapter pipeline. On the
// programs that riscv-pipe-m runs (the shipped examples and templates and the book's programs that assemble under the Chapter 8 profile, the
// generated hazard-dense programs, the RV32M programs of the pipelined design, and the divide programs of DS-3b step 6b-2), with both ready inputs
// at 1, the retirement sequence of the new processor equals that of riscv-pipe-m's adapter (DesignPipeline, src/arch/riscv/design-pipe.js), and so
// does the cycle of each retirement and of the stop where the program has no div, divu, rem or remu. Since step 6b-2 the new processor divides in
// the sequential divider and holds EX for 34 cycles (one in riscv-pipe-m, whose divider is combinational): where the program has divides, each
// retirement comes 33 cycles later for each divide or remainder retired up to it, itself included (asserted exactly). The programs contain no ecall (the two processors differ there: the chapter design refuses an ecall that is not an
// exit, the new one performs the write) and run inside the chapter memories (256 words; the new processor has 1,024, so an address past the
// end would wrap in one and not in the other). The processors differ in no other way the programs reach; a difference would show here.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DesignPipeline } from '../src/arch/riscv/design-pipe.js';
import { PIPE_M, NET_PIPE_M, PROFILE_PM, pipePrograms, pipeMPrograms } from './hdl-pipe-helpers.mjs';
import { Hart, run } from '../src/core/iss.js';
import { newProcessor, DIVIDE_CYCLES } from './hdl-rv32im-helpers.mjs';
import { divPrograms } from './hdl-rv32im-programs.mjs';
import { assemble } from '../src/asm/assembler.js';

const FIELDS = ['order', 'pc', 'insn', 'pcNext', 'rd', 'rdWdata', 'memAddr', 'memRmask', 'memRdata', 'memWmask', 'memWdata'];
const chapter = new DesignPipeline(NET_PIPE_M, PIPE_M, { historyLimit: 0 });
const mine = newProcessor();

/** Runs a processor to its stop with ready 1: [{...record, cycle}], the stop, the cycle of the stop. */
function trace(p, prog, limit = 60_000) {
  p.load(prog);
  const out = [];
  let last = p.lastRetirement;
  for (;;) {
    if (p.cycle >= limit) return { out, stop: 'limit', cycles: p.cycle };
    const c = p.cycle;
    const r = p.step();
    if (p.lastRetirement !== last) { last = p.lastRetirement; out.push({ ...Object.fromEntries(FIELDS.map((f) => [f, last[f]])), cycle: c }); }
    if (r !== 'step') return { out, stop: r, cycles: p.cycle };
  }
}

/** The programs the simulator halts on (the device templates wait for devices that this processor does not have, and never stop). */
const halts = (prog) => { try { run(new Hart(prog, { profile: 'rv32im' }), 100_000); return true; } catch { return false; } };
/** The divide programs of this step (test/hdl-rv32im-programs.mjs divPrograms) that the chapter design can run: those that end at a halt or an ebreak (written as the halt word here, which the chapter profile has), with no ecall. */
const chapterDivPrograms = () => divPrograms().filter((d) => ['ebreak', 'halt'].includes(d.kind) && !/ecall/.test(d.text)).map((d) => {
  const text = d.text.replace(/^(\s*)ebreak\s*$/m, '$1jal  x0, 0');
  const prog = assemble([{ name: `${d.label}.s`, text }], { profile: PROFILE_PM });
  assert.ok(prog.ok && prog.profileErrors.length === 0, `${d.label} assembles for the chapter profile: ${JSON.stringify(prog.errors ?? prog.profileErrors).slice(0, 300)}`);
  return { label: d.label, prog };
});
const isDivide = (insn) => (insn & 0x7f) === 0x33 && ((insn >>> 25) & 0x7f) === 1 && ((insn >>> 12) & 7) >= 4;
const programs = [...pipePrograms().map((p) => ({ label: p.label, prog: p.prog })), ...pipeMPrograms(), ...chapterDivPrograms()].filter((p) => halts(p.prog));
let totals = { programs: 0, retired: 0, cycles: 0 };
let totalDivides = 0;
for (const { label, prog } of programs) {
  test(`retirement sequence and the cycle of each retirement equal riscv-pipe-m's: ${label}`, () => {
    const a = trace(chapter, prog);
    const b = trace(mine, prog);
    assert.equal(a.stop, 'halt', `${label}: the chapter design halts`);
    assert.equal(b.stop, a.stop, `${label}: both halt`);
    assert.equal(b.out.length, a.out.length, `${label}: the same number of instructions retire`);
    // the chapter design divides in one combinational EX cycle; this one holds EX for DIVIDE_CYCLES cycles per divide or remainder, so every retirement from a divide on
    // comes (DIVIDE_CYCLES - 1) cycles later for each divide retired up to it (itself included), and the records are equal; with no divide the cycles are equal
    let divides = 0;
    for (let k = 0; k < a.out.length; k++) {
      if (isDivide(a.out[k].insn)) divides++;
      assert.deepEqual({ ...b.out[k], cycle: b.out[k].cycle - (DIVIDE_CYCLES - 1) * divides }, a.out[k], `${label}: retirement ${k} (pc ${a.out[k].pc.toString(16)}): record, and cycle less ${DIVIDE_CYCLES - 1} per divide so far (${divides})`);
    }
    assert.equal(b.cycles, a.cycles + (DIVIDE_CYCLES - 1) * divides, `${label}: the stop comes ${(DIVIDE_CYCLES - 1) * divides} cycles later (${divides} divides)`);
    totalDivides += divides;
    if (!divides) assert.equal(b.cycles, a.cycles, `${label}: no divide, the same cycles`);
    // the final state, within the chapter memory
    assert.deepEqual(Array.from(mine.x), Array.from(chapter.x), `${label}: registers`);
    assert.deepEqual(Array.from(mine.dataWords.slice(0, 256)), Array.from(chapter.dmem.words), `${label}: the data memory`);
    totals = { programs: totals.programs + 1, retired: totals.retired + a.out.length, cycles: totals.cycles + a.cycles };
  });
}

test('cross-check totals', (t) => {
  assert.ok(totals.programs >= 30, `${totals.programs} programs compared`);
  assert.ok(totalDivides >= 100, `${totalDivides} divides and remainders compared`);
  t.diagnostic(`${totals.programs} programs, ${totals.retired} retirements, ${totals.cycles} cycles of riscv-pipe-m's: records equal; cycles equal where there is no divide, ${DIVIDE_CYCLES - 1} later per divide or remainder retired (${totalDivides} in all) where there is`);
});
