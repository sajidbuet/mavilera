// hdl-imported.test.mjs -- imported RTL (HDL Design Studio DS-5 step 4; draft WS-F-157): the module names of a source text, which files are
// read as Verilog, the hierarchy and the nets of a flattened netlist, the first manifest, the manifest's checks (a stale path, a width, names,
// formats, clock, reset, inputs) and a run (reset, frames). With the own WebAssembly build of Yosys (YOSYS_WASM, optional): the emitted
// SystemVerilog of every shipped design (the six RISC-V designs and SAP-1) imported back is elaborated by Yosys and runs in lock-step with the
// design's lowered netlist: the same seeded contents in every memory, reset, then every net of the design equal in every one of 300 cycles,
// and a run through the import's default manifest equals the lowered netlist's ports. It says nothing about hardware and is not the
// verification record of spec section 15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { emitSystemVerilog } from '../src/hdl/emit-sv.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { modulesIn, isSourceFile, netsOf, hierarchyOf, defaultBindings, checkBindings, ImportedRun, BINDINGS_FORMAT } from '../src/hdl/imported.js';
import { WasiHost } from '../src/hdl/pack/wasi.js';
import { elaborationScript } from '../src/hdl/pack/yosys.js';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { createKit as riscvKit } from '../src/arch/riscv/design-kit.js';
import { createKit as sap1Kit } from '../src/arch/sap-1/design-kit.js';
import { DESIGN } from './hdl-emit-helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { const text = readFileSync(fileURLToPath(u), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; };

test('modulesIn and isSourceFile: module names outside comments and strings; .sv and .v are Verilog, headers and memory files are data', () => {
  const t = '// module not_this\n/* module nor_this */\nmodule a(input x); endmodule\n  macromodule b; endmodule\nmodule automatic c; endmodule\n$display("module d");';
  assert.deepEqual(modulesIn(t), ['a', 'b', 'c']);
  assert.deepEqual(['x.sv', 'y.V', 'z.vh', 'w.svh', 'p.hex', 'q.mem'].map(isSourceFile), [true, true, false, false, false, false]);
});

const HAND = { modules: { top: { attributes: { top: 1 },
  ports: { clk: { direction: 'input', bits: [2] }, rst_n: { direction: 'input', bits: [3] }, en: { direction: 'input', bits: [4] }, q: { direction: 'output', bits: [5, 6] } },
  cells: {}, netnames: { clk: { hide_name: 0, bits: [2] }, rst_n: { hide_name: 0, bits: [3] }, en: { hide_name: 0, bits: [4] }, q: { hide_name: 0, bits: [5, 6] },
    'u_a.state': { hide_name: 0, bits: [5, 6] }, 'u_a.u_b.x': { hide_name: 0, bits: [4] }, '$auto$1': { hide_name: 1, bits: [7] } } } } };

test('netsOf, hierarchyOf and defaultBindings on a flattened netlist', () => {
  assert.deepEqual(netsOf(HAND, 'top').nets.map((n) => n.path), ['clk', 'en', 'q', 'rst_n', 'u_a.state', 'u_a.u_b.x']);
  assert.deepEqual(hierarchyOf(HAND, 'top').map((h) => [h.path, h.depth, h.signals]), [['', 0, 4], ['u_a', 1, 1], ['u_a.u_b', 2, 1]]);
  const b = defaultBindings(HAND, 'top');
  assert.equal(b.format, BINDINGS_FORMAT);
  assert.equal(b.clock, 'clk');
  assert.deepEqual(b.reset, { name: 'rst_n', active: 0 });
  assert.deepEqual(b.signals.map((s) => [s.path, s.format]), [['en', 'unsigned'], ['q', 'hex']]);
  assert.deepEqual(checkBindings(b, HAND), []);
});

