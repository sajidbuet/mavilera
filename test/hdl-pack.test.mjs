// hdl-pack.test.mjs -- the Yosys pack's loader, client and diagnostics without a browser (HDL Design Studio DS-5 step 2; decisions E1
// and E2): Yosys's messages as diagnostics (the forms collected from the own build for seeded faults on 2026-11-23); the loader
// (src/hdl/pack/loader.js) with a mocked fetch and Cache API: probe, download with progress, the check against the manifest (a core
// that fails it is neither stored nor used; a damaged cached copy is dropped), offline from the cache, no Cache API; the client
// (src/hdl/pack/yosys.js) with a fake Worker: time limit and cancel (the Worker ended, the next run loads again), cell and memory
// limits, Yosys errors, a cell the evaluator does not accept named at its place, names refused. The real core in Chrome and Edge:
// tools/yosys-wasm/browser-gate.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { parseYosysMessages } from '../src/hdl/pack/diagnostics.js';
import { probe, loadCore, forget, PackError, CACHE_NAME, PACK_FORMAT } from '../src/hdl/pack/loader.js';
import { YosysPack, elaborationScript, sourceOf, DEFAULT_LIMITS } from '../src/hdl/pack/yosys.js';
import { sourceCompiler } from '../src/hdl/pack/compile.js';

// --- diagnostics ------------------------------------------------------------------------------------------------------------------

test('Yosys messages: file and line, warnings, unlocated errors, the place inside a process name, escaped names, a column only when sure', () => {
  const src = { 'm.sv': 'module m(input logic a, output logic y);\n  assign y = a +;\nendmodule\n', 's.sv': 'x;\n  y = a ;; b;\n' };
  const d = parseYosysMessages([
    "m.sv:2: ERROR: syntax error, unexpected ';'",
    "m.sv:3: ERROR:Identifier `\\bb' is implicitly declared and `default_nettype is set to none.",
    "m.sv:2: Warning: Identifier `\\b' is implicitly declared.",
    "ERROR: Module `\\sub' referenced in module `\\m' in cell `\\u' is not part of the design.",
    "ERROR: Latch inferred for signal `\\m.\\y' from always_comb process `\\m.$m.sv:2$proc$1'.",
    "s.sv:2: ERROR: syntax error, unexpected ';'",
    "m.sv:1: ERROR: syntax error, unexpected TOK_MODULE, expecting TOK_ID or TOK_SIGNED",
    '-- Running command `read_verilog` --',
    "m.sv:2: ERROR: syntax error, unexpected ';'",
  ].join('\n'), { sources: src });
  assert.deepEqual(d, [
    { severity: 'error', file: 'm.sv', line: 2, column: 17, message: "syntax error, unexpected ';'" },
    { severity: 'error', file: 'm.sv', line: 3, column: null, message: "Identifier `bb' is implicitly declared and `default_nettype is set to none." },
    { severity: 'warning', file: 'm.sv', line: 2, column: null, message: "Identifier `b' is implicitly declared." },
    { severity: 'error', file: null, line: null, column: null, message: "Module `sub' referenced in module `m' in cell `u' is not part of the design." },
    { severity: 'error', file: 'm.sv', line: 2, column: null, message: "Latch inferred for signal `m.y' from always_comb process `m.process'." },
    { severity: 'error', file: 's.sv', line: 2, column: null, message: "syntax error, unexpected ';'" }, // ';' twice on the line: no column
    { severity: 'error', file: 'm.sv', line: 1, column: null, message: 'syntax error, unexpected TOK_MODULE, expecting TOK_ID or TOK_SIGNED' },
  ]);
  assert.deepEqual(sourceOf('alu.sv:12.5-12.30|top.sv:3.1-3.9'), { file: 'alu.sv', line: 12, column: 5 });
  assert.deepEqual(sourceOf('alu.sv:7'), { file: 'alu.sv', line: 7, column: null });
  assert.equal(sourceOf(undefined), null);
  assert.equal(elaborationScript(['a.sv', 'b.sv'], 'top'), 'read_verilog -sv a.sv b.sv\nhierarchy -check -top top\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json netlist.json\n');
});

