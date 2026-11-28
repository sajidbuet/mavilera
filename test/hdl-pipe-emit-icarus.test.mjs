// hdl-pipe-emit-icarus.test.mjs -- optional: the emitted SystemVerilog (src/hdl/emit-sv.js) of the two pipelined designs of DS-3 step 2
// (content/designs/riscv-pipe.json, riscv-pipe-m.overlay.json), and of two laboratory stages made from the first by removing table rows (none: both
// tables empty; stall: the flush row removed), compiled and simulated by Icarus Verilog and compared, net by net and cycle by cycle, with
// the netlist that lower.js makes from the same design (as test/hdl-multi-emit-icarus.test.mjs does for the multicycle designs). The
// testbench is written by this test: a clock, reset held for two rising edges, the instruction memory read from the hex file program.hex
// (the design's own $readmemh), the data memory loaded by the testbench from data.hex, and one `$display` line per cycle with every design
// net in hex, taken one time unit before each rising edge. The first line is the state after the first reset edge; the later ones are the
// cycles from reset release to the model's stop (at most 3,000 cycles of a program that does not stop), and, for the M design, to the halt
// of each RV32M program. The emitted files are compiled with `iverilog -g2012 -Wall`; any message the compiler prints is a failure.
// Skipped, saying why, without iverilog and vvp. The temporary directory is under os.tmpdir() and is deleted at the end. It shows that the
// emitted RTL, as Icarus simulates it, behaves as the lowered netlist on those programs; it says nothing about the book's RTL and is not the
// verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { Evaluator } from '../src/hdl/evaluator.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { findTool } from './hdl-emit-helpers.mjs';
import { PIPE, PIPE_M, NET_PIPE, NET_PIPE_M, pipePrograms, pipeMPrograms, lockstep, runToHalt, memoryImage, stageDesign } from './hdl-pipe-helpers.mjs';

const iverilog = findTool('iverilog');
const vvp = findTool('vvp');
const skip = !iverilog ? 'Icarus Verilog (iverilog) not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : !vvp ? 'vvp not found' : false;
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-pipe-icarus-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });
const CAP = 3000;

const hex = (words) => `${words.map((w) => (w >>> 0).toString(16).padStart(8, '0')).join('\n')}\n`;
const testbench = (top, nets) => `// testbench written by test/hdl-pipe-emit-icarus.test.mjs
module tb;
  logic clk = 1'b0;
  logic reset = 1'b1;
  integer n;
  integer cnt = 0;

  ${top} dut (.clk(clk), .reset(reset));

  always #5 clk = ~clk;

  initial begin
    if (!$value$plusargs("n=%d", n)) n = 1;
    #1 $readmemh("data.hex", dut.u_dm.ram);
    @(posedge clk);
    @(posedge clk);
    #1 reset = 1'b0;
  end

  // one line one time unit before each rising edge: the state after the previous edge
  always @(negedge clk) begin
    #4;
    cnt = cnt + 1;
    $display("S ${nets.map(() => '%h').join(' ')}", ${nets.map((n) => `dut.${n.name}`).join(', ')});
    if (cnt == n + 1) $finish;
  end
endmodule
`;

