// hdl-pipe-emit-yosys.test.mjs -- optional: the emitted SystemVerilog (src/hdl/emit-sv.js) of the two pipelined designs of DS-3 step 2
// (content/designs/riscv-pipe.json, riscv-pipe-m.overlay.json), and of two laboratory stages made from the first by removing table rows (stage none:
// both tables empty; stage stall: no flush row), elaborated by native Yosys
//   read_verilog -sv <files>; hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// and run by the netlist evaluator (src/hdl/evaluator.js), beside the netlist that lower.js makes from the same design (as
// test/hdl-multi-emit-yosys.test.mjs does for the multicycle designs). The two are loaded with the same program (through Evaluator.memories)
// and every net of the design is compared in every cycle from the reset phase to the model's stop (at most 3,000 cycles of a program that
// does not stop), for every program of test/hdl-pipe-lower.test.mjs, and, for the M design, to the halt of each RV32M program. Also `synth
// -top` (generic) on the emitted files of each of the two designs (the M design with -noabc, for a reason given at the test): exit status 0, no
// latch and no multiple-driver message, with the cell statistics reported. Skipped, saying why, without native Yosys. The temporary directory is under os.tmpdir() and is deleted at the end. It shows that
// the emitted RTL, as Yosys elaborates it, behaves as the lowered netlist on those stimuli; it says nothing about the book's RTL and is not
// the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { Evaluator } from '../src/hdl/evaluator.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { findTool } from './hdl-emit-helpers.mjs';
import { PIPE, PIPE_M, NET_PIPE, NET_PIPE_M, pipePrograms, pipeMPrograms, lockstep, runToHalt, memoryImage, stageDesign } from './hdl-pipe-helpers.mjs';

const yosys = findTool('yosys');
const skip = yosys ? false : 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)';
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-pipe-yosys-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });
const CAP = 3000;

const run = (args, cwd, timeout = 180000) => spawnSync(yosys.exe, args, { cwd, env: yosys.env, encoding: 'utf8', timeout, maxBuffer: 1 << 28 });

function elaborate(name, design) {
  const emitted = emitSystemVerilog(design, LIBRARY);
  const dir = join(WORK, name.replace(/[^A-Za-z0-9]+/g, '_'));
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'program.hex'), '00000013\n'.repeat(256));
  const names = emitted.files.map((f) => f.name);
  writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top ${emitted.top}\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
  const r = run(['-q', '-s', 'elab.ys'], dir);
  if (r.status !== 0) return { error: `yosys exited with ${r.status}: ${(r.stderr || r.stdout || r.error?.message || '').slice(0, 1500)}`, emitted, dir };
  return { json: JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')), top: emitted.top, dir, names, emitted, stderr: r.stderr };
}

const memoryOf = (ev, re) => {
  const hits = [...ev.memories.entries()].filter(([name]) => re.test(name));
  assert.equal(hits.length, 1, `exactly one memory matches ${re}: ${[...ev.memories.keys()].join(', ')}`);
  return hits[0][1];
};

