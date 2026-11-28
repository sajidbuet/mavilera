// hdl-emit-icarus.test.mjs -- optional: the emitted SystemVerilog (src/hdl/emit-sv.js) compiled and simulated by Icarus Verilog
// (HDL Design Studio roadmap §9.2 step 3) and compared, net by net and cycle by cycle, with the netlist that lower.js makes
// from the same design. The testbench is written by this test: a clock, reset held for two rising edges, the instruction
// memory read from a hex file (the design's own $readmemh), the data memory loaded by the testbench from a second hex file,
// and one `$display` line per cycle with every design net in hex, taken one time unit before each rising edge (the nets do
// not change between the falling and the rising edge, so this is the state the edge sees; the clock net itself reads 0, as
// the evaluator's poked clock does). The first line is the state after the first reset edge (reset still high); the later
// ones are the cycles from reset release to the model's stop, for every program test/hdl-lower-single.test.mjs uses (a
// program that does not stop is capped at that test's cap). The emitted files are compiled with `iverilog -g2012 -Wall`;
// any message the compiler prints is a failure. Skipped, saying why, without iverilog and vvp (PATH or the OSS CAD Suite).
// The temporary directory is under os.tmpdir() and is deleted at the end. It shows that the emitted RTL, as Icarus simulates
// it, behaves as the lowered netlist on those programs; it says nothing about the book's RTL and is not the verification
// record of spec §15.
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
import { DESIGN, TABLES, programs, modelRun, memoryImage, findTool } from './hdl-emit-helpers.mjs';

const iverilog = findTool('iverilog');
const vvp = findTool('vvp');
const skip = !iverilog ? 'Icarus Verilog (iverilog) not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : !vvp ? 'vvp not found' : false;
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-icarus-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });

const NETS = DESIGN.hardware.nets;
const NETLIST = lower(DESIGN, LIBRARY);
const hex = (words) => `${words.map((w) => (w >>> 0).toString(16).padStart(8, '0')).join('\n')}\n`;

const testbench = (top) => `// testbench written by test/hdl-emit-icarus.test.mjs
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
    $display("S ${NETS.map(() => '%h').join(' ')}", ${NETS.map((n) => `dut.${n.name}`).join(', ')});
    if (cnt == n + 1) $finish;
  end
endmodule
`;

const LOG = { warnings: [] };
let build = null;
if (!skip) {
  const emitted = emitSystemVerilog(DESIGN, LIBRARY);
  const dir = join(WORK, 'build');
  mkdirSync(dir, { recursive: true });
  for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'tb.sv'), testbench(emitted.top));
  const files = [...emitted.files.map((f) => f.name), 'tb.sv'];
  const r = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...files], { cwd: dir, env: iverilog.env, encoding: 'utf8' });
  build = { dir, status: r.status, messages: `${r.stdout}${r.stderr}`.split(/\r?\n/).filter(Boolean), emitted };
}

test('iverilog -g2012 -Wall compiles the emitted files and the testbench without a message', { skip }, (t) => {
  assert.equal(build.status, 0, build.messages.join('\n'));
  const kinds = new Map();
  for (const m of build.messages) { const k = m.replace(/^[^:]+:\d+:\s*/, '').replace(/'[^']*'/g, "'…'"); kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  t.diagnostic(`${build.emitted.files.length} emitted files; compiler messages: ${kinds.size ? [...kinds].map(([k, n]) => `${k} (${n})`).join('; ') : 'none'}`);
  assert.deepEqual(build.messages, [], '-Wall warnings in the emitted files are a failure');
});

const totals = { programs: 0, cycles: 0, values: 0 };

function runIcarus(p, cycles, label) {
  const image = memoryImage(p.prog);
  const dir = join(WORK, `p${totals.programs}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'program.hex'), hex(image.imem));
  writeFileSync(join(dir, 'data.hex'), hex(image.dm));
  const r = spawnSync(vvp.exe, [join(build.dir, 'sim.vvp'), `+n=${cycles}`], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, `vvp: ${(r.stderr || r.stdout).slice(0, 500)}`);
  const lines = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('S '));
  assert.equal(lines.length, cycles + 1, `${label}: ${cycles + 1} sample lines expected, ${lines.length} found`);
  return lines.map((l) => l.slice(2).split(' '));
}

for (const p of skip ? [] : programs()) {
  test(`emitted RTL (Icarus) and lowered netlist: all ${NETS.length} nets equal in every cycle, ${p.label}`, { skip }, (t) => {
    assert.equal(build.status, 0);
    const { cycles, end } = modelRun(p.prog);
    if (p.chapter6) assert.notEqual(end, 'cap');
    const rows = runIcarus(p, cycles, p.label);
    const ev = new Evaluator(NETLIST);
    const image = memoryImage(p.prog);
    for (const [name, words] of [['imem', image.imem], ['dm', image.dm]]) { const m = ev.memories.get(name); words.forEach((w, i) => m.set(i, w)); }
    ev.poke('reset', 1); ev.poke('clk', 0); ev.settle();
    ev.clock();
    let values = 0;
    const same = (row, where) => {
      NETS.forEach((n, k) => {
        const text = row[k];
        if (/[xz]/i.test(text)) assert.fail(`${p.label}, ${where}: net ${n.name} is ${text} in the Icarus simulation`);
        values++;
        const got = BigInt(`0x${text}`); const want = BigInt(ev.read(n.name));
        if (got !== want) assert.fail(`${p.label}, ${where}: net ${n.name}: emitted RTL ${got.toString(16)}, lowered netlist ${want.toString(16)}`);
      });
    };
    same(rows[0], 'after the first reset edge');
    ev.clock(); ev.poke('reset', 0); ev.settle();
    for (let c = 0; c < cycles; c++) {
      same(rows[c + 1], `cycle ${c} (pc ${ev.read('pc').toString(16)})`);
      ev.clock();
    }
    totals.programs++; totals.cycles += cycles; totals.values += values;
    t.diagnostic(`${cycles} cycles (model ended: ${end}), ${values} net values compared`);
  });
}
if (skip) test('emitted RTL (Icarus) and lowered netlist: every net in every cycle, every program', { skip }, () => {});

test('summary of the Icarus comparison, and the tool versions', { skip }, (t) => {
  assert.ok(totals.programs >= 5, 'programs were compared');
  const v = spawnSync(iverilog.exe, ['-V'], { env: iverilog.env, encoding: 'utf8' }).stdout.split(/\r?\n/)[0];
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles, ${totals.values} net values compared (emitted RTL through Icarus vs lowered netlist); ${v}`);
});
