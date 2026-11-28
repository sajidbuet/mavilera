// hdl-emit-icarus-tiny.test.mjs -- optional: the one-component designs of test/hdl-emit-helpers.mjs (`tinyDesigns`: every library
// type and its variants, among them the DS-3 step 0 additions: register with a synchronous clear, write-first register file,
// unified memory (with and without a byte strobe), the finite-state-machine table forms, the RV32M unit) emitted as
// SystemVerilog (src/hdl/emit-sv.js), compiled with `iverilog -g2012 -Wall` (any message is a failure) and simulated by Icarus
// Verilog, and compared with the netlist that lower.js makes from the same design, run by the evaluator. The testbench is written
// by this test: the stimulus is literal (a design with `vectors` takes them in order, the others 400 random steps with corner
// values), each step sets the inputs and the reset, prints every output net, makes one rising edge, and prints them again. A
// memory that is filled from a file (the instruction memory, the unified memory) starts from the same random image in both
// (the file `program.hex` for Icarus, Evaluator.memories for the evaluator); the other memories start at 0, as emitted. An x or z in
// the Icarus output is a failure. Skipped, saying why, without iverilog and vvp (PATH or the OSS CAD Suite). It shows that the
// emitted RTL, as Icarus simulates it, behaves as the lowered netlist on those stimuli; it says nothing about the book's RTL and is
// not the verification record of spec §15. The temporary directory is under os.tmpdir() and is deleted at the end.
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
import { findTool, tinyDesigns, xorshift } from './hdl-emit-helpers.mjs';

const iverilog = findTool('iverilog');
const vvp = findTool('vvp');
const skip = !iverilog ? 'Icarus Verilog (iverilog) not found (PATH or %LOCALAPPDATA%\\Programs\\oss-cad-suite)' : !vvp ? 'vvp not found' : false;
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-icarus-tiny-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });

const FROM_FILE = new Set(['instruction_memory', 'unified_memory']);
const lit = (v, w) => `${w}'h${BigInt(v).toString(16)}`;
const decl = (n) => `logic ${n.width === 1 ? '' : `[${n.width - 1}:0] `}${n.name};`;

/** The stimulus: [{reset, values: {net: value}}]. */
function stimulus(design, vectors, seed) {
  const nets = design.hardware.nets;
  const inputs = nets.filter((n) => n.input && n.name !== 'clk' && n.name !== 'reset');
  const rnd = xorshift(seed);
  const N = vectors ? vectors.length : 400;
  const steps = [];
  for (let k = 0; k < N; k++) {
    const values = {};
    for (const n of inputs) {
      let v = rnd();
      if (n.width < 32) v &= 2 ** n.width - 1;
      if (k % 5 === 0) v = [0, 2 ** Math.min(n.width, 32) - 1, 2 ** (Math.min(n.width, 32) - 1)][rnd() % 3] >>> 0;
      if (vectors) v = vectors[k][n.name];
      values[n.name] = n.width > 32 ? BigInt(v) : v;
    }
    steps.push({ reset: k < 3 || rnd() % 16 === 0 ? 1 : 0, values });
  }
  return { steps, inputs };
}