// --- loader -----------------------------------------------------------------------------------------------------------------------

const BASE = 'https://example.test/app/yosys-wasm/';
const CORE = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]); // the smallest WebAssembly module
const sha = (b) => createHash('sha256').update(b).digest('hex');
let site; let fetched; let online; let store;

function makeSite({ core = CORE, sha256 = sha(CORE), bytes = CORE.length } = {}) {
  const gz = gzipSync(core);
  return {
    [`${BASE}current.json`]: JSON.stringify({ format: PACK_FORMAT, manifest: 'v1/manifest.json' }),
    [`${BASE}v1/manifest.json`]: JSON.stringify({ format: PACK_FORMAT, version: 'v1', core: { file: 'core.wasm.gz', bytes, sha256, encoding: 'gzip', transferBytes: gz.length }, licences: 'licences/index.json' }),
    [`${BASE}v1/core.wasm.gz`]: gz,
  };
}

beforeEach(() => {
  site = makeSite(); fetched = []; online = true; store = new Map();
  globalThis.fetch = async (url) => {
    const u = String(url);
    fetched.push(u);
    if (!online) throw new TypeError('Failed to fetch');
    if (!(u in site)) return new Response('not found', { status: 404 });
    return new Response(site[u]);
  };
  globalThis.caches = {
    open: async (name) => {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name);
      return {
        match: async (u) => (m.has(u) ? new Response(m.get(u)) : undefined),
        put: async (u, res) => { m.set(u, new Uint8Array(await res.arrayBuffer())); },
        delete: async (u) => m.delete(u),
      };
    },
    delete: async (name) => store.delete(name),
  };
});

test('probe: the manifest with absolute URLs, what is to download, whether the core is cached; a bad pointer or manifest is refused', async () => {
  const info = await probe(BASE);
  assert.equal(info.version, 'v1');
  assert.equal(info.core.url, `${BASE}v1/core.wasm.gz`);
  assert.equal(info.core.cached, false);
  assert.equal(info.toDownload, info.core.transferBytes);
  assert.equal(info.licencesUrl, `${BASE}v1/licences/index.json`);
  site[`${BASE}current.json`] = JSON.stringify({ format: 'other', manifest: 'v1/manifest.json' });
  await assert.rejects(probe(BASE), (e) => e instanceof PackError && e.code === 'manifest');
  site = makeSite({ sha256: 'nothex' });
  await assert.rejects(probe(BASE), (e) => e.code === 'manifest');
});

test('loadCore: downloaded with progress, decoded, checked, compiled and stored; the next load comes from the cache', async () => {
  const info = await probe(BASE);
  const events = [];
  const m = await loadCore(info.core, { onProgress: (p) => events.push(p) });
  assert.ok(m instanceof WebAssembly.Module);
  assert.equal(events[0].loaded, 0);
  assert.deepEqual(events.at(-1), { loaded: info.core.transferBytes, total: info.core.transferBytes, done: true });
  assert.deepEqual([...store.get(CACHE_NAME).get(info.core.url)], [...CORE], 'the decoded core is stored');
  fetched.length = 0;
  const again = await probe(BASE);
  assert.equal(again.core.cached, true);
  assert.equal(again.toDownload, 0);
  const ev2 = [];
  assert.ok(await loadCore(again.core, { onProgress: (p) => ev2.push(p) }) instanceof WebAssembly.Module);
  assert.ok(!fetched.includes(info.core.url), 'the core is not fetched again');
  assert.equal(ev2.at(-1).fromCache, true);
});

