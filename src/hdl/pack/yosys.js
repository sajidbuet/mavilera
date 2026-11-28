// yosys.js -- the page's side of the Yosys pack (HDL Design Studio DS-5 step 2; decisions E1 and E2): one module Worker
// (yosys-worker.js) that loads the pack once and elaborates RTL into the netlist form the evaluator runs (netlist.js), with
//   - limits: time (the Worker is terminated and a new one made; the core then comes from the cache), cells in the netlist, and
//     the memory the run used (checked after it; the build itself cannot grow beyond 1 GiB, tools/yosys-wasm/build.sh);
//   - cancel: the same as a time-out, at the student's request;
//   - diagnostics: Yosys's messages with file and line (diagnostics.js), and the netlist checked against the cells the evaluator
//     accepts (netlist.js validate): a cell it does not accept is named, with its place in the source where Yosys records one.
// The elaboration script is the one test/hdl-yosys-wasm.test.mjs checks against the lowered netlists:
//   read_verilog -sv <files>; hierarchy -check -top <top>; proc; flatten; memory_collect; async2sync; dffunmap; write_json
// With `opt` (imported RTL, DS-7 decision F4: the evaluator settles every cell each cycle; Hazard3 elaborated without it ran at 343
// cycles/s in Node, with it at about 8,000), Yosys's `opt` runs after `memory_collect`. It removes logic and the public names of nets
// nothing reads, so the memories and the nets named in `keep` (flattened paths, e.g. `core.x_instr_ret`, or 'public': every public
// name, about 4,450 cycles/s for Hazard3) get the `keep` attribute first and stay, with the logic that drives them
// (test/hdl-imported.test.mjs checks the shipped designs through this script).
//
//   const y = new YosysPack({ base: new URL('yosys-wasm/', appRoot) });
//   await y.probe();                         // {version, toDownload, core: {cached, ...}, ...}
//   await y.load({ onProgress });            // downloads (or takes from the cache), checks and compiles the core
//   const r = await y.elaborate({ 'alu.sv': text }, 'alu', { timeMs: 30000 });
//   r.ok ? r.netlist : r.reason              // 'errors' | 'time' | 'cancelled' | 'cells' | 'memory' | 'unaccepted' | 'failed'
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { parseYosysMessages } from './diagnostics.js';
import { validate } from '../netlist.js';

export const DEFAULT_LIMITS = Object.freeze({ timeMs: 30000, maxCells: 50000, maxMemoryBytes: 512 * 1024 * 1024 });

/**
 * The script that elaborates `files` with the top module `top` (the names are the student's: checked by the caller).
 * @param {{opt?: boolean, keep?: string[] | 'public'}} [o] `opt`: run Yosys's `opt` after `memory_collect`; `keep`: the flattened
 *   net paths it must not remove (checked against KEEP_PATH by the caller), or 'public' for every net with a public name
 */
export function elaborationScript(files, top, { opt = false, keep = [] } = {}) {
  const lines = [`read_verilog -sv ${files.join(' ')}`, `hierarchy -check -top ${top}`, 'proc', 'flatten', 'memory_collect'];
  if (opt) {
    // every memory is kept: the simulator writes a program into a memory the RTL itself never writes (a ROM), which opt would fold
    lines.push('setattr -set keep 1 t:$mem_v2');
    if (keep === 'public') lines.push('setattr -set keep 1 w:* w:$* %d');
    else if (keep.length) lines.push(`setattr -set keep 1 ${keep.map((k) => `w:${k}`).join(' ')}`);
    lines.push('opt');
  }
  lines.push('async2sync', 'dffunmap', 'write_json netlist.json');
  return `${lines.join('\n')}\n`;
}

const SAFE_NAME = /^[A-Za-z_][\w.-]*$/;
/** A net path `keep` accepts: identifiers joined by dots (no glob or select characters, no escaped names). */
export const KEEP_PATH = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;

