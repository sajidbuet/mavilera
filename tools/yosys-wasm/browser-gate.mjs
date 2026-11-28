// browser-gate.mjs -- the Yosys pack in Chrome and Edge (HDL Design Studio DS-5 steps 0 and 2; decisions E1 and E2): the staged pack
// (tools/yosys-wasm/stage.mjs) served under /yosys-wasm/, driven through src/hdl/pack/yosys.js (the module Worker, the loader and the
// host), in a fresh browser profile:
//   - the first load downloads the core with progress, checks and caches it; the emitted Chapter 6 design elaborates to the netlist the
//     same core gives under Node, byte for byte, and that netlist runs in lock-step with the lowered netlist on every program of
//     test/hdl-yosys-wasm.test.mjs;
//   - a new page takes the core from the cache; with the server's /yosys-wasm/ gone (offline) the cached pack still elaborates;
//   - a pack whose core does not match its manifest (another origin, so another cache) is refused and nothing of it is cached;
//   - seeded faults: a syntax error with its file, line and column; a $display (a cell the evaluator does not accept) named at its line;
//     a missing module; the time limit (the Worker ended, the next run works) and cancel.
//
//   node tools/yosys-wasm/browser-gate.mjs <staged folder> [--browser chrome|edge]
//
// Development only. It shows that this build elaborates the emitted RTL in these browsers as the lowered netlist behaves on those
// stimuli; not the verification record of spec section 15.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { setFlagsFromString } from 'node:v8';
import { launch } from '../browser.mjs';
import { launchFirefox } from '../firefox-bidi.mjs';
import { startServer } from '../serve.mjs';
import { WasiHost } from '../../src/hdl/pack/wasi.js';
import { elaborationScript } from '../../src/hdl/pack/yosys.js';
import { LIBRARY } from '../../src/hdl/library.js';
import { lower } from '../../src/hdl/lower.js';
import { emitSystemVerilog } from '../../src/hdl/emit-sv.js';
import { DESIGN, programs, lockstepCh06 } from '../../test/hdl-emit-helpers.mjs';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const SITE = argv[0] && !argv[0].startsWith('--') ? resolve(argv[0]) : null;
if (!SITE) { console.error('usage: node tools/yosys-wasm/browser-gate.mjs <staged folder> [--browser chrome|edge]'); process.exit(2); }
const BROWSERS = opt('--browser') ? [opt('--browser')] : ['chrome', 'edge'];
const current = JSON.parse(readFileSync(join(SITE, 'current.json'), 'utf8'));
const manifestPath = join(SITE, current.manifest);
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const CORE = gunzipSync(readFileSync(join(manifestPath, '..', manifest.core.file)));

const emitted = emitSystemVerilog(DESIGN, LIBRARY);
const SOURCES = Object.fromEntries(emitted.files.map((f) => [f.name, f.text]));
const DATA = { 'program.hex': '00000013\n'.repeat(256) }; // the instruction memory's file (read by $readmemh at elaboration)

// the reference: the same core under Node, with the same script
setFlagsFromString('--experimental-wasm-exnref');
const host = new WasiHost({ args: ['yosys', '-q', '-s', 'elab.ys'], env: { HOME: '/' }, files: { ...DATA, ...SOURCES, 'elab.ys': elaborationScript(Object.keys(SOURCES), emitted.top) } });
const code = host.start(await WebAssembly.instantiate(await WebAssembly.compile(CORE), host.imports()));
if (code !== 0) { console.error(`Node reference failed (${code}):\n${host.stderr}`); process.exit(1); }
const REF = JSON.stringify(JSON.parse(new TextDecoder().decode(host.readFile('netlist.json'))));
const LOWERED = lower(DESIGN, LIBRARY);
const PROGRAMS = programs();
console.log(`pack ${manifest.version}: core ${manifest.core.bytes} bytes (${manifest.core.transferBytes} to download); ${PROGRAMS.length} programs`);

// a pack whose core does not match its manifest: the same files with one byte of the core changed
const BAD = mkdtempSync(join(tmpdir(), 'mavilera-ybad-'));
cpSync(SITE, BAD, { recursive: true });
{
  const p = join(BAD, current.manifest, '..', manifest.core.file);
  const gz = readFileSync(p);
  const { gzipSync } = await import('node:zlib');
  const core = gunzipSync(gz); core[core.length - 1] ^= 1;
  writeFileSync(p, gzipSync(core));
}

