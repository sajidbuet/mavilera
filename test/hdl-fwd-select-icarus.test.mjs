// hdl-fwd-select-icarus.test.mjs -- optional: a multiplexer select that has no input of its own. The forwarding multiplexers of the pipelined designs
// (fa, fb: 3 inputs, 32 bits, a 2-bit select fed by the Forwarding table) have no input for the select value 11; the library says a select past the last
// input picks the last one (src/hdl/library.js). A student who writes fwd_sel 11 in the Forwarding table of the design exercise "Forward the result from
// MEM" therefore gets the result of the instruction in MEM, the same as 10, and Check design passes. This test shows that the emitted SystemVerilog, as
// Icarus Verilog simulates it, and the lowered netlist, as the evaluator runs it, agree on that: (1) the one-component 3-input 32-bit multiplexer on every
// select value 0..3, and the value for 3 equal to the last input's; (2) the pipelined design with a MEM row that gives fwd_sel 11, every net in every cycle
// on the exercise's check programs, emitted RTL against the lowered netlist. The compiler is run with `-Wall` and any message is a failure. Skipped,
// saying why, without iverilog and vvp (PATH or the OSS CAD Suite). It shows agreement between the two on those stimuli; it says nothing about hardware or
// the book's RTL.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

import { assemble } from '../src/asm/assembler.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { findTool, tinyDesign, ROOT } from './hdl-emit-helpers.mjs';
import { PIPE, runToHalt, memoryImage, copy } from './hdl-pipe-helpers.mjs';

const iverilog = findTool('iverilog');
const vvp = findTool('vvp');
const skip = !iverilog ? 'Icarus Verilog (iverilog) not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : !vvp ? 'vvp not found' : false;
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-fwd-select-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });
const hex = (words) => `${words.map((w) => (w >>> 0).toString(16).padStart(8, '0')).join('\n')}\n`;

test('a 3-input 32-bit multiplexer on every select value: the evaluator and Icarus agree, and select 3 gives the last input', { skip }, () => {
  const { design } = tinyDesign('mux', { inputs: 3, width: 32 }, 'fwd_mux');
  const emitted = emitSystemVerilog(design, LIBRARY);
  const dir = join(WORK, 'mux');
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  const data = [[0x11111111, 0x22222222, 0x33333333], [0xdeadbeef, 0x0badf00d, 0xcafebabe], [0, 0xffffffff, 0x80000000]];
  const steps = data.flatMap(([a, b, c]) => [0, 1, 2, 3].map((s) => ({ a, b, c, s })));
  const tb = ['module tb;', '  logic [31:0] i_in0, i_in1, i_in2; logic [1:0] i_sel;',
    `  ${emitted.top} dut (.clk(1'b0), .reset(1'b0), .i_in0(i_in0), .i_in1(i_in1), .i_in2(i_in2), .i_sel(i_sel));`,
    '  initial begin',
    ...steps.map((v) => `    i_in0 = 32'h${v.a.toString(16)}; i_in1 = 32'h${v.b.toString(16)}; i_in2 = 32'h${v.c.toString(16)}; i_sel = 2'd${v.s}; #1 $display("Y %h", dut.o_y);`),
    '    $finish;', '  end', 'endmodule'].join('\n');
  writeFileSync(join(dir, 'tb.sv'), `${tb}\n`);
  const ports = emitted.files.map((f) => f.text).join('\n');
  assert.match(ports, /in2/);
  const c = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...emitted.files.map((f) => f.name), 'tb.sv'], { cwd: dir, env: iverilog.env, encoding: 'utf8' });
  const messages = `${c.stdout}${c.stderr}`.split(/\r?\n/).filter(Boolean);
  assert.equal(c.status, 0, messages.join('\n'));
  assert.deepEqual(messages, []);
  const r = spawnSync(vvp.exe, ['sim.vvp'], { cwd: dir, env: vvp.env, encoding: 'utf8' });
  const out = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('Y ')).map((l) => parseInt(l.slice(2), 16) >>> 0);
  assert.equal(out.length, steps.length);
  const ev = new Evaluator(lower(design, LIBRARY));
  steps.forEach((v, k) => {
    ev.poke('i_in0', v.a); ev.poke('i_in1', v.b); ev.poke('i_in2', v.c); ev.poke('i_sel', v.s); ev.settle();
    assert.equal(ev.read('o_y') >>> 0, out[k], `select ${v.s}: the evaluator and Icarus`);
    assert.equal(out[k], [v.a, v.b, v.c, v.c][v.s] >>> 0, `select ${v.s} gives ${v.s < 3 ? `input ${v.s}` : 'the last input'}`);
  });
});

