// hdl-yosys-wasm.test.mjs -- optional: the own WebAssembly build of Yosys (tools/yosys-wasm/, DS-5 step 0, decision E1)
// elaborates the emitted Chapter 6 design with the script of test/hdl-emit-yosys.test.mjs
//   read_verilog -sv <files>; hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// under Node's WASI (tools/yosys-wasm/run.mjs), and the evaluator runs its netlist beside the lowered netlist on every program
// of test/hdl-lower-single.test.mjs: all 45 nets equal in every cycle. Also: a syntax error gives a non-zero exit status and a
// message naming the file and line. Skipped, saying why, unless YOSYS_WASM names the built yosys.wasm. It shows that this
// build elaborates the emitted RTL as the lowered netlist behaves on those stimuli; not the verification record of spec §15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { Evaluator } from '../src/hdl/evaluator.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { setFlagsFromString } from 'node:v8';
import { WasiHost } from '../src/hdl/pack/wasi.js';
import { DESIGN, programs, lockstepCh06 } from './hdl-emit-helpers.mjs';

setFlagsFromString('--experimental-wasm-exnref'); // this process compiles the module itself in the wasi.js test

const WASM = process.env.YOSYS_WASM;
const RUNNER = fileURLToPath(new URL('../tools/yosys-wasm/run.mjs', import.meta.url));
const skip = WASM && existsSync(WASM) ? false : 'YOSYS_WASM does not name a built yosys.wasm (tools/yosys-wasm/build.sh)';
const WORK = skip ? null : mkdtempSync(join(tmpdir(), 'mavilera-ywasm-'));
after(() => { if (WORK) rmSync(WORK, { recursive: true, force: true }); });

const run = (args, cwd) => {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, ['--experimental-wasm-exnref', '--no-warnings', RUNNER, WASM, cwd, ...args], { encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 28 });
  return { ...r, ms: performance.now() - t0 };
};

let serial = 0;
function elaborate(files, top) {
  const dir = join(WORK, `d${serial++}`);
  mkdirSync(dir, { recursive: true });
  for (const f of files) writeFileSync(join(dir, f.name), f.text);
  writeFileSync(join(dir, 'program.hex'), '00000013\n'.repeat(256));
  const names = files.map((f) => f.name);
  writeFileSync(join(dir, 'elab.ys'), `read_verilog -sv ${names.join(' ')}\nhierarchy -check -top ${top}\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json n.json\n`);
  const r = run(['-q', '-s', 'elab.ys'], dir);
  const out = { status: r.status, stdout: r.stdout, stderr: r.stderr, ms: r.ms, error: r.error };
  if (r.status === 0) out.json = JSON.parse(readFileSync(join(dir, 'n.json'), 'utf8'));
  return out;
}

const emitted = skip ? null : emitSystemVerilog(DESIGN, LIBRARY);
const full = skip ? null : elaborate(emitted.files, emitted.top);
const NETLIST = lower(DESIGN, LIBRARY);
const NETS = DESIGN.hardware.nets.map((n) => n.name);

test('the WebAssembly Yosys elaborates the emitted Chapter 6 design; the evaluator accepts the netlist', { skip }, (t) => {
  assert.equal(full.status, 0, `${full.error?.message ?? ''}\n${full.stderr}\n${full.stdout}`.slice(-2000));
  assert.equal(full.stderr, '', 'no warning');
  const ev = new Evaluator(full.json, emitted.top);
  assert.deepEqual(ev.warnings, []);
  assert.deepEqual([...ev.memories.keys()].sort(), ['u_dm.ram', 'u_imem.rom', 'u_rf.regs']);
  t.diagnostic(`yosys.wasm ${statSync(WASM).size} bytes; elaboration ${Math.round(full.ms)} ms (Node process, compile included); ${ev.info.combinationalCells} combinational cells`);
});

let totals = { programs: 0, cycles: 0 };
for (const p of skip ? [] : programs()) {
  test(`WebAssembly Yosys netlist and lowered netlist: all nets equal in every cycle, ${p.label}`, { skip }, () => {
    assert.equal(full.status, 0);
    totals.programs++; totals.cycles += lockstepCh06(full.json, emitted.top, p.prog, NETLIST);
  });
}

test('the DS-5 browser host (src/hdl/pack/wasi.js) under Node gives the same netlist, byte for byte, as Node\'s WASI', { skip }, async (t) => {
  assert.equal(full.status, 0);
  const files = Object.fromEntries(emitted.files.map((f) => [f.name, f.text]));
  files['program.hex'] = '00000013\n'.repeat(256);
  files['elab.ys'] = readFileSync(join(WORK, 'd0', 'elab.ys'), 'utf8');
  const host = new WasiHost({ args: ['yosys', '-q', '-s', 'elab.ys'], env: { HOME: '/' }, files });
  const mod = await WebAssembly.compile(readFileSync(WASM));
  const t0 = performance.now();
  const code = host.start(await WebAssembly.instantiate(mod, host.imports()));
  t.diagnostic(`elaboration under wasi.js ${Math.round(performance.now() - t0)} ms (compile apart)`);
  assert.equal(code, 0, host.stderr);
  assert.equal(host.stderr, '');
  assert.equal(new TextDecoder().decode(host.readFile('n.json')), readFileSync(join(WORK, 'd0', 'n.json'), 'utf8'));
});

test('summary', { skip }, (t) => {
  assert.ok(totals.programs >= 5);
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles, ${NETS.length} nets per cycle`);
});

test('a syntax error: non-zero exit status, message with the file name and line', { skip }, () => {
  const r = elaborate([{ name: 'bad.sv', text: 'module bad(input a, output y);\n  assign y = a +;\nendmodule\n' }], 'bad');
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /bad\.sv:2/);
});
