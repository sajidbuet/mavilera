// hdl-yosys-lockstep.test.mjs -- optional lock-step of the netlist evaluator (src/hdl/evaluator.js) with the existing
// single-cycle model (HDL Design Studio roadmap §4.1 spike S3, §9.2 step 1): native Yosys elaborates the Chapter 6
// processor (top rv32i_single) of the book repository into the word-level netlist
//   hierarchy -check -top rv32i_single; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// and the evaluator runs it beside SingleCycle, every signal of SINGLE_SIGNALS compared in every cycle from reset
// release to the halt cycle, for every program of code/chapter06/programs except `ext` (as test/rtl.test.mjs does for
// Icarus). The program is assembled by the application's assembler and written into the netlist's instruction memory.
// It shows that the evaluator agrees with SingleCycle on those programs; it is not the verification record of spec §15.
// The book's RTL is instructor material: it is copied only into a temporary directory (os.tmpdir()), the netlist is
// written there, and the directory is deleted as soon as the netlist is read. Nothing is written inside this repository.
// Skipped, saying why, without native Yosys or the book repository.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { join, delimiter, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { assemble } from '../src/asm/assembler.js';
import { SingleCycle } from '../src/uarch/single.js';
import { SINGLE_SIGNALS } from '../src/uarch/signals.js';
import { canon } from './book-names.mjs';
import { Evaluator } from '../src/hdl/evaluator.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BOOK = process.env.MES_BOOK ?? join(ROOT, '..', 'book-MES');
const C6 = join(BOOK, 'code', 'chapter06');
const PROGS = join(C6, 'programs');
const TABLES = JSON.parse(readFileSync(join(ROOT, 'content', 'data', 'ch06-tables.json'), 'utf8'));
const SOURCES = ['rtl/pc_reg.sv', 'rtl/imem.sv', 'rtl/dmem.sv', 'rtl/regfile.sv', 'rtl/alu.sv', 'rtl/imm_gen.sv',
  'ref/main_decoder.sv', 'ref/alu_decoder.sv', 'ref/branch_cond.sv', 'ref/control.sv', 'ref/rv32i_single.sv'];

/** Native Yosys: on PATH, else the OSS CAD Suite under %LOCALAPPDATA%; the environment the child needs. */
function findYosys() {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const works = (exe, e) => { try { return spawnSync(exe, ['-V'], { env: e, encoding: 'utf8' }).status === 0; } catch { return false; } };
  if (works('yosys', env)) return { exe: 'yosys', env };
  const suite = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'oss-cad-suite') : null;
  if (suite && existsSync(join(suite, 'bin', 'yosys.exe'))) {
    const e = { ...env, [pathKey]: [join(suite, 'bin'), join(suite, 'lib'), env[pathKey] ?? ''].join(delimiter) };
    if (works(join(suite, 'bin', 'yosys.exe'), e)) return { exe: join(suite, 'bin', 'yosys.exe'), env: e };
  }
  return null;
}

/** The book's step enable port en (Ch 6 AD-1a), held at 1 as in its testbenches; an older RTL has none. */
function enable(ev) { try { ev.poke('en', 1); } catch { /* no step enable */ } }
const yosys = existsSync(PROGS) ? findYosys() : null;
const skip = !existsSync(PROGS) ? 'book repository not found beside this one (set MES_BOOK)' : !yosys ? 'native Yosys not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : false;

