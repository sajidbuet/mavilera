// hdl-sources.test.mjs -- source-authoritative modules (HDL Design Studio DS-5 step 3; draft WS-F-157): the starting text of a component
// (emit-sv.js sourceTextFor), the form check of hardware.sources (design.js), the problems that stop a design with sources from running
// (sources.js: not compiled, port conflicts, a memory inside), the splice of a compiled module into the lowered netlist, and the emitter
// with sources. With the own WebAssembly build of Yosys (YOSYS_WASM, optional): the pipelined design with its forwarding units and its
// hazard unit made source-authoritative, their texts unchanged and compiled one by one, runs in lock-step with the pipelined model on every
// program of test/hdl-pipe-helpers.mjs pipePrograms (every signal of PIPE_SIGNALS in every cycle, retirement included), and a changed text
// changes the run. It says nothing about hardware and is not the verification record of spec section 15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { validateDesign, MAX_SOURCE_CHARS } from '../src/hdl/design.js';
import { emitSystemVerilog, sourceTextFor } from '../src/hdl/emit-sv.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { sourceModule, rememberCompiled, compiledFor, forgetCompiled, sourceProblems, portConflicts, sourceIds } from '../src/hdl/sources.js';
import { WasiHost } from '../src/hdl/pack/wasi.js';
import { elaborationScript } from '../src/hdl/pack/yosys.js';
import { PIPE, NET_PIPE, copy, pipePrograms, lockstep } from './hdl-pipe-helpers.mjs';

beforeEach(() => forgetCompiled());

const withSource = (design, id, text = sourceTextFor(design, LIBRARY, id)) => {
  const d = copy(design);
  d.hardware.sources = { ...(d.hardware.sources ?? {}), [id]: { text } };
  return d;
};