const programs = skip ? [] : pipePrograms();
const stageProgs = programs.filter((p) => ['book:chapter08/dep', 'book:chapter08/loaduse', 'book:chapter08/loop', 'generated:seed 11', 'generated:seed 22'].includes(p.label));
const DESIGNS = [
  ['riscv-pipe', PIPE, NET_PIPE, 'model'],
  ['riscv-pipe-m', PIPE_M, NET_PIPE_M, 'model+m'],
  ['riscv-pipe, stage none (both tables empty)', stageDesign(PIPE, 'none'), null, 'fixed'],
  ['riscv-pipe, stage stall (no flush row)', stageDesign(PIPE, 'stall'), null, 'fixed'],
];
const totals = new Map();
for (const [name, design, netlist0, how] of DESIGNS) {
  const netlist = netlist0 ?? lower(design, LIBRARY);
  let build = null;
  if (!skip) {
    const emitted = emitSystemVerilog(design, LIBRARY);
    const dir = join(WORK, name.replace(/[^A-Za-z0-9]+/g, '_'));
    mkdirSync(dir, { recursive: true });
    for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
    writeFileSync(join(dir, 'tb.sv'), testbench(emitted.top, design.hardware.nets));
    const files = [...emitted.files.map((f) => f.name), 'tb.sv'];
    const r = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...files], { cwd: dir, env: iverilog.env, encoding: 'utf8' });
    build = { dir, status: r.status, messages: `${r.stdout}${r.stderr}`.split(/\r?\n/).filter(Boolean), emitted };
  }
  totals.set(name, { programs: 0, cycles: 0, values: 0 });

  test(`${name}: iverilog -g2012 -Wall compiles the emitted files and the testbench without a message`, { skip }, (t) => {
    assert.equal(build.status, 0, build.messages.join('\n'));
    t.diagnostic(`${build.emitted.files.length} emitted files (top ${build.emitted.top}, ${build.emitted.files.find((f) => f.name.startsWith(build.emitted.top))?.text.split('\n').length ?? '?'} lines); compiler messages: ${build.messages.length ? build.messages.join(' | ') : 'none'}`);
    assert.deepEqual(build.messages, [], '-Wall warnings in the emitted files are a failure');
  });

  /** Runs vvp for `cycles` cycles of the program and compares every net of every cycle with the lowered netlist. */
  const compareProgram = (label, prog, cycles) => {
    const tt = totals.get(name);
    const dir = join(WORK, `${name.replace(/[^A-Za-z0-9]+/g, '_')}-${tt.programs}`);
    mkdirSync(dir, { recursive: true });
    const image = memoryImage(prog);
    writeFileSync(join(dir, 'program.hex'), hex(image.imem));
    writeFileSync(join(dir, 'data.hex'), hex(image.dm));
    const r = spawnSync(vvp.exe, [join(build.dir, 'sim.vvp'), `+n=${cycles}`], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 28 });
    assert.equal(r.status, 0, `vvp: ${(r.stderr || r.stdout).slice(0, 500)}`);
    const rows = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('S ')).map((l) => l.slice(2).split(' '));
    assert.equal(rows.length, cycles + 1, `${label}: ${cycles + 1} sample lines expected, ${rows.length} found`);
    const nets = design.hardware.nets;
    const ev = new Evaluator(netlist);
    for (const [mem, words] of [['imem', image.imem], ['dm', image.dm]]) { const m = ev.memories.get(mem); words.forEach((w, i) => m.set(i, w)); }
    ev.poke('reset', 1); ev.poke('clk', 0); ev.settle();
    ev.clock();
    let values = 0;
    const same = (row, where) => {
      nets.forEach((n, k) => {
        const text = row[k];
        if (/[xz]/i.test(text)) assert.fail(`${label}, ${where}: net ${n.name} is ${text} in the Icarus simulation`);
        values++;
        const got = BigInt(`0x${text}`); const want = BigInt(ev.read(n.name));
        if (got !== want) assert.fail(`${label}, ${where}: net ${n.name}: emitted RTL ${got.toString(16)}, lowered netlist ${want.toString(16)}`);
      });
    };
    same(rows[0], 'after the first reset edge');
    ev.clock(); ev.poke('reset', 0); ev.settle();
    for (let c = 0; c < cycles; c++) {
      same(rows[c + 1], `cycle ${c} (pc_if ${ev.read('pc_if').toString(16)})`);
      ev.clock();
    }
    tt.programs++; tt.cycles += cycles; tt.values += values;
    return values;
  };

  for (const p of skip ? [] : how === 'fixed' ? stageProgs : programs) {
    test(`${name}: emitted RTL (Icarus) and lowered netlist: all ${design.hardware.nets.length} nets equal in every cycle, ${p.label}`, { skip }, (t) => {
      assert.equal(build.status, 0);
      let cycles; let end = 'fixed';
      if (how === 'fixed') cycles = 800;
      else { const r = lockstep(netlist, p.prog, { cap: CAP }); cycles = r.cycles; end = r.end; }
      const values = compareProgram(p.label, p.prog, cycles);
      t.diagnostic(`${cycles} cycles (model ended: ${end}), ${values} net values compared`);
    });
  }
  if (how === 'model+m') {
    for (const m of skip ? [] : pipeMPrograms()) {
      test(`${name}: emitted RTL (Icarus) and lowered netlist: all ${design.hardware.nets.length} nets equal in every cycle, RV32M program "${m.label}"`, { skip }, (t) => {
        const { cycles } = runToHalt(netlist, m.prog);
        const values = compareProgram(m.label, m.prog, cycles + 1);
        t.diagnostic(`${cycles + 1} cycles (to the halt), ${values} net values compared`);
      });
    }
  }
  test(`${name}: summary of the Icarus comparison`, { skip }, (t) => {
    const tt = totals.get(name);
    assert.ok(tt.programs >= 5, 'programs were compared');
    const v = spawnSync(iverilog.exe, ['-V'], { env: iverilog.env, encoding: 'utf8' }).stdout.split(/\r?\n/)[0];
    t.diagnostic(`${tt.programs} programs, ${tt.cycles} cycles, ${tt.values} net values compared (emitted RTL through Icarus vs lowered netlist); ${v}`);
  });
}
if (skip) test('emitted RTL (Icarus) and lowered netlist: every net in every cycle, every program', { skip }, () => {});