/** A Yosys `src` attribute ("alu.sv:12.5-12.30|…") as {file, line, column}, or null. */
export function sourceOf(src) {
  const m = /^([^|:]+):(\d+)(?:\.(\d+))?/.exec(String(src ?? ''));
  return m ? { file: m[1], line: Number(m[2]), column: m[3] ? Number(m[3]) : null } : null;
}

export class YosysPack {
  /**
   * @param {{base?: URL | string, wasmUrl?: string, workerUrl?: URL | string, makeWorker?: (url: URL | string) => Worker}} o
   *   base: the folder of current.json; wasmUrl: a development build instead of the pack; makeWorker: for tests
   */
  constructor({ base, wasmUrl, workerUrl = new URL('./yosys-worker.js', import.meta.url), makeWorker } = {}) {
    this.base = base ? String(base) : null;
    this.wasmUrl = wasmUrl ?? null;
    this.workerUrl = workerUrl;
    this.makeWorker = makeWorker ?? ((url) => new Worker(url, { type: 'module' }));
    this.worker = null;
    this.loaded = null; // the version of the core the current Worker holds
    this.pending = new Map(); // id -> {ok, fail, onProgress}
    this.next = 0;
    this.running = null; // {id, finish} of the elaboration under way
  }

  spawn() {
    if (this.worker) return this.worker;
    const w = this.makeWorker(this.workerUrl);
    w.onmessage = ({ data }) => {
      const p = this.pending.get(data.id);
      if (!p) return;
      if (data.progress) { p.onProgress?.(data.progress); return; }
      this.pending.delete(data.id);
      p.ok(data);
    };
    w.onerror = (e) => { const err = new Error(e?.message ?? 'the Yosys Worker failed'); for (const p of this.pending.values()) p.fail(err); this.pending.clear(); this.drop(); };
    this.worker = w;
    return w;
  }

  /** Ends the Worker (the next call makes a new one and loads the core again, from the cache). */
  drop() {
    this.worker?.terminate();
    this.worker = null;
    this.loaded = null;
  }

  call(msg, onProgress) {
    const w = this.spawn();
    const id = ++this.next;
    return new Promise((ok, fail) => { this.pending.set(id, { ok, fail, onProgress }); w.postMessage({ ...msg, id }); });
  }