test('sourceTextFor: the generated module renamed <id>_rtl, this instance\'s parameter values as defaults, a header that says it is to be edited', () => {
  const t = sourceTextFor(PIPE, LIBRARY, 'hu_hazard');
  assert.match(t, /^module hu_hazard_rtl \(/m);
  assert.match(t, /The RTL of component hu_hazard of design riscv_pipe: it starts as the generated module/);
  assert.doesNotMatch(t, /do not edit by hand/);
  const reg = PIPE.hardware.components.find((c) => c.type === 'register' && (c.params?.width ?? 0) === 32);
  const r = sourceTextFor(PIPE, LIBRARY, reg.id);
  assert.match(r, new RegExp(`^module ${reg.id}_rtl #\\(`, 'm'));
  assert.match(r, /parameter int WIDTH = 32/);
  assert.throws(() => sourceTextFor(PIPE, LIBRARY, 'no_such'), /no SystemVerilog emitter/);
});

test('design.js: hardware.sources checked for form (an object, components the design has, {text}, at most MAX_SOURCE_CHARS)', () => {
  const codes = (d) => validateDesign(d, LIBRARY).filter((p) => p.severity === 'error').map((p) => p.code);
  assert.deepEqual(codes(withSource(PIPE, 'hu_hazard')), []);
  const d = copy(PIPE);
  d.hardware.sources = [];
  assert.deepEqual(codes(d), ['bad-sources']);
  d.hardware.sources = { nope: { text: '' } };
  assert.deepEqual(codes(d), ['unknown-component']);
  d.hardware.sources = { hu_hazard: { text: 1 } };
  assert.deepEqual(codes(d), ['bad-sources']);
  d.hardware.sources = { hu_hazard: { text: 'x'.repeat(MAX_SOURCE_CHARS + 1) } };
  assert.deepEqual(codes(d), ['source-too-long']);
});

test('a source that is not compiled stops the design from running (lower refuses it, naming the component); compiled, it runs', () => {
  const d = withSource(PIPE, 'hu_hazard');
  assert.deepEqual(sourceIds(d), ['hu_hazard']);
  assert.deepEqual(sourceProblems(d, LIBRARY).map((p) => [p.code, p.component]), [['source-not-compiled', 'hu_hazard']]);
  assert.throws(() => lower(d, LIBRARY), (e) => e.problems.some((p) => p.code === 'source-not-compiled'));
});

test('portConflicts: a missing port, a wrong direction or width, an extra port; clock and reset may stay or go', () => {
  const ports = [{ name: 'a', dir: 'in', width: 4 }, { name: 'y', dir: 'out', width: 1 }];
  const mod = (p) => ({ ports: p });
  assert.deepEqual(portConflicts(mod({ a: { direction: 'input', bits: [2, 3, 4, 5] }, y: { direction: 'output', bits: [6] }, clock: { direction: 'input', bits: [7] } }), ports, ['clock', 'reset']), []);
  const c = portConflicts(mod({ a: { direction: 'output', bits: [2, 3, 4, 5] }, z: { direction: 'input', bits: [6] } }), ports, ['clock']);
  assert.deepEqual(c.map((x) => x.port), ['a', 'y', 'z']);
  assert.deepEqual(portConflicts(mod({ a: { direction: 'input', bits: [2, 3] }, y: { direction: 'output', bits: [6] } }), ports).map((x) => x.message), ['has "a" 2 bits wide; the component\'s port is 4']);
});

test('splice: a hand-made compiled module for a 1-bit and-gate (an output driven by a cell, one passed through, one constant) runs as the generated one', () => {
  const design = { format: 'mavilera-design/2', hardware: { name: 't', clock: null, reset: null, tables: {},
    nets: [{ name: 'a', width: 1, input: true }, { name: 'b', width: 1, input: true }, { name: 'y', width: 1 }],
    components: [{ id: 'g', type: 'gate', params: { op: 'and', inputs: 2, width: 1 }, connect: { in0: 'a', in1: 'b', y: 'y' } }] } };
  if (validateDesign(design, LIBRARY).some((p) => p.severity === 'error')) {
    const ports = LIBRARY.gate.ports(design.hardware.components[0].params).map((p) => p.name).join(', ');
    assert.fail(`the test's gate design is not valid (ports: ${ports}): ${JSON.stringify(validateDesign(design, LIBRARY))}`);
  }
  const d = withSource(design, 'g', 'module g_rtl(input logic in0, input logic in1, output logic y); assign y = in0 & in1; endmodule\n');
  const top = sourceModule('g');
  rememberCompiled(top, d.hardware.sources.g.text, { modules: { [top]: {
    ports: { in0: { direction: 'input', bits: [2] }, in1: { direction: 'input', bits: [3] }, y: { direction: 'output', bits: [4] } },
    cells: { $and: { type: '$and', parameters: { A_SIGNED: '0', B_SIGNED: '0', A_WIDTH: '00000000000000000000000000000001', B_WIDTH: 1, Y_WIDTH: 1 },
      port_directions: { A: 'input', B: 'input', Y: 'output' }, connections: { A: [2], B: [3], Y: [4] } } } } } });
  const ev = new Evaluator(lower(d, LIBRARY));
  for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]]) { ev.poke('a', a); ev.poke('b', b); ev.settle(); assert.equal(ev.read('y'), a & b); }
  // the same with the output passed through from an input (a buffer is added) and a constant
  rememberCompiled(top, d.hardware.sources.g.text, { modules: { [top]: {
    ports: { in0: { direction: 'input', bits: [2] }, in1: { direction: 'input', bits: [3] }, y: { direction: 'output', bits: [2] } }, cells: {} } } });
  const ev2 = new Evaluator(lower(d, LIBRARY));
  for (const a of [0, 1]) { ev2.poke('a', a); ev2.poke('b', 0); ev2.settle(); assert.equal(ev2.read('y'), a); }
  rememberCompiled(top, d.hardware.sources.g.text, { modules: { [top]: {
    ports: { in0: { direction: 'input', bits: [2] }, in1: { direction: 'input', bits: [3] }, y: { direction: 'output', bits: ['1'] } }, cells: {} } } });
  const ev3 = new Evaluator(lower(d, LIBRARY)); ev3.settle();
  assert.equal(ev3.read('y'), 1);
  // a memory that is written is refused; a read-only one (a ROM Yosys makes of a case of constants) is accepted
  const withMem = (wr) => ({ modules: { [top]: { ports: { in0: { direction: 'input', bits: [2] }, in1: { direction: 'input', bits: [3] }, y: { direction: 'output', bits: [4] } },
    cells: { m: { type: '$mem_v2', parameters: { WR_PORTS: wr }, connections: {} } } } } });
  rememberCompiled(top, d.hardware.sources.g.text, withMem('00000000000000000000000000000001'));
  assert.deepEqual(sourceProblems(d, LIBRARY).map((p) => p.code), ['source-memory']);
  rememberCompiled(top, d.hardware.sources.g.text, withMem('00000000000000000000000000000000'));
  assert.deepEqual(sourceProblems(d, LIBRARY).map((p) => p.code), []);
});