const programs = skip ? [] : pipePrograms();
const stageProgs = programs.filter((p) => ['book:chapter08/dep', 'book:chapter08/loaduse', 'book:chapter08/loop', 'generated:seed 11', 'generated:seed 22'].includes(p.label));
const DESIGNS = [
  ['riscv-pipe', PIPE, NET_PIPE, 'model'],
  ['riscv-pipe-m', PIPE_M, NET_PIPE_M, 'model+m'],
  ['riscv-pipe, stage none (both tables empty)', stageDesign(PIPE, 'none'), null, 'fixed'],
  ['riscv-pipe, stage stall (no flush row)', stageDesign(PIPE, 'stall'), null, 'fixed'],
];
for (const [name, design, netlist0, how] of DESIGNS) {
  const netlist = netlist0 ?? lower(design, LIBRARY);
  const full = skip ? null : elaborate(name, design);
  const NETS = design.hardware.nets.map((n) => n.name);
  const totals = { programs: 0, cycles: 0, values: 0 };

  const sameNets = (evY, evL, where) => {
    for (const n of NETS) {
      const a = evY.read(n); const b = evL.read(n);
      if (a !== b) assert.fail(`${where}: net ${n}: emitted RTL ${a.toString(16)}, lowered netlist ${b.toString(16)}`);
    }
  };

  /** Reset for two edges, release, then `cycles` cycles; compares every net after the first reset edge and in every cycle. */
  const compareProgram = (prog, cycles) => {
    const evY = new Evaluator(full.json, full.top);
    const evL = new Evaluator(netlist);
    assert.deepEqual(evY.warnings, [], JSON.stringify(evY.warnings));
    const image = memoryImage(prog);
    const pairs = [[memoryOf(evY, /u_imem/), evL.memories.get('imem'), image.imem], [memoryOf(evY, /u_dm/), evL.memories.get('dm'), image.dm]];
    for (const [mY, mL, words] of pairs) { assert.equal(mY.size, mL.size); words.forEach((w, i) => { mY.set(i, w); mL.set(i, w); }); }
    for (const ev of [evY, evL]) { ev.poke('reset', 1); ev.poke('clk', 0); ev.settle(); }
    for (const ev of [evY, evL]) ev.clock();
    sameNets(evY, evL, 'after the first reset edge');
    for (const ev of [evY, evL]) { ev.clock(); ev.poke('reset', 0); ev.settle(); }
    let compared = NETS.length;
    for (let c = 0; c < cycles; c++) {
      sameNets(evY, evL, `cycle ${c} (pc_if ${evL.read('pc_if').toString(16)})`);
      compared += NETS.length;
      evY.clock(); evL.clock();
    }
    const rfY = memoryOf(evY, /u_rf/); const rfL = evL.memories.get('rf');
    for (let i = 0; i < 32; i++) assert.equal(rfY.get(i), rfL.get(i), `register ${i} at the end`);
    const dY = memoryOf(evY, /u_dm/); const dL = evL.memories.get('dm');
    for (let i = 0; i < dL.size; i++) assert.equal(dY.get(i), dL.get(i), `data word ${i} at the end`);
    totals.programs++; totals.cycles += cycles; totals.values += compared;
    return compared;
  };

  test(`${name}: Yosys elaborates the emitted design (hierarchy -check) with no warning and the evaluator accepts the netlist`, { skip }, (t) => {
    assert.equal(full.error, undefined, full.error);
    assert.equal(full.stderr, '', 'no warning from Yosys');
    const ev = new Evaluator(full.json, full.top);
    assert.deepEqual(ev.warnings, [], JSON.stringify(ev.warnings));
    const have = new Set(ev.signals().map((s) => s.name));
    for (const n of NETS) assert.ok(have.has(n), `net ${n} is a named net of the elaborated netlist`);
    // the three arrays of the design, and the read-only memories that Yosys's `proc` makes of the larger case statements (proc_rom)
    const keys = [...ev.memories.keys()];
    for (const k of ['u_imem.rom', 'u_dm.ram', 'u_rf.regs']) assert.ok(keys.includes(k), `${k} in ${keys.join(', ')}`);
    assert.deepEqual(keys.filter((k) => !['u_imem.rom', 'u_dm.ram', 'u_rf.regs'].includes(k) && !/proc_rom/.test(k)), []);
    t.diagnostic(`${full.names.length} files; ${ev.info.combinationalCells} combinational cells, ${ev.info.flipFlopCells} flip-flop cells (${ev.info.flipFlopBits} bits); memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
  });

  for (const p of skip ? [] : how === 'fixed' ? stageProgs : programs) {
    test(`${name}: emitted RTL (Yosys) and lowered netlist: all ${NETS.length} nets equal in every cycle, ${p.label}`, { skip }, (t) => {
      assert.equal(full.error, undefined, full.error);
      let cycles; let end = 'fixed';
      if (how === 'fixed') cycles = 800;
      else { const r = lockstep(netlist, p.prog, { cap: CAP }); cycles = r.cycles; end = r.end; }
      const values = compareProgram(p.prog, cycles);
      t.diagnostic(`${cycles} cycles (model ended: ${end}), ${values} net values compared`);
    });
  }
  if (how === 'model+m') {
    for (const m of skip ? [] : pipeMPrograms()) {
      test(`${name}: emitted RTL (Yosys) and lowered netlist: all ${NETS.length} nets equal in every cycle, RV32M program "${m.label}"`, { skip }, (t) => {
        const { cycles } = runToHalt(netlist, m.prog);
        const values = compareProgram(m.prog, cycles + 1);
        t.diagnostic(`${cycles + 1} cycles (to the halt), ${values} net values compared`);
      });
    }
  }
  test(`${name}: summary of the Yosys comparison`, { skip }, (t) => {
    assert.ok(totals.programs >= 5, 'programs were compared');
    t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles, ${totals.values} net values compared (emitted RTL through Yosys vs lowered netlist)`);
  });

  if (how === 'model' || how === 'model+m') {
    // The M design is synthesised without abc. In one manual run, outside this suite, `synth` with abc of riscv-pipe-m took 933 s (exit status 0),
    // against 60 s for riscv-pipe (below) and 81 s for riscv-multi-m (step 1); the reason was not found. `synth -noabc` runs the whole flow but the
    // gate-level optimisation of abc: $mul, $div and $mod of the unit are still mapped, and `check -assert` still looks for a latch or a driver problem.
    const noAbc = how === 'model+m';
    test(`${name}: synth -top (generic${noAbc ? ', without abc' : ''}) on the emitted design: exit status 0, no latch, no multiple driver; cell statistics`, { skip }, (t) => {
      assert.equal(full.error, undefined, full.error);
      // the top module has only clock and reset as ports: its nets are marked `keep` so that synth does not remove all logic as unobservable
      const script = `read_verilog -sv ${full.names.join(' ')}; hierarchy -check -top ${full.top}; setattr -set keep 1 ${full.top}/w:*; synth -top ${full.top}${noAbc ? ' -noabc' : ''}; check -assert; stat`;
      const t0 = performance.now();
      // 30 min: the whole suite runs files in parallel, where 580 s ran out for the multicycle designs (1.7.0 validation, 2026-11-26)
      const r = run(['-p', script], full.dir, 1800000);
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      const log = `${r.stdout}\n${r.stderr}`;
      assert.equal(r.status, 0, log.slice(-1500));
      const warnings = log.split('\n').filter((l) => /^Warning:/i.test(l));
      assert.deepEqual(warnings.filter((l) => /latch|multiple (conflicting )?drivers?|driver.*conflict/i.test(l)), [], 'no latch and no multiple-driver warning');
      assert.ok(!/(?<!No )latch inferred|\$_?dlatch/i.test(log), 'no latch inferred, no latch cell');
      assert.ok(!/multiple (conflicting )?drivers?|driver.*conflict/i.test(log), 'no multiple driver');
      const lines = log.split(/\r?\n/);
      const i = lines.findLastIndex((l) => l.trim() === '=== design hierarchy ===');
      assert.ok(i >= 0, 'the statistics were printed');
      const stat = lines.slice(i).filter((l) => /^\s+\d+\s+\S/.test(l)).slice(0, 60).map((l) => l.replace(/\$paramod\$?[0-9a-f]*\\?/g, '').replace(/WIDTH=s32'0*([01]+)/g, (m, b) => `WIDTH=${parseInt(b, 2)}`));
      assert.ok(stat.some((l) => /\$_S?DFFE?_/.test(l)), 'flip-flops in the statistics');
      t.diagnostic(`synth took ${secs} s; all Yosys warnings: ${warnings.length ? warnings.join(' | ') : 'none'}`);
      t.diagnostic(`cell statistics (design hierarchy, generic gate library):\n${stat.join('\n')}`);
    });
  }
}
if (skip) test('emitted RTL (Yosys) and lowered netlist: every net in every cycle, every program', { skip }, () => {});
test('Yosys version used', { skip }, (t) => { t.diagnostic(run(['-V'], WORK).stdout.trim()); });
