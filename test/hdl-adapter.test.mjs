// hdl-adapter.test.mjs -- the adapter of the single-cycle view's second run source (src/arch/riscv/design-single.js, HDL Design
// Studio DS-1 step 4) against the teaching model (src/uarch/single.js SingleCycle), both through the interface the view and the
// shell use: on every program test/hdl-emit-helpers.mjs lists, after every step, every signal of SINGLE_SIGNALS, the table rows
// used, the decoded mnemonic, the halt flag, the pc, the cycle count, the registers and the data memory, and the same stop cycle
// with the same stop result and error text; a walk forward, back and forward again gives identical records; the stop and error
// cases from words; the settings in which the design source is unavailable, each with its reason; the exported SystemVerilog
// text. It shows that the adapter on the lowered design agrees with SingleCycle on those programs; it says nothing about the
// book's RTL and is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { assemble } from '../src/asm/assembler.js';
import { SingleCycle } from '../src/uarch/single.js';
import { SINGLE_SIGNALS } from '../src/uarch/signals.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { DesignSingleCycle, systemVerilogFile } from '../src/arch/riscv/design-single.js';
import { designUnavailable } from '../src/arch/riscv/design-source.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { DESIGN, TABLES, CAP, programs } from './hdl-emit-helpers.mjs';

const NETLIST = lower(DESIGN, LIBRARY);
const make = (prog, options) => { const d = new DesignSingleCycle(NETLIST, DESIGN, options); d.load(prog); return d; };
const wordsProgram = (words) => ({ segments: [{ address: 0, executable: true, bytes: Uint8Array.from(words.flatMap((w) => [w, w >>> 8, w >>> 16, w >>> 24].map((b) => b & 0xff))) }] });

/** Everything the view and the shell read from a model in one cycle. */
function record(m) {
  const c = m.evaluate();
  return JSON.stringify({
    signals: SINGLE_SIGNALS.map((d) => c.signals[d.name]), rows: c.rows, cls: c.cls, mnemonic: c.mnemonic, halt: c.halt,
    pc: m.pc, cycle: m.cycle, halted: m.halted, error: m.error, x: Array.from(m.x), dmem: Array.from(m.dmem.words),
    last: m.last ? { rd: m.last.rd, old: m.last.old, mem: m.last.mem, memOld: m.last.memOld, pc: m.last.pc } : null, dropped: m.dropped,
  });
}

const totals = { programs: 0, cycles: 0, ended: 0, capped: [] };

for (const { label, prog } of programs()) {
  test(`adapter vs SingleCycle: ${label}, every record after every step, the stop cycle and result`, () => {
    const model = new SingleCycle(TABLES, {});
    model.load(prog);
    const d = make(prog);
    assert.equal(record(d), record(model), 'before the first step');
    let end = 'cap'; let n = 0;
    for (; n < CAP; n++) {
      const a = model.step();
      const b = d.step();
      assert.equal(b, a, `cycle ${n}: step result`);
      assert.equal(record(d), record(model), `after step ${n + 1}`);
      if (a !== 'step') { end = a; break; }
    }
    assert.equal(d.cycle, model.cycle);
    assert.equal(d.error, model.error);
    assert.deepEqual(Array.from(d.golden()), model.golden());
    totals.programs++; totals.cycles += n; if (end === 'cap') totals.capped.push(label); else totals.ended++;
  });

  test(`adapter: ${label}, forward, back and forward again give identical records; reset and load restart`, () => {
    const d = make(prog);
    const fwd = [record(d)];
    const N = 37; const M = 15;
    let stepped = 0;
    for (; stepped < N; stepped++) { if (d.step() !== 'step') break; fwd.push(record(d)); }
    assert.equal(fwd.length, stepped + 1);
    if (d.halted || d.error) { assert.equal(d.back(), true, 'the stop is undone first'); assert.equal(record(d), fwd[stepped]); }
    const back = Math.min(M, stepped);
    for (let k = 1; k <= back; k++) { assert.equal(d.back(), true); assert.equal(record(d), fwd[stepped - k], `back ${k}`); }
    for (let k = stepped - back + 1; k <= stepped; k++) { assert.equal(d.step(), 'step'); assert.equal(record(d), fwd[k], `forward again to ${k}`); }
    // all the way back, then the first step again
    for (let k = stepped - 1; k >= 0; k--) { assert.equal(d.back(), true); assert.equal(record(d), fwd[k], `back to ${k}`); }
    assert.equal(d.back(), false, 'nothing before the first cycle');
    d.reset();
    assert.equal(record(d), fwd[0], 'reset');
    d.step();
    d.load(prog);
    assert.equal(record(d), fwd[0], 'load again');
  });
}