test('the pipelined design whose MEM forwarding row gives fwd_sel 11: every net of every cycle, emitted RTL (Icarus) equals the lowered netlist, on the exercise\'s check programs; the design passes them', { skip }, () => {
  const design = copy(PIPE);
  design.hardware.tables.forwarding = [{ ...design.hardware.tables.forwarding.find((r) => r.fwd_sel === '10'), fwd_sel: '11' }];
  design.hardware.tables.hazard = design.hardware.tables.hazard.filter((r) => r.load_use === '0');
  const netlist = lower(design, LIBRARY);
  const emitted = emitSystemVerilog(design, LIBRARY);
  const nets = design.hardware.nets;
  const dir0 = join(WORK, 'pipe');
  mkdirSync(dir0, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir0, f.name), f.text);
  const tb = `module tb;
  logic clk = 1'b0;
  logic reset = 1'b1;
  integer n;
  integer cnt = 0;
  ${emitted.top} dut (.clk(clk), .reset(reset));
  always #5 clk = ~clk;
  initial begin
    if (!$value$plusargs("n=%d", n)) n = 1;
    #1 $readmemh("data.hex", dut.u_dm.ram);
    @(posedge clk);
    @(posedge clk);
    #1 reset = 1'b0;
  end
  always @(negedge clk) begin
    #4;
    cnt = cnt + 1;
    $display("S ${nets.map(() => '%h').join(' ')}", ${nets.map((n) => `dut.${n.name}`).join(', ')});
    if (cnt == n + 1) $finish;
  end
endmodule
`;
  writeFileSync(join(dir0, 'tb.sv'), tb);
  const c = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...emitted.files.map((f) => f.name), 'tb.sv'], { cwd: dir0, env: iverilog.env, encoding: 'utf8' });
  const messages = `${c.stdout}${c.stderr}`.split(/\r?\n/).filter(Boolean);
  assert.equal(c.status, 0, messages.join('\n'));
  assert.deepEqual(messages, []);
  const exercise = JSON.parse(readFileSync(join(ROOT, 'content/designs/exercises/forward-mem.json'), 'utf8'));
  let compared = 0;
  exercise.checks.forEach((chk, p) => {
    const prog = assemble([{ name: 'c.s', text: chk.source }], { profile: 'ch08' });
    assert.equal(prog.ok && prog.profileErrors.length === 0, true);
    const cycles = runToHalt(netlist, prog).cycles + 1;
    const dir = join(WORK, `pipe-${p}`);
    mkdirSync(dir, { recursive: true });
    const image = memoryImage(prog);
    writeFileSync(join(dir, 'program.hex'), hex(image.imem));
    writeFileSync(join(dir, 'data.hex'), hex(image.dm));
    const r = spawnSync(vvp.exe, [join(dir0, 'sim.vvp'), `+n=${cycles}`], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 28 });
    assert.equal(r.status, 0, (r.stderr || r.stdout).slice(0, 500));
    const rows = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('S ')).map((l) => l.slice(2).split(' '));
    assert.equal(rows.length, cycles + 1);
    const ev = new Evaluator(netlist);
    for (const [mem, words] of [['imem', image.imem], ['dm', image.dm]]) { const m = ev.memories.get(mem); words.forEach((w, i) => m.set(i, w)); }
    ev.poke('reset', 1); ev.poke('clk', 0); ev.settle();
    ev.clock();
    const same = (row, where) => nets.forEach((n, k) => {
      assert.equal(/[xz]/i.test(row[k]), false, `${chk.name}, ${where}: ${n.name} is ${row[k]} in the Icarus simulation`);
      assert.equal(BigInt(`0x${row[k]}`), BigInt(ev.read(n.name)), `${chk.name}, ${where}: net ${n.name}`);
      compared++;
    });
    same(rows[0], 'after the first reset edge');
    ev.clock(); ev.poke('reset', 0); ev.settle();
    for (let k = 0; k < cycles; k++) { same(rows[k + 1], `cycle ${k}`); ev.clock(); }
  });
  assert.ok(compared > 1000);
});
