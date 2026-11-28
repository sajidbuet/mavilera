// hdl-emit-yosys.test.mjs -- optional: the emitted SystemVerilog (src/hdl/emit-sv.js) elaborated by native Yosys
//   read_verilog -sv <files>; hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// and run by the netlist evaluator (src/hdl/evaluator.js), beside the netlist that lower.js makes from the same design
// (HDL Design Studio roadmap §9.2 step 3). The two are loaded with the same program (through Evaluator.memories) and every
// net of the design (all 45, read by name) is compared in every cycle from the reset phase to the model's stop, for every
// program test/hdl-lower-single.test.mjs uses. Also: a one-component design of every library type, emitted, elaborated and
// compared with its lowered netlist on random stimulus (this reaches cases no program does); and `synth -top` (generic)
// on the emitted files: exit status 0, no latch and no multiple-driver message, with the cell statistics reported.
// Skipped, saying why, without native Yosys (PATH or %LOCALAPPDATA%\Programs\oss-cad-suite). The temporary directory is
// under os.tmpdir() and is deleted at the end. It shows that the emitted RTL, as Yosys elaborates it, behaves as the lowered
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
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { DESIGN, TABLES, programs, modelRun, memoryImage, findTool, tinyDesigns } from './hdl-emit-helpers.mjs';

const yosys = findTool('yosys');
const skip = yosys ? false : 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)';
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-emit-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });

const run = (args, cwd, timeout = 180000) => spawnSync(yosys.exe, args, { cwd, env: yosys.env, encoding: 'utf8', timeout, maxBuffer: 1 << 28 });

/** Writes the emitted files to a fresh directory under WORK and elaborates them; {json, top, dir, files, emitted}. */
let serial = 0;
function elaborate(design, extra = {}) {
  const emitted = emitSystemVerilog(design, LIBRARY);
  const dir = join(WORK, `d${serial++}`);
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'program.hex'), '00000013\n'.repeat(256));
  const names = emitted.files.map((f) => f.name);
  writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top ${emitted.top}\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
  const r = run(['-q', '-s', 'elab.ys'], dir);
  if (r.status !== 0) return { error: `yosys exited with ${r.status}: ${(r.stderr || r.stdout || r.error?.message || '').slice(0, 1500)}`, emitted, dir };
  return { json: JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')), top: emitted.top, dir, names, emitted, stderr: r.stderr };
}

const NETLIST = lower(DESIGN, LIBRARY);
const full = skip ? null : elaborate(DESIGN);
const NETS = DESIGN.hardware.nets.map((n) => n.name);

/** The memory of an elaborated design whose hierarchical name matches `re`. */
const memoryOf = (ev, re) => {
  const hits = [...ev.memories.entries()].filter(([name]) => re.test(name));
  assert.equal(hits.length, 1, `exactly one memory matches ${re}: ${[...ev.memories.keys()].join(', ')}`);
  return hits[0][1];
};

function loadImage(evY, evL, prog) {
  const image = memoryImage(prog);
  const targets = [[memoryOf(evY, /imem/), evL.memories.get('imem'), image.imem], [memoryOf(evY, /dm/), evL.memories.get('dm'), image.dm]];
  for (const [y, l, words] of targets) {
    assert.equal(y.size, words.length);
    assert.equal(l.size, words.length);
    for (let i = 0; i < words.length; i++) { y.set(i, words[i]); l.set(i, words[i]); }
  }
}

function sameNets(evY, evL, where) {
  for (const name of NETS) {
    const a = evY.read(name); const b = evL.read(name);
    if (a !== b) assert.fail(`${where}: net ${name}: emitted RTL ${a.toString(16)}, lowered netlist ${b.toString(16)}`);
  }
}