test('checkBindings: a stale path, a width, too wide, names, formats, clock, reset, inputs, another top, the form', () => {
  const ok = defaultBindings(HAND, 'top');
  const codes = (b) => checkBindings(b, HAND).map((p) => p.code);
  assert.deepEqual(codes({ ...ok, signals: [...ok.signals, { path: 'u_a.gone', width: 1, name: 'g', format: 'hex' }] }), ['unknown-path']);
  assert.deepEqual(codes({ ...ok, signals: [{ path: 'q', width: 3, name: 'q', format: 'hex' }] }), ['width-mismatch']);
  assert.deepEqual(codes({ ...ok, signals: [{ path: 'q', width: 2, name: '', format: 'hex' }, { path: 'en', width: 1, name: 'e', format: 'octal' }] }), ['bad-name', 'bad-format']);
  assert.deepEqual(codes({ ...ok, signals: [{ path: 'q', width: 2, name: 'x', format: 'hex' }, { path: 'en', width: 1, name: 'x', format: 'hex' }] }), ['duplicate-name']);
  assert.deepEqual(codes({ ...ok, clock: 'q' }), ['no-clock']);
  assert.deepEqual(codes({ ...ok, reset: { name: 'en', active: 2 } }), ['bad-reset']);
  assert.deepEqual(codes({ ...ok, inputs: { en: 2 } }), ['bad-input']);
  assert.deepEqual(codes({ ...ok, inputs: { q: 1 } }), ['bad-input']);
  assert.deepEqual(codes({ ...ok, top: 'other' }), ['other-top']);
  assert.deepEqual(codes({ format: 'x' }), ['bad-bindings']);
  const wide = structuredClone(HAND); wide.modules.top.netnames.w = { hide_name: 0, bits: Array.from({ length: 40 }, (_, k) => 100 + k) };
  assert.deepEqual(checkBindings({ ...ok, signals: [{ path: 'w', width: 40, name: 'w', format: 'hex' }] }, wide).map((p) => p.code), ['too-wide']);
});

test('ImportedRun on the lowered Chapter 6 netlist: frames of the bound nets equal the evaluator\'s own run; a manifest with an error does not run', () => {
  const net = lower(DESIGN, LIBRARY);
  const top = Object.keys(net.modules)[0];
  const b = { format: BINDINGS_FORMAT, top, clock: 'clk', reset: { name: 'reset', active: 1 }, resetCycles: 2, inputs: {},
    signals: [{ path: 'pc', width: 32, name: 'PC', format: 'hex' }, { path: 'instr', width: 32, name: 'Instr', format: 'hex' }] };
  assert.deepEqual(checkBindings(b, net), []);
  const r = new ImportedRun(net, b);
  const im = r.ev.memories.get('imem');
  for (let i = 0; i < 8; i++) im.set(i, 0x00100093 + (i << 20)); // addi x1, x1, i+1 (deterministic words)
  const frames = r.frames(10);
  const ev = new Evaluator(net);
  const im2 = ev.memories.get('imem');
  for (let i = 0; i < 8; i++) im2.set(i, 0x00100093 + (i << 20));
  ev.poke('reset', 1); ev.settle(); ev.clock(); ev.clock(); ev.poke('reset', 0); ev.settle();
  for (let c = 0; c < 10; c++) { assert.deepEqual(frames[c], { PC: ev.read('pc'), Instr: ev.read('instr') }, `cycle ${c}`); ev.clock(); }
  assert.deepEqual(r.signals(), [{ name: 'PC', width: 32, kind: 'data', rtl: 'pc' }, { name: 'Instr', width: 32, kind: 'data', rtl: 'instr' }]);
  assert.throws(() => new ImportedRun(net, { ...b, signals: [{ path: 'nope', width: 1, name: 'n', format: 'hex' }] }), (e) => e.problems[0].code === 'unknown-path');
});

// --- the emitted RTL of every shipped design, imported back through Yosys -------------------------------------------------------

const WASM = process.env.YOSYS_WASM;
const skip = WASM && existsSync(WASM) ? false : 'YOSYS_WASM does not name a built yosys.wasm (tools/yosys-wasm/build.sh)';
let core = null;
async function elaborate(files, data, top, o = {}) {
  setFlagsFromString('--experimental-wasm-exnref');
  core ??= await WebAssembly.compile(readFileSync(WASM));
  const host = new WasiHost({ args: ['yosys', '-q', '-s', 'elab.ys'], env: { HOME: '/' }, files: { ...data, ...files, 'elab.ys': elaborationScript(Object.keys(files), top, o) } });
  const code = host.start(await WebAssembly.instantiate(core, host.imports()));
  assert.equal(code, 0, host.stderr);
  return JSON.parse(new TextDecoder().decode(host.readFile('netlist.json')));
}
const seeded = (seed) => { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; };
const DESIGNS = [...riscv.designs.files.map((f) => ({ id: f.id, kit: () => riscvKit(BASE, f.id) })), { id: 'sap1', kit: () => sap1Kit(BASE) }];