let serial = 0;
for (const { label, design, vectors } of skip ? [] : tinyDesigns()) {
  test(`one-component design ${label}: emitted RTL (Icarus, -Wall clean) equals the lowered netlist, ${vectors ? 'the given vectors' : 'random stimulus'}`, { skip }, (t) => {
    const dir = join(WORK, `d${serial++}`);
    mkdirSync(dir, { recursive: true });
    const emitted = emitSystemVerilog(design, LIBRARY);
    for (const f of emitted.files) writeFileSync(join(dir, f.name), f.text);
    const nets = design.hardware.nets;
    const outputs = nets.filter((n) => !n.input);
    const { steps, inputs } = stimulus(design, vectors, 0x9e3779b9 ^ label.length * 7919);

    const evL = new Evaluator(lower(design, LIBRARY));
    if (FROM_FILE.has(design.hardware.components[0].type)) {
      const rnd = xorshift(0x51ed270b);
      const [mem] = [...evL.memories.values()];
      const image = Array.from({ length: mem.size }, () => rnd() & (mem.width >= 32 ? 0xffffffff : 2 ** mem.width - 1)).map((w) => w >>> 0);
      image.forEach((w, i) => mem.set(i, w));
      writeFileSync(join(dir, 'program.hex'), `${image.map((w) => w.toString(16).padStart(Math.ceil(mem.width / 4), '0')).join('\n')}\n`);
    }

    const tb = [
      '// testbench written by test/hdl-emit-icarus-tiny.test.mjs',
      'module tb;',
      '  logic clk = 1\'b0;', '  logic reset = 1\'b0;',
      ...inputs.map((n) => `  ${decl(n)}`),
      `  ${emitted.top} dut (${['.clk(clk)', '.reset(reset)', ...inputs.map((n) => `.${n.name}(${n.name})`)].join(', ')});`,
      `  task show(input string tag);`,
      `    $display("%s ${outputs.map(() => '%h').join(' ')}", tag, ${outputs.map((n) => `dut.${n.name}`).join(', ')});`,
      '  endtask',
      '  initial begin',
      ...steps.flatMap((s) => [
        `    reset = 1'b${s.reset}; ${inputs.map((n) => `${n.name} = ${lit(s.values[n.name], n.width)};`).join(' ')}`,
        '    #1 show("A");', '    clk = 1\'b1; #1 show("B");', '    clk = 1\'b0; #1;',
      ]),
      '    $finish;', '  end', 'endmodule',
    ].join('\n');
    writeFileSync(join(dir, 'tb.sv'), `${tb}\n`);
    const files = [...emitted.files.map((f) => f.name), 'tb.sv'];
    const c = spawnSync(iverilog.exe, ['-g2012', '-Wall', '-s', 'tb', '-o', 'sim.vvp', ...files], { cwd: dir, env: iverilog.env, encoding: 'utf8' });
    const messages = `${c.stdout}${c.stderr}`.split(/\r?\n/).filter(Boolean);
    assert.equal(c.status, 0, messages.join('\n'));
    assert.deepEqual(messages, [], '-Wall messages for the emitted files are a failure');
    const r = spawnSync(vvp.exe, ['sim.vvp'], { cwd: dir, env: vvp.env, encoding: 'utf8', maxBuffer: 1 << 28 });
    assert.equal(r.status, 0, (r.stderr || r.stdout).slice(0, 500));
    const lines = r.stdout.split(/\r?\n/).filter((l) => /^[AB] /.test(l));
    assert.equal(lines.length, steps.length * 2, 'two sample lines per step');

    let values = 0;
    // a register that nothing has loaded yet (before the first reset edge) is x in the emitted RTL and 0 in the evaluator
    const unloaded = ['register', 'divider'].includes(design.hardware.components[0].type); // the divider's registers too (its y is a function of them)
    const same = (line, where) => {
      if (unloaded && where === 'step 0') return;
      const cells = line.slice(2).split(' ');
      outputs.forEach((n, k) => {
        if (/[xz]/i.test(cells[k])) assert.fail(`${where}: ${n.name} is ${cells[k]} in the Icarus simulation`);
        values++;
        assert.equal(BigInt(`0x${cells[k]}`), BigInt(evL.read(n.name)), `${where}: ${n.name}`);
      });
    };
    steps.forEach((s, k) => {
      evL.poke('clk', 0); evL.poke('reset', s.reset);
      for (const n of inputs) evL.poke(n.name, s.values[n.name]);
      evL.settle();
      same(lines[2 * k], `step ${k}`);
      evL.clock();
      same(lines[2 * k + 1], `step ${k} after the edge`);
    });
    t.diagnostic(`${steps.length} steps, ${values} output values compared`);
  });
}

test('Icarus version used', { skip }, (t) => {
  t.diagnostic(spawnSync(iverilog.exe, ['-V'], { env: iverilog.env, encoding: 'utf8' }).stdout.split(/\r?\n/)[0]);
});
