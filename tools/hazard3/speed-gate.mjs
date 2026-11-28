// speed-gate.mjs -- the DS-7 speed gate (HDL Design Studio roadmap §9.9, step 0; decision F4: at least 5,000 cycles/s in Chrome on the
// author's laptop): Hazard3 v1.1.1 (the files of tools/hazard3/fetch.mjs, checked against pins.json) configured RV32IM in gate_soc.v,
// elaborated by the own Yosys build with the importer's script (opt after memory_collect, src/hdl/pack/yosys.js) in two forms: every
// public name kept (the Imported RTL panel's default) and none kept (a module that names its signals keeps a few more); then run on the
// evaluator with a program of the RISC-V module's assembler (RV32IM: stores, loads, mul, div, branches), whose two results must appear
// at the output address, again and again. First under Node, then in Chrome and Edge: Yosys in the pack's module Worker (development
// build by URL), the evaluator in a module Worker (gate-worker.js); the browser's netlist must equal Node's byte for byte.
//
//   node tools/hazard3/speed-gate.mjs <hazard3 folder> --yosys <yosys.wasm> [--cycles 100000] [--browser chrome|edge|none]
//
// Development only. Times are of this computer, one run each unless repeated; a run is not evidence of hardware operation.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { setFlagsFromString } from 'node:v8';
import { fileURLToPath } from 'node:url';
import { WasiHost } from '../../src/hdl/pack/wasi.js';
import { elaborationScript } from '../../src/hdl/pack/yosys.js';
import { assemble } from '../../src/asm/assembler.js';
import { runGate } from './gate-run.js';
import { launch } from '../browser.mjs';
import { startServer } from '../serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const H3 = argv[0] && !argv[0].startsWith('--') ? resolve(argv[0]) : null;
const WASM = opt('--yosys') ? resolve(opt('--yosys')) : null;
const CYCLES = Number(opt('--cycles', '100000'));
const BROWSERS = opt('--browser') === 'none' ? [] : opt('--browser') ? [opt('--browser')] : ['chrome', 'edge'];
if (!H3 || !WASM || !existsSync(WASM)) { console.error('usage: node tools/hazard3/speed-gate.mjs <hazard3 folder> --yosys <yosys.wasm> [--cycles N] [--browser chrome|edge|none]'); process.exit(2); }

// the pinned files, flat (the pack's file names have no folders; includes resolve beside the including file)
const pins = JSON.parse(readFileSync(join(HERE, 'pins.json'), 'utf8'));
const SOURCES = {}; const DATA = {};
for (const f of pins.files) {
  const b = readFileSync(join(H3, f.path));
  if (createHash('sha256').update(b).digest('hex') !== f.sha256) throw new Error(`${f.path}: not the pinned file`);
  if (f.path.endsWith('.v')) SOURCES[basename(f.path)] = b.toString('utf8');
  else if (f.path.endsWith('.vh')) DATA[basename(f.path)] = b.toString('utf8');
}
SOURCES['gate_soc.v'] = readFileSync(join(HERE, 'gate_soc.v'), 'utf8');

// the program: fill 64 words with i*i, sum them, divide by 64; both results to the output address; again
const PROGRAM = `
start:  li   s0, 0x400
        li   t1, 64
        li   t0, 0
fill:   slli t2, t0, 2
        add  t2, t2, s0
        mul  t3, t0, t0
        sw   t3, 0(t2)
        addi t0, t0, 1
        blt  t0, t1, fill
        li   t0, 0
        li   a0, 0
sum:    slli t2, t0, 2
        add  t2, t2, s0
        lw   t3, 0(t2)
        add  a0, a0, t3
        addi t0, t0, 1
        blt  t0, t1, sum
        div  a1, a0, t1
        li   t4, 0x80000000
        sw   a0, 0(t4)
        sw   a1, 4(t4)
        j    start
`;
const EXPECT = [85344, 1333];
const prog = assemble([{ name: 'gate.s', text: PROGRAM }], { profile: 'rv32im' });
if (!prog.ok || prog.profileErrors?.length) { console.error(JSON.stringify(prog.errors ?? prog.profileErrors)); process.exit(1); }
const bytes = new Uint8Array(4096);
for (const s of prog.segments) bytes.set(s.bytes, s.address);
const WORDS = Array.from({ length: 1024 }, (_, i) => (bytes[4 * i] | (bytes[4 * i + 1] << 8) | (bytes[4 * i + 2] << 16) | (bytes[4 * i + 3] << 24)) >>> 0);
const resultsOk = (outs) => outs.length >= 2 && outs.every((v, i) => v === EXPECT[i % 2]);