const J = JSON.stringify;
const setup = `(async () => { const { YosysPack } = await import('/src/hdl/pack/yosys.js');
  window.__y = new YosysPack({ base: new URL('/yosys-wasm/', location.href) }); window.__ev = []; return true; })()`;
const elaborate = (files, top, limits = {}) => `window.__y.elaborate(${J(files)}, ${J(top)}, ${J(files === SOURCES ? { ...limits, data: DATA } : limits)}).then((r) => JSON.stringify(r.ok ? { ...r, netlist: JSON.stringify(r.netlist) } : r))`;

let failed = 0;
for (const name of BROWSERS) {
  let { server, url } = await startServer({ port: 0, yosysWasm: SITE });
  const port = Number(new URL(url).port);
  // Firefox (DS-5 step 6) runs through tools/firefox-bidi.mjs, headless with a fresh profile, as pico2's Firefox checks do
  const b = name === 'firefox' ? await launchFirefox({ headless: true }) : await launch(name);
  if (!b) { console.log(`${name}: not installed, skipped`); server.close(); continue; }
  console.log(`${name} (${b.version})`);
  const check = async (label, fn) => {
    try { const r = await fn(); console.log(`  ok   ${label}${r ? ` — ${r}` : ''}`); } catch (e) { failed++; console.log(`  FAIL ${label} — ${e.message}`); }
  };
  try {
    let p = await b.newPage({ width: 1024, height: 768 });
    await p.goto(`${url}tools/yosys-wasm/`);
    await p.eval(setup);
    let first = null;
    await check('empty cache: probe offers the whole download; load downloads it with progress; elaboration equals the Node reference', async () => {
      const info = JSON.parse(await p.eval(`window.__y.probe().then((i) => JSON.stringify(i))`));
      if (info.core.cached || info.toDownload !== manifest.core.transferBytes) throw new Error(`probe: ${J(info)}`);
      const t = Date.now();
      await p.eval(`window.__y.load({ onProgress: (e) => window.__ev.push(e) }).then(() => true)`);
      const loadMs = Date.now() - t;
      const ev = await p.eval('window.__ev');
      if (ev[0].loaded !== 0 || !ev.at(-1).done || ev.at(-1).loaded !== manifest.core.transferBytes) throw new Error(`progress ${J(ev.slice(0, 2))} … ${J(ev.at(-1))}`);
      first = JSON.parse(await p.eval(elaborate(SOURCES, emitted.top)));
      if (!first.ok) throw new Error(`${first.reason}: ${J(first.diagnostics ?? first.detail).slice(0, 400)}`);
      if (first.netlist !== REF) throw new Error('the netlist differs from the Node reference');
      return `load (local server) ${loadMs} ms, ${ev.length} progress events; elaboration ${Math.round(first.ms)} ms, ${first.cells} cells, memory ${(first.memoryBytes / 1048576).toFixed(1)} MiB, ${first.warnings.length} warnings`;
    });
    await check('the browser\'s netlist runs in lock-step with the lowered netlist on every program', async () => {
      if (!first?.ok) throw new Error('no netlist');
      const json = JSON.parse(first.netlist);
      let cycles = 0;
      for (const prog of PROGRAMS) cycles += lockstepCh06(json, emitted.top, prog.prog, LOWERED);
      return `${PROGRAMS.length} programs, ${cycles} cycles`;
    });
    await check('seeded faults: a syntax error at its file, line and column; a $display named at its line; a missing module', async () => {
      const syn = JSON.parse(await p.eval(elaborate({ 'm.sv': 'module m(input logic a, output logic y);\n  assign y = a +;\nendmodule\n' }, 'm')));
      const d = syn.diagnostics?.[0];
      if (syn.reason !== 'errors' || d?.file !== 'm.sv' || d.line !== 2 || d.column !== 17) throw new Error(`syntax: ${J(syn)}`);
      const disp = JSON.parse(await p.eval(elaborate({ 'm.sv': 'module m(input logic clk, output logic y);\n  always_ff @(posedge clk) begin\n    $display("x");\n    y <= 1;\n  end\nendmodule\n' }, 'm')));
      const u = disp.diagnostics?.find((x) => x.code === 'unknown-cell');
      if (disp.reason !== 'unaccepted' || !u || u.file !== 'm.sv' || u.line !== 3 || !/\$print/.test(u.message)) throw new Error(`display: ${J(disp).slice(0, 500)}`);
      const miss = JSON.parse(await p.eval(elaborate({ 'm.sv': 'module m(input logic a, output logic y);\n  sub u(.a(a), .y(y));\nendmodule\n' }, 'm')));
      if (miss.reason !== 'errors' || !/Module `sub' referenced/.test(miss.diagnostics?.[0]?.message ?? '')) throw new Error(`missing: ${J(miss)}`);
      return `${d.message} (col ${d.column}); ${u.message}`;
    });
    await check('limits: over its time the Worker is ended and the next run works (core from the cache); cancel', async () => {
      const slow = JSON.parse(await p.eval(elaborate(SOURCES, emitted.top, { timeMs: 50 })));
      if (slow.reason !== 'time') throw new Error(`time: ${J(slow).slice(0, 200)}`);
      const again = JSON.parse(await p.eval(elaborate(SOURCES, emitted.top)));
      if (!again.ok || again.netlist !== REF) throw new Error(`after the time-out: ${again.reason}`);
      const c = JSON.parse(await p.eval(`(() => { const r = ${elaborate(SOURCES, emitted.top)}; setTimeout(() => window.__y.cancel(), 30); return r; })()`));
      if (c.reason !== 'cancelled') throw new Error(`cancel: ${J(c).slice(0, 200)}`);
      const cells = JSON.parse(await p.eval(elaborate(SOURCES, emitted.top, { maxCells: 10 })));
      if (cells.reason !== 'cells') throw new Error(`cells: ${cells.reason}`);
      return `time-out, recovery, cancel, cell limit (${cells.detail})`;
    });
    await check('a new page: the core comes from the cache', async () => {
      await p.close();
      p = await b.newPage({ width: 1024, height: 768 });
      await p.goto(`${url}tools/yosys-wasm/`);
      await p.eval(setup);
      const info = JSON.parse(await p.eval(`window.__y.probe().then((i) => JSON.stringify(i))`));
      if (!info.core.cached || info.toDownload !== 0) throw new Error(`probe: ${J(info)}`);
      const t = Date.now();
      await p.eval(`window.__y.load({ onProgress: (e) => window.__ev.push(e) }).then(() => true)`);
      const ev = await p.eval('window.__ev');
      if (!ev.at(-1)?.fromCache) throw new Error(`progress ${J(ev)}`);
      return `load from the cache ${Date.now() - t} ms`;
    });
    await check('offline (the server without /yosys-wasm/): the cached pack loads and elaborates', async () => {
      await p.close();
      server.close();
      ({ server, url } = await startServer({ port, yosysWasm: null }));
      p = await b.newPage({ width: 1024, height: 768 });
      await p.goto(`${url}tools/yosys-wasm/`);
      const gone = await p.eval(`fetch('/yosys-wasm/current.json').then((r) => r.status)`);
      if (gone !== 404) throw new Error(`the server still serves the pack (${gone})`);
      await p.eval(setup);
      await p.eval(`window.__y.load().then(() => true)`);
      const r = JSON.parse(await p.eval(elaborate(SOURCES, emitted.top)));
      if (!r.ok || r.netlist !== REF) throw new Error(`${r.reason}`);
    });
    await check('a core that does not match its manifest (another origin): refused, nothing of it cached', async () => {
      const bad = await startServer({ port: 0, yosysWasm: BAD });
      const q = await b.newPage({ width: 1024, height: 768 });
      await q.goto(`${bad.url}tools/yosys-wasm/`);
      await q.eval(setup);
      const r = await q.eval(`window.__y.load().then(() => 'loaded', (e) => e.code + ': ' + e.message)`);
      const cached = await q.eval(`caches.open('mavilera-yosys-v1').then((c) => c.keys()).then((k) => k.map((x) => new URL(x.url).pathname))`);
      await q.close(); bad.server.close();
      if (!r.startsWith('integrity:')) throw new Error(`load: ${r}`);
      if (cached.some((x) => x.endsWith('.wasm.gz'))) throw new Error(`cached: ${J(cached)}`);
      return `${r.slice(0, 90)}…; cached: ${cached.join(', ')}`;
    });
    await p.close();
  } finally {
    await b.close();
    server.close();
  }
}
rmSync(BAD, { recursive: true, force: true });
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
