// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { parseYosysMessages } from './diagnostics.js';
import { validate } from '../netlist.js';
export const DEFAULT_LIMITS = Object.freeze({ timeMs: 30000, maxCells: 50000, maxMemoryBytes: 512 * 1024 * 1024 });
export function elaborationScript(files, top, { opt = false, keep = [] } = {}) {
 const lines = [`read_verilog -sv ${files.join(' ')}`, `hierarchy -check -top ${top}`, 'proc', 'flatten', 'memory_collect'];
 if (opt) {
 lines.push('setattr -set keep 1 t:$mem_v2');
 if (keep === 'public') lines.push('setattr -set keep 1 w:* w:$* %d');
 else if (keep.length) lines.push(`setattr -set keep 1 ${keep.map((k) => `w:${k}`).join(' ')}`);
 lines.push('opt');
 }
 lines.push('async2sync', 'dffunmap', 'write_json netlist.json');
 return `${lines.join('\n')}\n`;
}
const SAFE_NAME = /^[A-Za-z_][\w.-]*$/;
export const KEEP_PATH = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;
export function sourceOf(src) {
 const m = /^([^|:]+):(\d+)(?:\.(\d+))?/.exec(String(src ?? ''));
 return m ? { file: m[1], line: Number(m[2]), column: m[3] ? Number(m[3]) : null } : null;
}
export class YosysPack {
 constructor({ base, wasmUrl, workerUrl = new URL('./yosys-worker.js', import.meta.url), makeWorker } = {}) {
 this.base = base ? String(base) : null;
 this.wasmUrl = wasmUrl ?? null;
 this.workerUrl = workerUrl;
 this.makeWorker = makeWorker ?? ((url) => new Worker(url, { type: 'module' }));
 this.worker = null;
 this.loaded = null;
 this.pending = new Map();
 this.next = 0;
 this.running = null;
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
 async probe() {
 if (this.wasmUrl) return { version: `development: ${this.wasmUrl}`, toDownload: 0, core: { cached: true }, development: true };
 const r = await this.call({ op: 'probe', base: this.base });
 if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code ?? 'network' });
 return r.info;
 }
 async load({ onProgress } = {}) {
 if (this.loaded) return this.loaded;
 const r = await this.call(this.wasmUrl ? { op: 'load', wasmUrl: this.wasmUrl } : { op: 'load', base: this.base }, onProgress);
 if (!r.ok) { this.drop(); throw Object.assign(new Error(r.error), { code: r.code ?? 'network' }); }
 this.loaded = r.version;
 return r.version;
 }
 cancel() { this.running?.finish({ ok: false, reason: 'cancelled', diagnostics: [] }); }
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
 if (value.reason === 'time' || value.reason === 'cancelled') {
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
 const problems = validate(netlist, top).filter((p) => p.severity === 'error');
 if (problems.length) {
 const located = problems.map((p) => ({ severity: 'error', ...(sourceOf(p.cell ? cells[p.cell]?.attributes?.src : null) ?? { file: null, line: null, column: null }),
 message: p.message, code: p.code }));
 return { ok: false, reason: 'unaccepted', diagnostics: [...messages, ...located] };
 }
 return { ok: true, netlist, top, warnings: messages, cells: count, ms: performance.now() - t0, memoryBytes: x.memoryBytes };
 }
 dispose() { this.cancel(); this.drop(); }
}