test('loadCore: a core that does not match its manifest is neither compiled nor stored; a damaged cached copy is dropped', async () => {
  site = makeSite({ sha256: sha(new Uint8Array([1, 2, 3])) });
  const info = await probe(BASE);
  await assert.rejects(loadCore(info.core), (e) => e instanceof PackError && e.code === 'integrity');
  assert.equal(store.get(CACHE_NAME).has(info.core.url), false);
  site = makeSite({ bytes: CORE.length + 1 });
  await assert.rejects(loadCore((await probe(BASE)).core), (e) => e.code === 'integrity');
  // a gzip stream that is not one
  site = makeSite();
  site[`${BASE}v1/core.wasm.gz`] = new Uint8Array([1, 2, 3, 4]);
  await assert.rejects(loadCore((await probe(BASE)).core), (e) => e.code === 'integrity');
  // a cached copy damaged on the disk
  site = makeSite();
  const good = await probe(BASE);
  await loadCore(good.core);
  store.get(CACHE_NAME).set(good.core.url, new Uint8Array([9, 9, 9]));
  await assert.rejects(loadCore(good.core), (e) => e.code === 'integrity');
  assert.equal(store.get(CACHE_NAME).has(good.core.url), false, 'dropped: the next load downloads again');
  assert.ok(await loadCore(good.core) instanceof WebAssembly.Module);
});

test('offline: the pointer, the manifest and the core come from the cache; without them, a network error', async () => {
  const info = await probe(BASE);
  await loadCore(info.core);
  online = false;
  const off = await probe(BASE);
  assert.equal(off.version, 'v1');
  assert.ok(await loadCore(off.core) instanceof WebAssembly.Module);
  store.clear();
  await assert.rejects(probe(BASE), (e) => e.code === 'network');
});

test('without the Cache API everything works for the session; forget() removes the cache', async () => {
  const saved = globalThis.caches;
  delete globalThis.caches;
  const info = await probe(BASE);
  assert.equal(info.cacheAvailable, false);
  assert.ok(await loadCore(info.core) instanceof WebAssembly.Module);
  assert.equal(await forget(), false);
  globalThis.caches = saved;
  await loadCore((await probe(BASE)).core);
  assert.equal(await forget(), true);
  assert.equal(store.has(CACHE_NAME), false);
});

// --- the client, with a fake Worker -------------------------------------------------------------------------------------------------

const NETLIST = (cells = {}) => JSON.stringify({ modules: { top: { attributes: { top: '00000000000000000000000000000001' },
  ports: { a: { direction: 'input', bits: [2] }, y: { direction: 'output', bits: [3] } },
  cells, netnames: { a: { bits: [2] }, y: { bits: [3] } } } } });
const NOT = { type: '$not', parameters: { A_SIGNED: 0, A_WIDTH: 1, Y_WIDTH: 1 }, port_directions: { A: 'input', Y: 'output' }, connections: { A: [2], Y: [3] } };

/** A fake Worker: `script(msg)` gives the reply of a run (undefined: never answers). */
function fakeWorkers(script) {
  const made = [];
  const makeWorker = () => {
    const w = { terminated: false, onmessage: null, posted: [],
      terminate() { this.terminated = true; },
      postMessage(msg) {
        this.posted.push(msg);
        const reply = msg.op === 'load' ? { ok: true, version: 'v1', ms: 1 } : msg.op === 'probe' ? { ok: true, info: { version: 'v1' } } : script(msg);
        if (reply && !this.terminated) queueMicrotask(() => this.onmessage?.({ data: { id: msg.id, ...reply } }));
      } };
    made.push(w);
    return w;
  };
  return { made, makeWorker };
}
const ran = (o) => ({ ok: true, exit: 0, stdout: '', stderr: '', outputs: { 'netlist.json': NETLIST({ n: NOT }) }, ms: 1, memoryBytes: 1 << 24, ...o });