  /** The current pack (loader.js probe), or a description of the development build. */
  async probe() {
    if (this.wasmUrl) return { version: `development: ${this.wasmUrl}`, toDownload: 0, core: { cached: true }, development: true };
    const r = await this.call({ op: 'probe', base: this.base });
    if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code ?? 'network' });
    return r.info;
  }

  /** Loads the core into the Worker (once per Worker); resolves to its version. */
  async load({ onProgress } = {}) {
    if (this.loaded) return this.loaded;
    const r = await this.call(this.wasmUrl ? { op: 'load', wasmUrl: this.wasmUrl } : { op: 'load', base: this.base }, onProgress);
    if (!r.ok) { this.drop(); throw Object.assign(new Error(r.error), { code: r.code ?? 'network' }); }
    this.loaded = r.version;
    return r.version;
  }

  /** Stops the elaboration under way (its result is {ok: false, reason: 'cancelled'}). */
  cancel() { this.running?.finish({ ok: false, reason: 'cancelled', diagnostics: [] }); }

  /**
   * Elaborates the source files with the top module `top` into one flattened netlist.
   * @param {Record<string, string>} sources file name -> text
   * @param {string} top
   * @param {Partial<typeof DEFAULT_LIMITS> & {onProgress?: Function, data?: Record<string, string>, opt?: boolean, keep?: string[]}} [limits]
   *   `data`: files that are not read as Verilog but that the sources read (a memory's $readmemh file); `opt`, `keep`: see
   *   elaborationScript
   * @returns {Promise<{ok: true, netlist: object, top: string, warnings: object[], cells: number, ms: number, memoryBytes: number}
   *   | {ok: false, reason: string, diagnostics: object[], detail?: string}>}
   */
  async elaborate(sources, top, limits = {}) {
    const L = { ...DEFAULT_LIMITS, ...limits };
    const data = limits.data ?? {};
    const names = Object.keys(sources);
    const bad = [...names, ...Object.keys(data), top].find((n) => !SAFE_NAME.test(n) || n === 'elab.ys' || n === 'netlist.json');
    if (bad !== undefined || !names.length) return { ok: false, reason: 'failed', diagnostics: [], detail: `not a plain file or module name: ${bad ?? '(no files)'}` };
    const keep = limits.keep ?? [];
    const badKeep = keep === 'public' ? undefined : keep.find((k) => typeof k !== 'string' || !KEEP_PATH.test(k));
    if (badKeep !== undefined) return { ok: false, reason: 'failed', diagnostics: [], detail: `not a net path that can be kept: ${badKeep}` };
    if (this.running) this.cancel();
    await this.load({ onProgress: limits.onProgress });
    const files = { ...data, ...sources, 'elab.ys': elaborationScript(names, top, { opt: limits.opt === true, keep }) };
    const t0 = performance.now();
    const r = await new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.running = null;
        if (value.reason === 'time' || value.reason === 'cancelled') { // the Worker is still busy: end it
          this.pending.delete(id);
          this.drop();
        }
        resolve(value);
      };
      const id = this.next + 1;
      const timer = setTimeout(() => finish({ ok: false, reason: 'time', diagnostics: [], detail: `${L.timeMs} ms` }), L.timeMs);
      this.running = { id, finish };
      this.call({ op: 'run', args: ['-q', '-s', 'elab.ys'], files, outputs: ['netlist.json'] })
        .then((x) => finish({ raw: x }), (e) => finish({ ok: false, reason: 'failed', diagnostics: [], detail: e.message }));
    });
    if (!r.raw) return r;
    const x = r.raw;
    if (!x.ok) return { ok: false, reason: 'failed', diagnostics: [], detail: x.error };
    const messages = parseYosysMessages(`${x.stderr}\n${x.stdout}`, { sources });
    const errors = messages.filter((d) => d.severity === 'error');
    if (x.memoryBytes > L.maxMemoryBytes) return { ok: false, reason: 'memory', diagnostics: messages, detail: `${x.memoryBytes} bytes` };
    if (x.exit !== 0 || errors.length || !x.outputs['netlist.json']) {
      return { ok: false, reason: 'errors', diagnostics: errors.length ? messages : [...messages, { severity: 'error', file: null, line: null, column: null, message: `Yosys ended with status ${x.exit}.` }] };
    }
    let netlist;
    try { netlist = JSON.parse(x.outputs['netlist.json']); } catch (e) { return { ok: false, reason: 'failed', diagnostics: messages, detail: e.message }; }
    const cells = netlist.modules?.[top]?.cells ?? {};
    const count = Object.keys(cells).length;
    if (count > L.maxCells) return { ok: false, reason: 'cells', diagnostics: messages, detail: `${count} cells` };
    // the evaluator's checks: a cell it does not accept, more than one clock, a signal with two drivers, ... (netlist.js)
    const problems = validate(netlist, top).filter((p) => p.severity === 'error');
    if (problems.length) {
      const located = problems.map((p) => ({ severity: 'error', ...(sourceOf(p.cell ? cells[p.cell]?.attributes?.src : null) ?? { file: null, line: null, column: null }),
        message: p.message, code: p.code }));
      return { ok: false, reason: 'unaccepted', diagnostics: [...messages, ...located] };
    }
    return { ok: true, netlist, top, warnings: messages, cells: count, ms: performance.now() - t0, memoryBytes: x.memoryBytes };
  }

  /** Ends the Worker for good. */
  dispose() { this.cancel(); this.drop(); }
}