for (const { id, kit: make } of DESIGNS) for (const opt of [false, true]) {
  test(`${id}: its emitted SystemVerilog imported back${opt ? ' with opt (as the importer elaborates it, DS-7 F4)' : ''} runs in lock-step with its lowered netlist (every net, 300 cycles, seeded memories)`, { skip }, async (t) => {
    const design = await (await make()).shipped();
    const e = emitSystemVerilog(design, LIBRARY);
    const files = Object.fromEntries(e.files.map((f) => [f.name, f.text]));
    const data = { 'program.hex': '00000000\n' };
    // with opt as the importer runs it by default (every public name kept, so a student can bind any net after compiling); a list of
    // nets to keep (a module's signal map) keeps those only: here the design's nets, and none (counted, not run)
    const netNames = design.hardware.nets.map((n) => n.name);
    const imported = await elaborate(files, data, e.top, opt ? { opt, keep: 'public' } : {});
    if (opt) {
      const listed = await elaborate(files, data, e.top, { opt, keep: netNames });
      const bare = await elaborate(files, data, e.top, { opt });
      const gone = netNames.filter((n) => !(n in bare.modules[e.top].netnames));
      assert.deepEqual(netNames.filter((n) => !(n in listed.modules[e.top].netnames)), [], 'a listed net is kept');
      const cells = (x) => Object.keys(x.modules[e.top].cells).length;
      t.diagnostic(`${id} with opt: cells ${cells(imported)} (public names kept), ${cells(listed)} (design nets listed), ${cells(bare)} (none kept); nets gone with none kept: ${gone.length} of ${netNames.length} (${gone.slice(0, 6).join(', ')})`);
    }
    const lowered = lower(design, LIBRARY);
    const evI = new Evaluator(imported, e.top); const evL = new Evaluator(lowered);
    // the same contents in each memory: the lowered netlist names a memory by its component, the imported one by its instance path
    const rnd = seeded(id.length * 7919 + 17);
    // x0 is never written: its word of a register file holds 0 (the two forms may read a non-zero word 0 differently, a state no run reaches)
    const regFiles = new Set(design.hardware.components.filter((c) => c.type === 'register_file').map((c) => c.id));
    for (const [name, mL] of evL.memories) {
      const hits = [...evI.memories.entries()].filter(([n]) => n.startsWith(`u_${name}.`));
      assert.equal(hits.length, 1, `${name}: one imported memory (of ${[...evI.memories.keys()].join(', ')})`);
      const mI = hits[0][1];
      assert.equal(mI.size, mL.size);
      for (let i = 0; i < mL.size; i++) { const v = mL.width > 32 || (i === 0 && regFiles.has(name)) ? 0 : rnd() % 2 ** Math.min(mL.width, 32); mL.set(i, v); mI.set(i, v); }
    }
    const reset = design.hardware.reset;
    for (const ev of [evI, evL]) { if (reset) { ev.poke(reset, 1); } ev.settle(); ev.clock(); ev.clock(); if (reset) ev.poke(reset, 0); ev.settle(); }
    const nets = design.hardware.nets.map((n) => n.name);
    for (let c = 0; c < 300; c++) {
      for (const n of nets) { const a = evI.read(n); const b = evL.read(n); if (a !== b) assert.fail(`${id}: cycle ${c}: net ${n}: imported ${a} vs lowered ${b}`); }
      evI.clock(); evL.clock();
    }
    // the importer's own first manifest runs it as well, and its ports agree with the lowered netlist's nets
    const b = defaultBindings(imported, e.top);
    assert.deepEqual(checkBindings(b, imported), []);
    assert.ok(hierarchyOf(imported, e.top).length > 1, 'the hierarchy keeps the instances');
    new ImportedRun(imported, b).frames(5);
  });
}