test('elaborate: the netlist, the script and file names passed to the Worker, the cell count; the core loaded once per Worker', async () => {
  const { made, makeWorker } = fakeWorkers(() => ran());
  const y = new YosysPack({ base: BASE, makeWorker });
  const r = await y.elaborate({ 'top.sv': 'module top; endmodule' }, 'top');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.cells, 1);
  assert.deepEqual(r.warnings, []);
  const run = made[0].posted.find((m) => m.op === 'run');
  assert.deepEqual(run.args, ['-q', '-s', 'elab.ys']);
  assert.equal(run.files['elab.ys'], elaborationScript(['top.sv'], 'top'));
  await y.elaborate({ 'top.sv': 'module top; endmodule' }, 'top');
  assert.equal(made.length, 1);
  assert.equal(made[0].posted.filter((m) => m.op === 'load').length, 1);
  assert.deepEqual(DEFAULT_LIMITS, { timeMs: 30000, maxCells: 50000, maxMemoryBytes: 512 * 1024 * 1024 });
});

test('DS-7 F4: opt after memory_collect, memories kept, then the listed nets or every public name; unsafe paths refused; the importer keeps public names', async () => {
  const base = elaborationScript(['a.sv'], 'top');
  assert.equal(base, 'read_verilog -sv a.sv\nhierarchy -check -top top\nproc\nflatten\nmemory_collect\nasync2sync\ndffunmap\nwrite_json netlist.json\n');
  assert.equal(elaborationScript(['a.sv'], 'top', { opt: true }),
    'read_verilog -sv a.sv\nhierarchy -check -top top\nproc\nflatten\nmemory_collect\nsetattr -set keep 1 t:$mem_v2\nopt\nasync2sync\ndffunmap\nwrite_json netlist.json\n');
  assert.match(elaborationScript(['a.sv'], 'top', { opt: true, keep: ['core.x_ret', 'pc'] }), /\nsetattr -set keep 1 t:\$mem_v2\nsetattr -set keep 1 w:core\.x_ret w:pc\nopt\n/);
  assert.match(elaborationScript(['a.sv'], 'top', { opt: true, keep: 'public' }), /\nsetattr -set keep 1 w:\* w:\$\* %d\nopt\n/);
  assert.equal(elaborationScript(['a.sv'], 'top', { keep: ['pc'] }), base, 'keep without opt changes nothing');
  const { made, makeWorker } = fakeWorkers(() => ran());
  const y = new YosysPack({ base: BASE, makeWorker });
  for (const bad of ['a b', 'w:*', 'x;y', 'a.*', '\\esc', '1a', 'a..b']) {
    const r = await y.elaborate({ 'top.sv': 'x' }, 'top', { opt: true, keep: [bad] });
    assert.deepEqual([r.ok, r.reason], [false, 'failed'], bad);
  }
  assert.equal(made.length, 0, 'nothing ran');
  const r = await y.elaborate({ 'top.sv': 'x' }, 'top', { opt: true, keep: 'public' });
  assert.equal(r.ok, true);
  assert.equal(made[0].posted.find((m) => m.op === 'run').files['elab.ys'], elaborationScript(['top.sv'], 'top', { opt: true, keep: 'public' }));
});

test('elaborate: over its time the Worker is ended; cancel the same; the next run makes a new Worker and loads the core again', async () => {
  let answer = false;
  const { made, makeWorker } = fakeWorkers(() => (answer ? ran() : undefined));
  const y = new YosysPack({ base: BASE, makeWorker });
  const r = await y.elaborate({ 'top.sv': 'x' }, 'top', { timeMs: 20 });
  assert.deepEqual([r.ok, r.reason], [false, 'time']);
  assert.equal(made[0].terminated, true);
  const p = y.elaborate({ 'top.sv': 'x' }, 'top');
  await new Promise((res) => setTimeout(res, 5));
  y.cancel();
  assert.equal((await p).reason, 'cancelled');
  assert.equal(made[1].terminated, true);
  answer = true;
  assert.equal((await y.elaborate({ 'top.sv': 'x' }, 'top')).ok, true);
  assert.equal(made.length, 3);
  assert.equal(made[2].posted.filter((m) => m.op === 'load').length, 1, 'the new Worker loads the core');
});

