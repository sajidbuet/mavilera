// hdl-multi-emit-yosys.test.mjs -- optional: the emitted SystemVerilog (src/hdl/emit-sv.js) of the two multicycle designs of DS-3 step 1
// (content/designs/riscv-multi.json, riscv-multi-m.overlay.json) elaborated by native Yosys
//   read_verilog -sv <files>; hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// and run by the netlist evaluator (src/hdl/evaluator.js), beside the netlist that lower.js makes from the same design (as
// test/hdl-emit-yosys.test.mjs does for the single-cycle design). The two are loaded with the same program (through Evaluator.memories)
// and every net of the design is compared in every cycle from the reset phase to the model's stop, for every program of
// test/hdl-multi-lower.test.mjs, and, for the M design, to the halt of each RV32M program. Also `synth -top` (generic) on the emitted
// files of each design: exit status 0, no latch and no multiple-driver message, with the cell statistics reported (this reaches the
// $div, $mod and $mul cells of the M unit, which no earlier step synthesised). Skipped, saying why, without native Yosys. The temporary
// directory is under os.tmpdir() and is deleted at the end. It shows that the emitted RTL, as Yosys elaborates it, behaves as the lowered
// netlist on those stimuli; it says nothing about the book's RTL and is not the verification record of spec §15.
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
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { findTool } from './hdl-emit-helpers.mjs';
import { MULTI, MULTI_M, NET_MULTI, NET_MULTI_M, multiPrograms, mPrograms, lockstep, runToHalt, imageOf } from './hdl-multi-helpers.mjs';

const yosys = findTool('yosys');
const skip = yosys ? false : 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)';
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-multi-yosys-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });

const run = (args, cwd, timeout = 180000) => spawnSync(yosys.exe, args, { cwd, env: yosys.env, encoding: 'utf8', timeout, maxBuffer: 1 << 28 });

function elaborate(name, design) {
  const emitted = emitSystemVerilog(design, LIBRARY);
  const dir = join(WORK, name);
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

for (const [name, design, netlist] of [['riscv-multi', MULTI, NET_MULTI], ['riscv-multi-m', MULTI_M, NET_MULTI_M]]) {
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
    const mY = memoryOf(evY, /u_mem/); const mL = evL.memories.get('mem');
    assert.equal(mY.size, mL.size);
    imageOf(prog, mL.size).forEach((w, i) => { mY.set(i, w); mL.set(i, w); });
    for (const ev of [evY, evL]) { ev.poke('reset', 1); ev.poke('clk', 0); ev.settle(); }
    for (const ev of [evY, evL]) ev.clock();
    sameNets(evY, evL, 'after the first reset edge');
    for (const ev of [evY, evL]) { ev.clock(); ev.poke('reset', 0); ev.settle(); }
    let compared = NETS.length;
    for (let c = 0; c < cycles; c++) {
      sameNets(evY, evL, `cycle ${c} (pc ${evL.read('pc').toString(16)})`);
      compared += NETS.length;
      evY.clock(); evL.clock();
    }
    const rfY = memoryOf(evY, /u_rf/); const rfL = evL.memories.get('rf');
    for (let i = 0; i < 32; i++) assert.equal(rfY.get(i), rfL.get(i), `register ${i} at the end`);
    for (let i = 0; i < mL.size; i++) assert.equal(mY.get(i), mL.get(i), `memory word ${i} at the end`);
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
    // the two arrays of the design, and the read-only memories that Yosys's `proc` makes of the larger case statements (proc_rom)
    const keys = [...ev.memories.keys()];
    assert.ok(keys.includes('u_mem.ram') && keys.includes('u_rf.regs'), keys.join(', '));
    assert.deepEqual(keys.filter((k) => k !== 'u_mem.ram' && k !== 'u_rf.regs' && !/proc_rom/.test(k)), []);
    t.diagnostic(`${full.names.length} files; ${ev.info.combinationalCells} combinational cells, ${ev.info.flipFlopCells} flip-flop cells (${ev.info.flipFlopBits} bits); memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
  });

  for (const p of skip ? [] : multiPrograms()) {
    test(`${name}: emitted RTL (Yosys) and lowered netlist: all ${NETS.length} nets equal in every cycle, ${p.label}`, { skip }, (t) => {
      assert.equal(full.error, undefined, full.error);
      const { cycles, end } = lockstep(netlist, p.prog);
      const values = compareProgram(p.prog, cycles);
      t.diagnostic(`${cycles} cycles (model ended: ${end}), ${values} net values compared`);
    });
  }
  if (name === 'riscv-multi-m') {
    for (const m of skip ? [] : mPrograms()) {
      test(`${name}: emitted RTL (Yosys) and lowered netlist: all ${NETS.length} nets equal in every cycle, RV32M program "${m.label}"`, { skip }, (t) => {
        const { cycles } = runToHalt(netlist, m.prog);
        const values = compareProgram(m.prog, cycles + 1);
        t.diagnostic(`${cycles + 1} cycles (to the halt), ${values} net values compared`);
      });
    }
  }
  test(`${name}: summary of the Yosys comparison`, { skip }, (t) => {
    assert.ok(totals.programs >= 10, 'programs were compared');
    t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles, ${totals.values} net values compared (emitted RTL through Yosys vs lowered netlist)`);
  });

  test(`${name}: synth -top (generic) on the emitted design: exit status 0, no latch, no multiple driver; cell statistics`, { skip }, (t) => {
    assert.equal(full.error, undefined, full.error);
    // the top module has only clock and reset as ports: its nets are marked `keep` so that synth does not remove all logic as unobservable
    const script = `read_verilog -sv ${full.names.join(' ')}; hierarchy -check -top ${full.top}; setattr -set keep 1 ${full.top}/w:*; synth -top ${full.top}; check -assert; stat`;
    const t0 = performance.now();
    // 30 min: about 75 s alone, but the whole suite runs files in parallel and 580 s ran out there (1.7.0 validation, 2026-11-26)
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
    assert.ok(stat.some((l) => /\$_DFFE_PP_/.test(l)), 'flip-flops in the statistics');
    t.diagnostic(`synth took ${secs} s; all Yosys warnings: ${warnings.length ? warnings.join(' | ') : 'none'}`);
    t.diagnostic(`cell statistics (design hierarchy, generic gate library):\n${stat.join('\n')}`);
  });
}
if (skip) test('emitted RTL (Yosys) and lowered netlist: every net in every cycle, every program', { skip }, () => {});
test('Yosys version used', { skip }, (t) => { t.diagnostic(run(['-V'], WORK).stdout.trim()); });
