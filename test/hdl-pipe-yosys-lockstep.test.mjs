// hdl-pipe-yosys-lockstep.test.mjs -- optional lock-step of the lowered pipelined design (content/designs/riscv-pipe.json, DS-3 step 2,
// HDL Design Studio roadmap §9.4), of the pipelined model (src/uarch/pipe.js, no predictor, no early resolution) and of a Yosys netlist of
// the book's Chapter 8 reference RTL, as test/hdl-multi-yosys-lockstep.test.mjs does for Chapter 7. Native Yosys elaborates the processor
// (top rv32i_pipe; the source list is that of the book's own program test prog_dep in code/chapter08/hdl-tests.json, without the testbench,
// with the hazard unit and the branch predictor chosen as tools/rtl_trace_ch08.py chooses them: the reference hazard unit for the full
// design, the laboratory stage units for the stages stall, memwb and mem, the supplied stub for the stage none; the predictor stub)
//   hierarchy -check -top rv32i_pipe; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// and the evaluator runs it beside the lowered design (the design edited by table rows removed for a stage: test/hdl-pipe-helpers.mjs
// stageDesign) and the model in the same hazard mode, every signal of PIPE_SIGNALS (90, the RTL's names are the same) compared in every
// cycle from reset release to the cycle the model stops (at most 3,000 cycles), for the shipped programs the ch08 profile accepts, the
// book's Chapter 8 programs and the generated programs under the full unit, and for the book's dep, loaduse and loop and two generated
// programs under every stage. The RTL's values are compared with the model's and the design's with the RTL's. Any register the RTL leaves
// unreset would hold what the program put there after the two reset edges (the design and the model start at 0): the signals in that case
// are not compared in cycle 0 (the test lists them when it finds them). The book's RTL is instructor material: it is copied only into a
// temporary directory (os.tmpdir(), through canon() of test/book-names.mjs), the netlist is written there, and the directory is deleted as
// soon as the netlist is read. Nothing is written inside this repository. Skipped, saying why, without native Yosys or the book repository.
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
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { PIPE_SIGNALS } from '../src/uarch/signals.js';
import { canon } from './book-names.mjs';
import { findTool } from './hdl-emit-helpers.mjs';
import { BOOK, PIPE, pipePrograms, newModel, stageDesign, memoryImage } from './hdl-pipe-helpers.mjs';

const C8 = join(BOOK, 'code', 'chapter08');
const COMMON = ['rtl/imem.sv', 'rtl/dmem.sv', 'rtl/regfile_wf.sv', 'rtl/alu.sv', 'rtl/imm_gen.sv', 'rtl/main_decoder.sv', 'rtl/alu_decoder.sv', 'rtl/branch_cond.sv',
  'rtl/pipe_if_id.sv', 'rtl/pipe_id_ex.sv', 'rtl/pipe_ex_mem.sv', 'rtl/pipe_mem_wb.sv', 'rtl/rv32i_pipe.sv', 'rtl/branch_predictor.sv'];
const HAZARD = { full: 'ref/hazard_unit.sv', stall: 'ref/stages/hazard_unit_t3.sv', memwb: 'ref/stages/hazard_unit_t2.sv', mem: 'ref/stages/hazard_unit_t1.sv', none: 'rtl/hazard_unit.sv' };
const STAGES = ['full', 'stall', 'memwb', 'mem', 'none'];
const CAP = 3000;

const yosys = existsSync(C8) ? findTool('yosys') : null;
const sources = (stage) => [...COMMON.map((f) => join(C8, f)), join(C8, HAZARD[stage])];
const skip = !sources('full').every(existsSync) || !existsSync(join(C8, HAZARD.none)) || !STAGES.every((s) => existsSync(join(C8, HAZARD[s]))) ? 'book repository (code/chapter08) not found beside this one (set MES_BOOK)'
  : !yosys ? 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : false;