test('elaborate: Yosys errors with their places; the cell and memory limits; a cell the evaluator does not accept, at its place', async () => {
  let reply;
  const { makeWorker } = fakeWorkers(() => reply);
  const y = new YosysPack({ base: BASE, makeWorker });
  const sources = { 'top.sv': 'module top(input a, output y);\n  assign y = a +;\nendmodule\n' };
  reply = ran({ exit: 1, stderr: "top.sv:2: ERROR: syntax error, unexpected ';'\n", outputs: { 'netlist.json': null } });
  let r = await y.elaborate(sources, 'top');
  assert.equal(r.reason, 'errors');
  assert.deepEqual(r.diagnostics, [{ severity: 'error', file: 'top.sv', line: 2, column: 17, message: "syntax error, unexpected ';'" }]);
  reply = ran({ exit: 1, stderr: '', outputs: { 'netlist.json': null } });
  r = await y.elaborate(sources, 'top');
  assert.equal(r.reason, 'errors');
  assert.match(r.diagnostics[0].message, /status 1/);
  reply = ran();
  assert.equal((await y.elaborate(sources, 'top', { maxCells: 0 })).reason, 'cells');
  reply = ran({ memoryBytes: 600 * 1024 * 1024 });
  assert.equal((await y.elaborate(sources, 'top')).reason, 'memory');
  const PRINT = { type: '$print', attributes: { src: 'top.sv:3.5-3.30' }, parameters: {}, port_directions: {}, connections: {} };
  reply = ran({ outputs: { 'netlist.json': NETLIST({ n: NOT, p: PRINT }) } });
  r = await y.elaborate(sources, 'top');
  assert.equal(r.reason, 'unaccepted');
  const u = r.diagnostics.find((d) => d.code === 'unknown-cell');
  assert.deepEqual([u.file, u.line, u.column], ['top.sv', 3, 5]);
  assert.match(u.message, /\$print/);
});

test('elaborate: file and module names that are not plain are refused before Yosys runs', async () => {
  const { made, makeWorker } = fakeWorkers(() => ran());
  const y = new YosysPack({ base: BASE, makeWorker });
  for (const [files, top] of [[{ 'a b.sv': '' }, 'top'], [{ 'a.sv; shell': '' }, 'top'], [{ 'a.sv': '' }, 'top\nwrite_json /x'], [{}, 'top']]) {
    const r = await y.elaborate(files, top);
    assert.deepEqual([r.ok, r.reason], [false, 'failed']);
  }
  assert.equal(made.length, 0);
});

test('DS-7 F4: the importer elaborates with opt, keeping every public name by default or the listed paths (an unsafe one left out); a component\'s own RTL without opt', async (t) => {
  const seen = [];
  t.mock.method(YosysPack.prototype, 'elaborate', async (sources, top, o) => { seen.push({ sources, top, o }); return { ok: false, reason: 'failed', diagnostics: [] }; });
  const c = sourceCompiler(BASE);
  const imp = c.importer();
  await imp.compile({ 'a.sv': 'x', 'mem.hex': '0' }, 'top');
  await imp.compile({ 'a.sv': 'x' }, 'top', { keep: ['core.pc', 'bad path'] });
  assert.deepEqual([seen[0].o.opt, seen[0].o.keep, Object.keys(seen[0].sources), Object.keys(seen[0].o.data)], [true, 'public', ['a.sv'], ['mem.hex']]);
  assert.deepEqual([seen[1].o.opt, seen[1].o.keep], [true, ['core.pc']]);
  await c.compile({ hardware: { sources: { alu: { text: 'module alu_rtl; endmodule' } } } }, 'alu');
  assert.equal(seen[2].o.opt, undefined, 'a component\'s own RTL: no opt');
});