/** Elaborates the processor in a temporary directory; returns the parsed JSON (or the error), and always removes the directory. */
function elaborate() {
  const dir = mkdtempSync(join(tmpdir(), 'mavilera-hdl-'));
  try {
    const names = SOURCES.map((f) => basename(f));
    for (const f of SOURCES) writeFileSync(join(dir, basename(f)), canon(readFileSync(join(C6, f), 'utf8'))); // old book names -> new (W-D41)
    writeFileSync(join(dir, 'prog.hex'), '00000013\n'); // the instruction memory's $readmemh file; the test loads the memory itself
    writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top rv32i_single\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
    const r = spawnSync(yosys.exe, ['-q', '-s', 'elab.ys'], { cwd: dir, env: yosys.env, encoding: 'utf8', timeout: 120000 });
    if (r.status !== 0) return { error: `yosys exited with ${r.status}: ${(r.stderr || r.stdout || r.error?.message || '').slice(0, 2000)}` };
    return { json: JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8')) };
  } catch (e) {
    return { error: String(e?.message ?? e) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const built = skip ? null : elaborate();
const NAMES = skip ? [] : readdirSync(PROGS).filter((p) => p !== 'ext' && existsSync(join(PROGS, p, 'prog.s')));

test('Yosys elaborates the Chapter 6 processor into a netlist the evaluator accepts', { skip }, (t) => {
  assert.equal(built.error, undefined, built.error);
  const ev = new Evaluator(built.json, 'rv32i_single');
  assert.deepEqual(ev.warnings, [], JSON.stringify(ev.warnings));
  assert.ok(ev.info.combinationalCells > 20 && ev.info.flipFlopCells > 0 && ev.info.memories.length >= 3, JSON.stringify(ev.info));
  t.diagnostic(`${ev.info.combinationalCells} combinational cells (incl. memory reads), ${ev.info.flipFlopCells} flip-flop cells, memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
});

for (const name of NAMES) {
  test(`chapter06/${name}: every SINGLE_SIGNALS signal of every cycle equals the netlist evaluator's`, { skip }, (t) => {
    assert.equal(built.error, undefined, built.error);
    const file = join(PROGS, name, 'prog.s');
    const prog = assemble([{ name: file, text: readFileSync(file, 'utf8') }], { profile: 'ch06' });
    const model = new SingleCycle(TABLES, {});
    model.load(prog);
    const ev = new Evaluator(built.json, 'rv32i_single');
    const imem = [...ev.memories.values()].find((m) => /imem/.test(m.name));
    const dmem = [...ev.memories.values()].find((m) => /dmem/.test(m.name));
    assert.ok(imem && dmem, 'instruction and data memory found');
    for (const m of ev.memories.values()) m.fill(0);
    for (const seg of prog.segments) {
      const mem = seg.executable ? imem : dmem;
      for (let i = 0; i + 3 < seg.bytes.length; i += 4) {
        const w = (seg.bytes[i] | (seg.bytes[i + 1] << 8) | (seg.bytes[i + 2] << 16) | (seg.bytes[i + 3] << 24)) >>> 0;
        mem.set(((seg.address + i) >>> 2) % mem.size, w);
      }
    }
    // reset for two edges, then release, as the testbench of tools/rtl_trace_ch06.py
  enable(ev);
  ev.poke('reset', 1); ev.poke('clk', 0); ev.settle(); ev.clock(); ev.clock(); ev.poke('reset', 0); ev.settle();
    let cycles = 0; let compared = 0; let halted = false;
    for (; cycles < 10000; cycles++) {
      const got = model.evaluate().signals;
      for (const s of SINGLE_SIGNALS) {
        compared++;
        assert.equal(ev.read(s.rtl), got[s.name] >>> 0, `cycle ${cycles} (pc ${got.pc.toString(16)}): ${s.name}`);
      }
      const halt = ev.read('instr') === 0x0000006f;
      const r = model.step();
      assert.equal(halt, r === 'halt', `cycle ${cycles}: the halt cycle differs (model says ${r})`);
      if (halt) { halted = true; cycles++; break; }
      ev.clock();
    }
    assert.ok(halted, 'the program reaches its halt instruction within 10 000 cycles');
    t.diagnostic(`${cycles} cycles, ${compared} signal values compared (${SINGLE_SIGNALS.length} signals)`);
  });
}

test('speed of the evaluator on this netlist (informational, no threshold)', { skip }, (t) => {
  assert.equal(built.error, undefined, built.error);
  const ev = new Evaluator(built.json, 'rv32i_single');
  enable(ev); ev.poke('reset', 0); ev.settle();
  for (let i = 0; i < 2000; i++) ev.clock(); // warm up
  const K = 20000;
  const t0 = performance.now();
  for (let i = 0; i < K; i++) ev.clock();
  const dt = (performance.now() - t0) / 1000;
  t.diagnostic(`${Math.round(K / dt)} cycles/s over ${K} cycles (free-running the all-nop instruction memory)`);
  assert.ok(dt > 0);
});