/** Elaborates the processor with the hazard unit of `stage` in a temporary directory; returns the parsed JSON (or the error), and always removes the directory. */
function elaborate(stage) {
  const dir = mkdtempSync(join(tmpdir(), 'mavilera-hdl-pipe-'));
  try {
    const names = sources(stage).map((f) => `${stage}_${basename(f)}`);
    sources(stage).forEach((f, k) => writeFileSync(join(dir, names[k]), canon(readFileSync(f, 'utf8')))); // old book names -> new (W-D41)
    writeFileSync(join(dir, 'prog.hex'), '00000013\n'); // $readmemh file of the instruction memory; the test loads the memory itself
    writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top rv32i_pipe\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
    const r = spawnSync(yosys.exe, ['-q', '-s', 'elab.ys'], { cwd: dir, env: yosys.env, encoding: 'utf8', timeout: 240000 });
    if (r.status !== 0) return { error: `yosys exited with ${r.status}: ${(r.stderr || r.stdout || r.error?.message || '').slice(0, 2000)}` };
    return { json: JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')) };
  } catch (e) {
    return { error: String(e?.message ?? e) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const built = {};
if (!skip) for (const s of STAGES) built[s] = elaborate(s);
const programs = skip ? [] : pipePrograms();
const small = programs.filter((p) => ['book:chapter08/dep', 'book:chapter08/loaduse', 'book:chapter08/loop', 'generated:seed 11', 'generated:seed 22'].includes(p.label));
const netlists = {};
const netlistOf = (stage) => (netlists[stage] ??= lower(stageDesign(PIPE, stage), LIBRARY));
const totals = { programs: 0, cycles: 0, values: 0, byStage: {} };
const cycle0 = new Set(); // signals that differ in cycle 0 only (the RTL leaves them unreset), found by the test

/** The RTL's memory of a given kind (the instruction memory, the data memory, the register file) of an elaborated netlist. */
const memoryOf = (ev, re) => {
  const hits = [...ev.memories.values()].filter((m) => re.test(m.name));
  assert.equal(hits.length, 1, `exactly one memory matches ${re}: ${[...ev.memories.keys()].join(', ')}`);
  return hits[0];
};

function lockstep3(stage, p, modelStage = stage) {
  const model = newModel(p.prog, { hazard: modelStage, checks: false });
  const image = memoryImage(p.prog);
  const dsg = new Evaluator(netlistOf(stage));
  const rtl = new Evaluator(built[stage].json, 'rv32i_pipe');
  assert.deepEqual(rtl.warnings, [], JSON.stringify(rtl.warnings));
  for (const m of rtl.memories.values()) if (/u_dm|u_rf|dmem|regfile/.test(m.name)) m.fill(0); // the arrays of the processor start at 0
  const ri = memoryOf(rtl, /imem/); const rd = memoryOf(rtl, /dmem|u_dm/);
  image.imem.forEach((w, i) => { ri.set(i, w); dsg.memories.get('imem').set(i, w); });
  image.dm.forEach((w, i) => { rd.set(i, w); dsg.memories.get('dm').set(i, w); });
  try { rtl.poke('en', 1); } catch { /* no step enable */ }
  for (const ev of [rtl, dsg]) { ev.poke('reset', 1); ev.poke('clk', 0); ev.settle(); ev.clock(); ev.clock(); ev.poke('reset', 0); ev.settle(); }
  let cycles = 0; let compared = 0;
  for (; cycles < CAP; cycles++) {
    const got = model.evaluate().signals;
    for (const s of PIPE_SIGNALS) {
      const want = got[s.name] >>> 0;
      const r = rtl.read(s.rtl); const d = dsg.read(s.name);
      const where = `${stage}, cycle ${cycles} (pc_if ${got.pc_if.toString(16)}): ${s.name}`;
      if (cycles === 0 && r !== want && d === want) { cycle0.add(s.name); continue; } // unreset in the RTL, 0 in the model and the design
      compared++;
      assert.equal(r, want, `RTL vs model, ${where}`);
      assert.equal(d, r, `design vs RTL, ${where}`);
    }
    const r = model.step();
    if (r !== 'step') { cycles++; break; }
    rtl.clock(); dsg.clock();
  }
  totals.programs++; totals.cycles += cycles; totals.values += compared;
  totals.byStage[stage] = (totals.byStage[stage] ?? 0) + 1;
  return { cycles, compared, end: model.error ? 'error' : model.halted ? 'halt' : 'cap' };
}

for (const stage of STAGES) {
  test(`${stage}: Yosys elaborates the Chapter 8 processor with the ${stage} hazard unit into a netlist the evaluator accepts, and the netlist has every signal of the dictionary`, { skip }, (t) => {
    assert.equal(built[stage].error, undefined, built[stage].error);
    const ev = new Evaluator(built[stage].json, 'rv32i_pipe');
    assert.deepEqual(ev.warnings, [], JSON.stringify(ev.warnings));
    const have = new Set(ev.signals().map((s) => s.name));
    for (const s of PIPE_SIGNALS) assert.ok(have.has(s.rtl), `signal ${s.name} is ${s.rtl} in the RTL`);
    t.diagnostic(`${ev.info.combinationalCells} combinational cells, ${ev.info.flipFlopCells} flip-flop cells, memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
  });
  for (const p of stage === 'full' ? programs : small) {
    test(`${stage}: ${p.label}: every PIPE_SIGNALS signal of every cycle is equal in the lowered design, the model and the book's RTL (Yosys)`, { skip }, (t) => {
      assert.equal(built[stage].error, undefined, built[stage].error);
      const r = lockstep3(stage, p);
      t.diagnostic(`${r.cycles} cycles, ${r.compared} signal values compared three ways (${PIPE_SIGNALS.length} signals), model ended: ${r.end}`);
    });
  }
}

test('control: the RTL with the supplied stub hazard unit differs from the model in the full mode on the book\'s dep program (the comparison can fail)', { skip }, () => {
  const p = programs.find((x) => x.label === 'book:chapter08/dep');
  assert.throws(() => lockstep3('none', p, 'full'), /RTL vs model/);
  assert.throws(() => lockstep3('full', p, 'mem'), /RTL vs model/);
});

test('summary of the lock-step with the book\'s RTL', { skip }, (t) => {
  assert.ok(totals.programs >= 40, 'programs were compared');
  t.diagnostic(`${totals.programs} runs (${Object.entries(totals.byStage).map(([k, v]) => `${k} ${v}`).join(', ')}), ${totals.cycles} cycles, ${totals.values} values (each compared design = RTL = model); signals the RTL leaves unreset in cycle 0 (not compared there): ${[...cycle0].sort().join(', ') || 'none'}`);
});