/** Reset for two edges, release, then `cycles` cycles; compares every net after the first reset edge and in every cycle. */
function compareProgram(prog, cycles) {
  const evY = new Evaluator(full.json, full.top);
  const evL = new Evaluator(NETLIST);
  assert.deepEqual(evY.warnings, [], JSON.stringify(evY.warnings));
  loadImage(evY, evL, prog);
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
  const rfY = memoryOf(evY, /rf/); const rfL = evL.memories.get('rf');
  for (let i = 0; i < 32; i++) assert.equal(rfY.get(i), rfL.get(i), `register ${i} at the end`);
  const dmY = memoryOf(evY, /dm/); const dmL = evL.memories.get('dm');
  for (let i = 0; i < dmL.size; i++) assert.equal(dmY.get(i), dmL.get(i), `data word ${i} at the end`);
  return compared;
}

// ---- the emitted Chapter 6 design -------------------------------------------------------------------------------------

test('Yosys elaborates the emitted Chapter 6 design (hierarchy -check) and the evaluator accepts the netlist', { skip }, (t) => {
  assert.equal(full.error, undefined, full.error);
  assert.equal(full.stderr, '', 'no warning from Yosys');
  const ev = new Evaluator(full.json, full.top);
  assert.deepEqual(ev.warnings, [], JSON.stringify(ev.warnings));
  const have = new Set(ev.signals().map((s) => s.name));
  for (const n of NETS) assert.ok(have.has(n), `net ${n} is a named net of the elaborated netlist`);
  assert.deepEqual([...ev.memories.keys()].sort(), ['u_dm.ram', 'u_imem.rom', 'u_rf.regs']);
  t.diagnostic(`${full.names.length} files; ${ev.info.combinationalCells} combinational cells, ${ev.info.flipFlopCells} flip-flop cells (${ev.info.flipFlopBits} bits); memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
});

const totals = { programs: 0, cycles: 0, values: 0 };
for (const p of skip ? [] : programs()) {
  test(`emitted RTL (Yosys) and lowered netlist: all ${NETS.length} nets equal in every cycle, ${p.label}`, { skip }, (t) => {
    assert.equal(full.error, undefined, full.error);
    const { cycles, end } = modelRun(p.prog);
    if (p.chapter6) assert.notEqual(end, 'cap');
    const values = compareProgram(p.prog, cycles);
    totals.programs++; totals.cycles += cycles; totals.values += values;
    t.diagnostic(`${cycles} cycles (model ended: ${end}), ${values} net values compared`);
  });
}
if (skip) test('emitted RTL (Yosys) and lowered netlist: every net in every cycle, every program', { skip }, () => {});

test('summary of the Yosys comparison', { skip }, (t) => {
  assert.ok(totals.programs >= 5, 'programs were compared');
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles, ${totals.values} net values compared (emitted RTL through Yosys vs lowered netlist)`);
});

// ---- one component of each type, random stimulus ------------------------------------------------------------------------

function xorshift(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }

for (const { label, design, vectors } of skip ? [] : tinyDesigns()) {
  test(`one-component design ${label}: emitted RTL (Yosys) equals the lowered netlist on random stimulus`, { skip }, (t) => {
    const e = elaborate(design);
    assert.equal(e.error, undefined, e.error);
    assert.equal(e.stderr, '', 'no warning from Yosys');
    const evY = new Evaluator(e.json, e.top);
    assert.deepEqual(evY.warnings, [], JSON.stringify(evY.warnings));
    const evL = new Evaluator(lower(design, LIBRARY));
    const nets = design.hardware.nets;
    const inputs = nets.filter((n) => n.input && n.name !== 'clk' && n.name !== 'reset');
    const outputs = nets.filter((n) => !n.input);
    const rnd = xorshift(0x9e3779b9 ^ label.length * 7919);
    const mems = [...evL.memories.keys()];
    for (const [name, lm] of evL.memories) { // same random contents in both
      const ym = [...evY.memories.values()][0];
      assert.equal(mems.length, 1);
      for (let i = 0; i < lm.size; i++) { const v = rnd() & (2 ** Math.min(32, lm.width) - 1 || 0xffffffff); lm.set(i, v >>> 0); ym.set(i, v >>> 0); }
      if (design.hardware.components[0].type === 'register_file') { lm.set(0, 0); ym.set(0, 0); } // the lowering reads word 0 as register 0, which is never written and starts at 0
      assert.ok(name);
    }
    const poke = (name, v) => { evY.poke(name, v); evL.poke(name, v); };
    poke('clk', 0);
    const N = vectors ? vectors.length : 400; let values = 0; // a design with `vectors` (the M unit's corner cases) takes them in order
    for (let k = 0; k < N; k++) {
      poke('reset', k < 3 || rnd() % 16 === 0 ? 1 : 0);
      for (const n of inputs) {
        let v = rnd();
        if (n.width < 32) v &= 2 ** n.width - 1;
        if (k % 5 === 0) v = [0, 2 ** Math.min(n.width, 32) - 1, 2 ** (Math.min(n.width, 32) - 1)][rnd() % 3] >>> 0; // corner values
        if (vectors) v = vectors[k][n.name];
        poke(n.name, n.width > 32 ? BigInt(v) : v);
      }
      evY.settle(); evL.settle();
      for (const n of outputs) { values++; assert.equal(evY.read(n.name), evL.read(n.name), `step ${k}: ${n.name}`); }
      evY.clock(); evL.clock();
      for (const n of outputs) { values++; assert.equal(evY.read(n.name), evL.read(n.name), `step ${k} after the edge: ${n.name}`); }
    }
    t.diagnostic(`${N} random steps, ${values} output values compared`);
  });
}

// ---- multiplexers of 3, 5, 6 and 7 inputs, every select value -----------------------------------------------------------

for (const n of skip ? [] : [3, 5, 6, 7]) {
  test(`${n}-input multiplexer: every select value, emitted RTL (Yosys) equals the lowered netlist and the stated behaviour`, { skip }, () => {
    const { design } = tinyDesigns().find((d) => d.label === `mux${n}`);
    const e = elaborate(design);
    assert.equal(e.error, undefined, e.error);
    const evY = new Evaluator(e.json, e.top);
    const evL = new Evaluator(lower(design, LIBRARY));
    const selBits = Math.ceil(Math.log2(n));
    for (let s = 0; s < 2 ** selBits; s++) {
      for (const ev of [evY, evL]) {
        for (let k = 0; k < n; k++) ev.poke(`i_in${k}`, 10 + k);
        ev.poke('i_sel', s); ev.settle();
      }
      const want = 10 + Math.min(s, n - 1);
      assert.equal(evL.read('o_y'), want, `lowered, sel ${s}`);
      assert.equal(evY.read('o_y'), want, `emitted RTL, sel ${s}`);
    }
  });
}

// ---- generic synthesis -------------------------------------------------------------------------------------------------

test('synth -top (generic) on the emitted Chapter 6 design: exit status 0, no latch, no multiple driver; cell statistics', { skip }, (t) => {
  assert.equal(full.error, undefined, full.error);
  // The top module has only clock and reset as ports, so a plain `synth` removes all logic as unobservable; the nets of the
  // top module are therefore marked `keep` (setattr) before synth, and `check -assert` fails on a driver conflict or a loop.
  const script = `read_verilog -sv ${full.names.join(' ')}; hierarchy -check -top ${full.top}; setattr -set keep 1 ${full.top}/w:*; synth -top ${full.top}; check -assert; stat`;
  // 30 min: about 72 s alone, but the whole suite runs files in parallel and 400 s ran out there (1.7.0 validation, 2026-11-26)
  const r = run(['-p', script], full.dir, 1800000);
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
  t.diagnostic(`all Yosys warnings: ${warnings.length ? warnings.join(' | ') : 'none'}`);
  t.diagnostic(`cell statistics (design hierarchy, generic gate library):\n${stat.join('\n')}`);
});
test('Yosys version used', { skip }, (t) => {
  t.diagnostic(run(['-V'], WORK).stdout.trim());
});