test('summary of the adapter comparison', (t) => {
  assert.ok(totals.programs >= 5);
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles compared after every step; the model stopped (halt or error) in ${totals.ended}; hit the ${CAP}-cycle cap: ${totals.capped.join(', ') || 'none'}`);
});

// ---- stop and error cases, from words -----------------------------------------------------------------------------------

const ADDI = (rd, rs1, imm) => ((imm & 0xfff) << 20) | (rs1 << 15) | (rd << 7) | 0x13;
const LW = (rd, rs1, imm) => ((imm & 0xfff) << 20) | (rs1 << 15) | (0b010 << 12) | (rd << 7) | 0x03;
const HALT = 0x0000006f;
const CASES = {
  'halt at the first word': [HALT],
  'ebreak': [ADDI(1, 0, 5), 0x00100073],
  'ecall with a7 = 93 (exit)': [ADDI(17, 0, 93), 0x00000073],
  'ecall with another a7': [ADDI(17, 0, 64), 0x00000073],
  'an instruction outside the single-cycle processor (mul)': [ADDI(1, 0, 3), 0x02108133, HALT],
  'an unknown opcode': [ADDI(1, 0, 3), 0xffffffff, HALT],
  'a misaligned lw': [ADDI(1, 0, 1), LW(2, 1, 0), HALT],
};
for (const [name, words] of Object.entries(CASES)) {
  test(`stop case: ${name}: the same cycle, result and error text as the model, and a step back undoes the stop`, () => {
    const prog = wordsProgram(words);
    const model = new SingleCycle(TABLES, {}); model.load(prog);
    const d = make(prog);
    const seen = [];
    for (let n = 0; n < 10; n++) {
      const a = model.step(); const b = d.step();
      assert.equal(b, a, `step ${n}`);
      assert.equal(record(d), record(model));
      seen.push(record(d));
      if (a !== 'step') break;
    }
    assert.notEqual(d.step(), 'step', 'a stopped processor stays stopped');
    assert.equal(d.error, model.error);
    // back: the stop first (halt or error), then the cycles before it
    const stopped = d.halted || d.error;
    assert.ok(stopped);
    assert.equal(d.back(), true);
    assert.equal(model.back(), true);
    assert.equal(record(d), record(model));
  });
}

// ---- the settings the design does not have ---------------------------------------------------------------------------------

test('the generated design is unavailable with the extension subset or a memory system, each with a stated reason', () => {
  assert.equal(designUnavailable(), null);
  assert.equal(designUnavailable({ ext: false, memsys: null }), null);
  assert.equal(designUnavailable({ ext: true }), 'ext');
  assert.equal(designUnavailable({ memsys: { timed: true } }), 'memsys');
  assert.equal(designUnavailable({ ext: true, memsys: {} }), 'ext');
  const reasons = RISCV_STRINGS.single.designUnavailable;
  assert.deepEqual(Object.keys(reasons).sort(), ['ext', 'memsys']);
  for (const [k, text] of Object.entries(reasons)) assert.ok(typeof text === 'string' && text.length > 20 && /generated design/.test(text), `reason ${k}`);
  assert.match(RISCV_STRINGS.single.designFallback(reasons.ext), /Running the teaching model\.$/);
});

test('the adapter has no memory system and no extension: the model features it lacks are absent, not silently emulated', () => {
  const d = make(wordsProgram([HALT]));
  assert.equal(d.memsys, null);
  assert.equal(d.ext, false);
  assert.ok(!('load_val' in d.evaluate().signals), 'no xori/lbu signal');
  assert.equal(d.evaluate().signals.rdata, d.dmem.read(d.evaluate().signals.alu_y, 4));
});

test('a history limit: the oldest cycles are dropped as in the model', () => {
  const prog = assemble([{ name: 'h.s', text: 'loop: addi x1, x1, 1\njal x0, loop\n' }], { profile: 'ch06' });
  const model = new SingleCycle(TABLES, { historyLimit: 10 }); model.load(prog);
  const d = make(prog, { historyLimit: 10 });
  for (let i = 0; i < 25; i++) { model.step(); d.step(); }
  assert.equal(d.dropped, model.dropped);
  assert.equal(d.history.length, 10);
  let backs = 0; while (d.back()) backs++;
  let mbacks = 0; while (model.back()) mbacks++;
  assert.equal(backs, mbacks);
  assert.equal(record(d), record(model));
});

// ---- the exported text ------------------------------------------------------------------------------------------------------

test('the generated SystemVerilog file: header lines, then each emitted file after its file line, in the emitter\'s order; deterministic', () => {
  const S = RISCV_STRINGS.single;
  const name = DESIGN.hardware.name;
  const emitted = emitSystemVerilog(DESIGN, LIBRARY);
  const header = S.svHeader(name, '9.9.9');
  const text = systemVerilogFile(emitted, header);
  assert.equal(text, systemVerilogFile(emitSystemVerilog(DESIGN, LIBRARY), S.svHeader(name, '9.9.9')), 'deterministic');
  assert.ok(text.startsWith('// MAVILERA RISC-V Laboratory: SystemVerilog generated from the design riscv_single, application version 9.9.9.\n'));
  assert.ok(header[0].includes(name) && header[0].includes('9.9.9'));
  assert.match(header[1], /Generated; not verified on hardware\./);
  assert.ok(!S.svHeader(name, '')[0].includes('version'), 'no version: none named');
  const marks = [...text.matchAll(/^\/\/ ---- file: (.+) ----$/gm)].map((m) => m[1]);
  assert.deepEqual(marks, emitted.files.map((f) => f.name));
  assert.ok(marks.length >= 10);
  let at = text.indexOf('// ---- file:');
  assert.ok(text.slice(0, at).includes('Generated; not verified on hardware.'));
  for (const f of emitted.files) {
    const i = text.indexOf(`// ---- file: ${f.name} ----\n${f.text}`);
    assert.ok(i >= at, `${f.name} in order`);
    at = i;
  }
  assert.equal(emitted.files[emitted.files.length - 1].name.replace(/\.sv$/, ''), emitted.top, 'the top module is last');
  assert.ok(!/Date|\d{4}-\d{2}-\d{2}T/.test(text.split('\n').slice(0, 2).join('\n')), 'no time stamp in the header');
});