setFlagsFromString('--experimental-wasm-exnref');
const core = await WebAssembly.compile(readFileSync(WASM));
function elaborateNode(keep) {
  const script = elaborationScript(Object.keys(SOURCES), 'gate_soc', { opt: true, keep });
  const host = new WasiHost({ args: ['yosys', '-q', '-s', 'elab.ys'], env: { HOME: '/' }, files: { ...DATA, ...SOURCES, 'elab.ys': script } });
  const t = performance.now();
  return WebAssembly.instantiate(core, host.imports()).then((inst) => {
    const code = host.start(inst);
    if (code !== 0) throw new Error(`Yosys exit ${code}: ${host.stderr.slice(-1500)}`);
    return { json: new TextDecoder().decode(host.readFile('netlist.json')), ms: performance.now() - t };
  });
}

const FORMS = [{ label: 'every public name kept', keep: 'public' }, { label: 'none kept', keep: [] }];
let failed = 0;
const say = (ok, label, detail) => { if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label} — ${detail}`); };
console.log(`Hazard3 ${pins.tag} (${pins.commit.slice(0, 7)}), RV32IM, gate_soc; ${CYCLES} cycles; program ${prog.segments.reduce((n, s) => n + s.bytes.length, 0)} bytes`);
console.log('node');
for (const f of FORMS) {
  const e = await elaborateNode(f.keep);
  f.ref = JSON.stringify(JSON.parse(e.json));
  const net = JSON.parse(e.json);
  const r = runGate(net, WORDS, CYCLES);
  f.node = r;
  say(resultsOk(r.outputs) && r.perSecond >= 5000, `${f.label}`, `elaboration ${Math.round(e.ms)} ms, ${Object.keys(net.modules.gate_soc.cells).length} cells; ${r.perSecond} cycles/s (${Math.round(r.ms)} ms); ${r.outputs.length} results, ${resultsOk(r.outputs) ? 'all as expected' : `NOT as expected: ${r.outputs.slice(0, 4).join(', ')}`}`);
}

for (const name of BROWSERS) {
  const { server, url } = await startServer({ port: 0, yosysWasm: dirname(WASM) });
  const b = await launch(name);
  if (!b) { console.log(`${name}: not installed, skipped`); server.close(); continue; }
  console.log(`${name} (${b.version})`);
  try {
    const p = await b.newPage({ width: 1024, height: 768 });
    await p.goto(`${url}tools/hazard3/`);
    for (const f of FORMS) {
      const r = JSON.parse(await p.eval(`(async () => {
        const { YosysPack } = await import('/src/hdl/pack/yosys.js');
        const y = window.__y ??= new YosysPack({ wasmUrl: '/yosys-wasm/${basename(WASM)}' });
        const e = await y.elaborate(${JSON.stringify(SOURCES)}, 'gate_soc', { data: ${JSON.stringify(DATA)}, opt: true, keep: ${JSON.stringify(f.keep)}, timeMs: 300000 });
        if (!e.ok) return JSON.stringify({ error: e.reason + ' ' + JSON.stringify(e.diagnostics ?? e.detail).slice(0, 600) });
        const w = new Worker('/tools/hazard3/gate-worker.js', { type: 'module' });
        const run = await new Promise((ok) => { w.onmessage = (m) => ok(m.data); w.onerror = (x) => ok({ error: x.message }); w.postMessage({ netlist: e.netlist, words: ${JSON.stringify(WORDS)}, cycles: ${CYCLES} }); });
        w.terminate();
        return JSON.stringify({ same: JSON.stringify(e.netlist), elabMs: e.ms, cells: e.cells, run });
      })()`));
      if (r.error || r.run?.error) { say(false, f.label, r.error ?? r.run.error); continue; }
      const same = r.same === f.ref;
      say(same && resultsOk(r.run.outputs) && r.run.perSecond >= 5000, f.label,
        `netlist ${same ? 'equal to Node\'s' : 'DIFFERS from Node\'s'}; elaboration ${Math.round(r.elabMs)} ms, ${r.cells} cells; Worker ${r.run.perSecond} cycles/s (${Math.round(r.run.ms)} ms, build ${Math.round(r.run.buildMs)} ms); ${r.run.outputs.length} results, ${resultsOk(r.run.outputs) ? 'all as expected' : 'NOT as expected'}`);
    }
    await p.close();
  } finally {
    await b.close();
    server.close();
  }
}
console.log(failed ? `${failed} check(s) below the gate or failed (5,000 cycles/s and the expected results)` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
