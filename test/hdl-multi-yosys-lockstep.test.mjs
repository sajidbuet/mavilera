// hdl-multi-yosys-lockstep.test.mjs -- optional lock-step of the lowered multicycle design (content/designs/riscv-multi.json, DS-3 step 1,
// HDL Design Studio roadmap §9.4) and of the multicycle model with a Yosys netlist of the book's Chapter 7 reference RTL, as
// test/hdl-yosys-lockstep.test.mjs does for Chapter 6. Native Yosys elaborates the processor (top rv32i_multi; the source list is that of
// the book's own program test prog_full in code/chapter07/hdl-tests.json, without the testbench)
//   hierarchy -check -top rv32i_multi; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// and the evaluator runs it beside the lowered design, every signal of MULTI_SIGNALS (42, the RTL's names from the dictionary) compared
// in every cycle from reset release to the cycle the model stops, for every shipped program that the ch07 profile accepts and every
// program of the book's code/chapter07/programs (the model's JALR state is on and the book's RTL has the jalr state: all programs apply,
// the RTL's jalr included). The RTL's values are also compared with the model's (the oracle of test/rtl-multi.test.mjs, now through Yosys).
// The RTL does not reset ir, instr_pc, mdr, rs1_q, rs2_q and alu_q: after the two reset edges they hold what FETCH loaded, while the
// design and the model start them at 0 (roadmap §9.4, author's rule); in cycle 0 alone those registers and the signals derived from ir
// are not compared (the CYCLE0 set of test/rtl-multi.test.mjs). The book's RTL is instructor material: it is copied only into a temporary
// directory (os.tmpdir(), through canon() of test/book-names.mjs), the netlist is written there, and the directory is deleted as soon as
// the netlist is read. Nothing is written inside this repository. Skipped, saying why, without native Yosys or the book repository.
// It shows that the design, the model and the book's RTL agree on those programs; it is not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { Evaluator } from '../src/hdl/evaluator.js';
import { MULTI_SIGNALS } from '../src/uarch/signals.js';
import { canon } from './book-names.mjs';
import { findTool } from './hdl-emit-helpers.mjs';
import { BOOK, NET_MULTI, multiPrograms, imageOf, newModel, startMulti } from './hdl-multi-helpers.mjs';

const C6 = join(BOOK, 'code', 'chapter06');
const C7 = join(BOOK, 'code', 'chapter07');
const SOURCES = [join(C7, 'rtl/umem.sv'), join(C6, 'rtl/regfile.sv'), join(C6, 'rtl/alu.sv'), join(C6, 'rtl/imm_gen.sv'), join(C7, 'rtl/alu_decoder.sv'),
  join(C7, 'ref/mc_fsm.sv'), join(C7, 'ref/mc_control.sv'), join(C7, 'ref/rv32i_multi.sv')];
const CYCLE0 = new Set(['ir', 'instr_pc', 'mdr', 'rs1_q', 'rs2_q', 'alu_q', 'op', 'rd', 'funct3', 'rs1', 'rs2', 'instr30', 'imm', 'ImmSel', 'rs1_val', 'rs2_val', 'BranchTaken']);

const yosys = existsSync(C7) ? findTool('yosys') : null;
const skip = !SOURCES.every(existsSync) ? 'book repository (code/chapter06 and code/chapter07) not found beside this one (set MES_BOOK)' : !yosys ? 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : false;