test('emitSystemVerilog with a source: the component\'s module is its text, instanced without parameters; the list marks it', () => {
  const text = sourceTextFor(PIPE, LIBRARY, 'hu_hazard');
  const e = emitSystemVerilog(withSource(PIPE, 'hu_hazard', text), LIBRARY);
  const m = e.modules.find((x) => x.name === 'hu_hazard_rtl');
  assert.deepEqual([m.file, m.components, m.source], ['hu_hazard_rtl.sv', ['hu_hazard'], true]);
  assert.equal(e.files.find((f) => f.name === 'hu_hazard_rtl.sv').text, text);
  assert.match(e.files.at(-1).text, /^ {2}hu_hazard_rtl u_hu_hazard \($/m);
  assert.ok(!e.modules.some((x) => x.components.includes('hu_hazard') && !x.source), 'the generated module no longer serves it');
});

// --- with the own WebAssembly build of Yosys ----------------------------------------------------------------------------------------

const WASM = process.env.YOSYS_WASM;
const skip = WASM && existsSync(WASM) ? false : 'YOSYS_WASM does not name a built yosys.wasm (tools/yosys-wasm/build.sh)';
let core = null;
async function compile(top, text) {
  setFlagsFromString('--experimental-wasm-exnref');
  core ??= await WebAssembly.compile(readFileSync(WASM));
  const host = new WasiHost({ args: ['yosys', '-q', '-s', 'elab.ys'], env: { HOME: '/' }, files: { [`${top}.sv`]: text, 'elab.ys': elaborationScript([`${top}.sv`], top) } });
  const code = host.start(await WebAssembly.instantiate(core, host.imports()));
  assert.equal(code, 0, host.stderr);
  const netlist = JSON.parse(new TextDecoder().decode(host.readFile('netlist.json')));
  rememberCompiled(top, text, netlist);
  return netlist;
}
const UNITS = ['hu_fwd_a', 'hu_fwd_b', 'hu_hazard'];

test('pipelined design, its forwarding and hazard units as their own unchanged RTL compiled by Yosys: lock-step with the model on every program', { skip }, async (t) => {
  let d = PIPE;
  for (const id of UNITS) d = withSource(d, id);
  for (const id of UNITS) await compile(sourceModule(id), d.hardware.sources[id].text);
  assert.deepEqual(sourceProblems(d, LIBRARY), []);
  const netlist = lower(d, LIBRARY);
  assert.notDeepEqual(netlist, NET_PIPE, 'the cells are the compiled ones');
  let cycles = 0; let n = 0;
  for (const p of pipePrograms()) { cycles += lockstep(netlist, p.prog).cycles; n++; }
  t.diagnostic(`${n} programs, ${cycles} cycles`);
  assert.ok(n >= 10);
});

test('the exit exercise rtl-load-use: not checkable until compiled; its RTL (rs1 only) fails Check design; the correct RTL passes; rs2 only and the AND fail', { skip }, async (t) => {
  const { checkExerciseDesign } = await import('../src/arch/riscv/design-check.js');
  const { parseExercise } = await import('../src/core/exercise.js');
  const file = JSON.parse(readFileSync(new URL('../content/designs/exercises/rtl-load-use.json', import.meta.url), 'utf8'));
  const ex = parseExercise(file);
  assert.deepEqual(Object.keys(ex.design.sources), ['g_lu_any']);
  const start = withSource(PIPE, 'g_lu_any', ex.design.sources.g_lu_any.text);
  const top = sourceModule('g_lu_any');
  const before = checkExerciseDesign(start, ex);
  assert.equal(before.checkable, false, 'not compiled yet');
  const verdict = async (body) => {
    const text = ex.design.sources.g_lu_any.text.replace('  assign y = in0;', `  assign y = ${body};`);
    const d = withSource(PIPE, 'g_lu_any', text);
    await compile(top, text);
    const r = checkExerciseDesign(d, ex);
    assert.equal(r.checkable, true, r.reason);
    return r.programs.map((p) => p.pass);
  };
  const faulty = await verdict('in0');
  assert.deepEqual(faulty, [false, true], 'the RTL as given: the second-operand program fails, the first-operand one passes');
  assert.deepEqual(await verdict('in0 | in1'), [true, true], 'the correct RTL passes');
  assert.deepEqual(await verdict('in1'), [true, false], 'rs2 only: the first-operand program fails');
  assert.deepEqual(await verdict('in0 & in1'), [false, false], 'both at once: both fail');
  // a stall after every load is slower but gives the same results: Check design compares the results of the instructions, not cycles
  t.diagnostic(`a stall after every load (y = 1): ${JSON.stringify(await verdict("1'b1"))}`);
});

// every shipped design (single-cycle, multicycle, pipelined, with M, RV32IM, SAP-1) with each of its table decoders as its own unchanged RTL,
// compiled one by one, against the same design generated: every design net in each of 300 cycles from seeded memories
const ALL = async () => {
  const { fileURLToPath: f2p, pathToFileURL: p2f } = await import('node:url');
  const root = f2p(new URL('..', import.meta.url));
  const base = p2f(`${root}${root.endsWith('/') || root.endsWith('\\') ? '' : '/'}`);
  const saved = globalThis.fetch;
  globalThis.fetch = async (u) => { const t = readFileSync(f2p(u), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(t) }; };
  try {
    const { descriptor } = await import('../src/arch/riscv/index.js');
    const { createKit: rk } = await import('../src/arch/riscv/design-kit.js');
    const { createKit: sk } = await import('../src/arch/sap-1/design-kit.js');
    const out = [];
    for (const f of descriptor.designs.files) out.push([f.id, await (await rk(base, f.id)).shipped()]);
    out.push(['sap1', await (await sk(base)).shipped()]);
    return out;
  } finally { globalThis.fetch = saved; }
};
test('every shipped design with all its table decoders as their own unchanged RTL runs in lock-step with the generated design (300 cycles, every net)', { skip }, async (t) => {
  const seeded = (seed) => { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; };
  const done = [];
  for (const [id, design] of await ALL()) {
    const ids = design.hardware.components.filter((c) => c.type === 'table_decoder').map((c) => c.id);
    assert.ok(ids.length > 0, `${id}: has table decoders`);
    let d = design;
    for (const c of ids) d = withSource(d, c);
    for (const c of ids) await compile(sourceModule(c), d.hardware.sources[c].text);
    assert.deepEqual(sourceProblems(d, LIBRARY), [], id);
    const evS = new Evaluator(lower(d, LIBRARY)); const evG = new Evaluator(lower(design, LIBRARY));
    const rnd = seeded(id.length * 104729 + 3);
    const regFiles = new Set(design.hardware.components.filter((c) => c.type === 'register_file').map((c) => c.id));
    for (const [name, mG] of evG.memories) {
      const mS = evS.memories.get(name);
      for (let i = 0; i < mG.size; i++) { const v = mG.width > 32 || (i === 0 && regFiles.has(name)) ? 0 : rnd() % 2 ** Math.min(mG.width, 32); mG.set(i, v); mS.set(i, v); }
    }
    const reset = design.hardware.reset;
    for (const ev of [evS, evG]) { if (reset) ev.poke(reset, 1); ev.settle(); ev.clock(); ev.clock(); if (reset) ev.poke(reset, 0); ev.settle(); }
    const nets = design.hardware.nets.map((n) => n.name);
    for (let c = 0; c < 300; c++) {
      for (const n of nets) { const a = evS.read(n); const b = evG.read(n); if (a !== b) assert.fail(`${id}: cycle ${c}: net ${n}: RTL ${a} vs generated ${b}`); }
      evS.clock(); evG.clock();
    }
    done.push(`${id} (${ids.length})`);
  }
  t.diagnostic(done.join(', '));
});

test('a changed text changes the run: the hazard unit\'s RTL with every output 0 is not in lock-step on the load-use program', { skip }, async () => {
  const text = sourceTextFor(PIPE, LIBRARY, 'hu_hazard');
  const outs = PIPE.hardware.components.find((c) => c.id === 'hu_hazard').params.outputs;
  const body = outs.map((o) => `  assign ${o.name} = ${o.width}'b0;`).join('\n');
  const changed = text.replace(/ {2}always_comb begin\n[\s\S]*?\n {2}end\n/, `${body}\n`);
  assert.doesNotMatch(changed, /always_comb/, 'the case statement is gone');
  const d = withSource(PIPE, 'hu_hazard', changed);
  await compile(sourceModule('hu_hazard'), changed);
  const netlist = lower(d, LIBRARY);
  const loaduse = pipePrograms().find((p) => /loaduse|load-use|load_use/i.test(p.label));
  assert.ok(loaduse, 'a load-use program');
  assert.throws(() => lockstep(netlist, loaduse.prog), assert.AssertionError);
  assert.ok(compiledFor(sourceModule('hu_hazard'), changed));
});