/** Elaborates the processor in a temporary directory; returns the parsed JSON (or the error), and always removes the directory. */
function elaborate() {
  const dir = mkdtempSync(join(tmpdir(), 'mavilera-hdl-multi-'));
  try {
    const names = SOURCES.map((f) => basename(f));
    for (const f of SOURCES) writeFileSync(join(dir, basename(f)), canon(readFileSync(f, 'utf8'))); // old book names -> new (W-D41)
    writeFileSync(join(dir, 'prog.hex'), '00000013\n'); // $readmemh file of the memory; the test loads the memory itself
    writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top rv32i_multi\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
    const r = spawnSync(yosys.exe, ['-q', '-s', 'elab.ys'], { cwd: dir, env: yosys.env, encoding: 'utf8', timeout: 180000 });
    if (r.status !== 0) return { error: `yosys exited with ${r.status}: ${(r.stderr || r.stdout || r.error?.message || '').slice(0, 2000)}` };
    return { json: JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')) };
  } catch (e) {
    return { error: String(e?.message ?? e) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const built = skip ? null : elaborate();
const programs = skip ? [] : multiPrograms();
const totals = { programs: 0, cycles: 0, values: 0, jalr: 0 };

test('Yosys elaborates the Chapter 7 processor into a netlist the evaluator accepts, and the netlist has every signal of the dictionary', { skip }, (t) => {
  assert.equal(built.error, undefined, built.error);
  const ev = new Evaluator(built.json, 'rv32i_multi');
  assert.deepEqual(ev.warnings, [], JSON.stringify(ev.warnings));
  const have = new Set(ev.signals().map((s) => s.name));
  for (const s of MULTI_SIGNALS) assert.ok(have.has(s.rtl), `signal ${s.name} is ${s.rtl} in the RTL`);
  t.diagnostic(`${ev.info.combinationalCells} combinational cells, ${ev.info.flipFlopCells} flip-flop cells, memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
});

for (const p of programs) {
  test(`${p.label}: every MULTI_SIGNALS signal of every cycle is equal in the lowered design, the model and the book's RTL (Yosys)`, { skip }, (t) => {
    assert.equal(built.error, undefined, built.error);
    const model = newModel(p.prog);
    const dsg = startMulti(NET_MULTI, p.prog);
    const rtl = new Evaluator(built.json, 'rv32i_multi');
    const mem = [...rtl.memories.values()].find((m) => /u_mem/.test(m.name));
    assert.ok(mem, `the RTL's memory: ${[...rtl.memories.keys()].join(', ')}`);
    // the arrays of the processor start at 0; not the read-only memory (a ROM of the state outputs) that Yosys's `proc` made of a case statement
    for (const m of rtl.memories.values()) if (/u_mem|u_rf/.test(m.name)) m.fill(0);
    imageOf(p.prog, mem.size).forEach((w, i) => mem.set(i, w));
    rtl.poke('reset', 1); rtl.poke('clk', 0); rtl.settle(); rtl.clock(); rtl.clock(); rtl.poke('reset', 0); rtl.settle();
    let cycles = 0; let compared = 0; let jalr = 0;
    for (; cycles < 20000; cycles++) {
      const got = model.evaluate().signals;
      if (model.state === 'JALR') jalr++;
      for (const s of MULTI_SIGNALS) {
        if (cycles === 0 && CYCLE0.has(s.name)) continue;
        compared++;
        const where = `cycle ${cycles} (${model.state}, pc ${got.pc.toString(16)}): ${s.name}`;
        const r = rtl.read(s.rtl);
        assert.equal(r, got[s.name] >>> 0, `RTL vs model, ${where}`);
        assert.equal(dsg.read(s.name), r, `design vs RTL, ${where}`);
      }
      const r = model.step();
      if (r !== 'step') { cycles++; break; }
      rtl.clock(); dsg.clock();
    }
    totals.programs++; totals.cycles += cycles; totals.values += compared; totals.jalr += jalr;
    t.diagnostic(`${cycles} cycles, ${compared} signal values compared three ways (${MULTI_SIGNALS.length} signals; cycle 0 excludes the ${CYCLE0.size} unreset ones), JALR state in ${jalr} cycles, model ended: ${model.error ? 'error' : model.halted ? 'halt' : 'cap'}`);
  });
}

test('summary of the lock-step with the book\'s RTL', { skip }, (t) => {
  assert.ok(totals.programs >= 10, 'programs were compared');
  assert.ok(totals.jalr > 0, 'at least one program runs the JALR state');
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles, ${totals.values} values (each compared design = RTL = model); cycles in the JALR state: ${totals.jalr}`);
});
