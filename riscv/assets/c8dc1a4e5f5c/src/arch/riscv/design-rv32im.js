// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { fetchDesignFile } from '../../hdl/design-overlay.js';
import { designPaths, valuesAhead } from '../../hdl/design-paths.js';
import { WordMemory } from '../../core/memory.js';
import { PROFILES } from '../../core/profiles.js';
import { stopKind, unsupportedEcall, RV32IM_SERVES } from '../../isa/encoding.js';
import { OUTPUT_KEEP } from '../contract.js';
import { DESIGN_OPTIONS, DesignMemory, h8 } from './design-single.js';
export const RV32IM_DESIGN_FILES = Object.freeze({ 'riscv-rv32im': 'content/designs/riscv-rv32im.json' });
const BASE = new URL('../../../', import.meta.url);
export const EVENT = Object.freeze({ none: 0, halt: 1, write: 2, ecall: 3, illegal: 4, ifault: 5, misal: 6 });
export const PROCESSOR_NAME = 'RV32IM pipelined';
export const STAGES = Object.freeze(['IF', 'ID', 'EX', 'MEM', 'WB']);
const NO_ACCESS = Object.freeze({ memAddr: 0, memRmask: 0, memRdata: 0, memWmask: 0, memWdata: 0 });
const NETS = ['pc_if', 'valid_wb', 'pc_wb', 'instr_wb', 'event_wb', 'stop_wb', 'RegWrite_wb', 'rd_wb', 'result_wb', 'exres_wb', 'valid_ex', 'pc_redirect_ex',
 'mem_stall', 'MemWrite_mem', 'MemRead_mem', 'exres_mem', 'store_data_mem', 'instr_mem', 'rdata_mem', 'instr_ex', 'pc_ex', 'stall_if', 'load_use', 'PCSel_ex', 'valid_mem',
 'imem_ready', 'dmem_ready', 'fwd_sel_a', 'fwd_sel_b', 'flush_id', 'flush_ex',
 'reg_we', 'mem_we', 'pc_en', 'id_en', 'adv_en', 'clear_id', 'clear_ex', 'stall_id', 'valid_if', 'valid_id', 'pc_id', 'instr_id', 'pc_mem', 'Jump_ex', 'BranchTaken_ex',
 'div_stall', 'clear_mem'];
const STATS = { retired: 0, imemWait: 0, dmemWait: 0, loadUse: 0, redirects: 0, flushed: 0, divStall: 0 };
const sizeOf = (insn) => { const f3 = (insn >>> 12) & 7; return f3 === 2 ? 4 : (f3 & 3) === 1 ? 2 : 1; };
export function drawnSignals(geometry) {
 return [...new Set([...geometry.wires.flatMap((w) => w.signal.split(',')), ...geometry.control.map((c) => c.signal)])];
}
export class DesignRv32im {
 constructor(netlist, design, { ready = null, historyLimit = 100_000, signals = null } = {}) {
 this.design = design;
 this.isa = new Set(design?.hardware?.isa ?? []);
 this.words = PROFILES.rv32im.words;
 this.historyLimit = historyLimit;
 this.ev = new Evaluator(netlist);
 for (const net of NETS) {
 try { this.ev.read(net); } catch { throw new Error(`The design has no net ${net}, which the RV32IM adapter reads: it is not a design of this processor.`); }
 }
 const readable = (net) => { try { this.ev.read(net); return true; } catch { return false; } };
 if (signals) {
 for (const net of signals) if (!readable(net)) throw new Error(`The design has no net ${net}, which the view asked to read.`);
 this.signalNames = [...new Set(signals)];
 } else {
 const t = design?.teaching;
 this.signalNames = [...new Set(Object.keys(t?.signals ?? {}))].filter(readable);
 }
 const mem = (name, size) => {
 const h = this.ev.memories.get(name);
 if (!h || h.size !== size) throw new Error(`The design has no memory ${name} of ${size} words.`);
 return h;
 };
 this.imemH = mem('imem', this.words);
 this.dmemH = mem('dm', this.words);
 this.rfH = mem('rf', 32);
 this.imem = new DesignMemory(this.imemH);
 this.dmem = new DesignMemory(this.dmemH);
 this.ready = ready;
 this.ev.poke('reset', 0);
 this.ev.poke('clk', 0);
 this.ev.poke('imem_ready', 1);
 this.ev.poke('dmem_ready', 1);
 this.ev.settle();
 this.blank = this.ev.snapshot();
 this.load({ segments: [] });
 }
 setReady(fn) { this.ready = fn; this.invalidate(); }
 invalidate() { this.cache = null; this.evCache = null; this.xCache = null; }
 load(program) {
 this.program = program;
 this.ev.restore(this.blank);
 for (const [h, exec] of [[this.imemH, true], [this.dmemH, false]]) {
 const wm = new WordMemory(h.size);
 for (const seg of program.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
 for (let i = 0; i < h.size; i++) h.set(i, wm.words[i]);
 }
 this.ev.poke('imem_ready', 1); this.ev.poke('dmem_ready', 1);
 this.ev.poke('reset', 1); this.ev.settle(); this.ev.clock(); this.ev.clock(); this.ev.poke('reset', 0); this.ev.settle();
 this.initial = this.ev.snapshot();
 this.reset();
 }
 reset() {
 this.ev.restore(this.initial);
 this.ev.settle();
 this.cycle = 0;
 this.halted = false;
 this.stop = null;
 this.haltPc = null;
 this.error = null;
 this.errorPc = null;
 this.stats = { ...STATS };
 this.output = [];
 this.outputDropped = 0;
 this.writeUndo = null;
 this.shadow = { mem: null, wb: null };
 this.retiredCount = 0;
 this.lastRet = null;
 this.history = [];
 this.dropped = 0;
 this.seqs = { id: 0, ex: 0, mem: 0, wb: 0 };
 this.ifSeq = 1;
 this.nextSeq = 2;
 this.trace = [];
 this.instances = new Map();
 this.instances.set(1, { kind: 'instr', ...this.fetched(this.ev.read('pc_if')) });
 this.invalidate();
 }
 fetched(pc) { return { pc: pc >>> 0, instr: pc & 3 ? 0 : this.imem.read(pc, 4) }; }
 get pc() { return this.ev.read('pc_if'); }
 get penalty() { return 2; }
 golden() {
 const d = Array.from(this.x);
 d.push(this.haltPc ?? 0, this.cycle);
 for (let i = 0; i < 64; i++) d.push(this.dmemH.get(i));
 return d;
 }
 get x() {
 if (!this.xCache) this.xCache = Uint32Array.from({ length: 32 }, (_, i) => this.rfH.get(i));
 return this.xCache;
 }
 get dataWords() { return this.dmem.words; }
 get outputText() { return String.fromCharCode(...this.output); }
 get lastRetirement() { return this.lastRet; }
 get last() { return this.history.length ? this.history[this.history.length - 1] : null; }
 signals() {
 if (this.cache) return this.cache;
 const r = this.ready ? this.ready(this.cycle) ?? {} : {};
 this.ev.poke('imem_ready', r.imem === 0 ? 0 : 1);
 this.ev.poke('dmem_ready', r.dmem === 0 ? 0 : 1);
 this.ev.settle();
 const s = {};
 for (const n of NETS) s[n] = this.ev.read(n);
 this.cache = s;
 return s;
 }
 stagesOf(s) {
 return {
 IF: { valid: s.valid_if, ...this.fetched(s.pc_if) },
 ID: { valid: s.valid_id, pc: s.pc_id, instr: s.instr_id },
 EX: { valid: s.valid_ex, pc: s.pc_ex, instr: s.instr_ex },
 MEM: { valid: s.valid_mem, pc: s.pc_mem, instr: s.instr_mem },
 WB: { valid: s.valid_wb, pc: s.pc_wb, instr: s.instr_wb },
 };
 }
 get seq() { return { IF: this.ifSeq, ID: this.seqs.id, EX: this.seqs.ex, MEM: this.seqs.mem, WB: this.seqs.wb }; }
 evaluate() {
 if (this.evCache) return this.evCache;
 const s = this.signals();
 const sig = {};
 for (const n of this.signalNames) sig[n] = this.ev.read(n);
 this.evCache = { signals: sig, seq: this.seq, stages: this.stagesOf(s) };
 return this.evCache;
 }
 record() {
 const s = this.signals();
 return {
 ...this.seq, stages: this.stagesOf(s), stall_if: s.stall_if, stall_id: s.stall_id, flush_id: s.flush_id, flush_ex: s.flush_ex,
 PCSel_ex: s.PCSel_ex, fwd_sel_a: s.fwd_sel_a, fwd_sel_b: s.fwd_sel_b, lwStall: s.load_use,
 mem_stall: s.mem_stall, divStall: s.div_stall, imem_wait: s.imem_ready === 0 ? 1 : 0, event: s.event_wb, stop: s.stop_wb,
 jump: s.Jump_ex, taken: s.BranchTaken_ex,
 };
 }
 instance(seq) { return this.instances.get(seq) ?? null; }
 recordAt(k) { return k === this.cycle ? this.record() : this.trace[k] ?? null; }
 stopMessage(event, s) {
 const pc = s.pc_wb; const insn = s.instr_wb;
 switch (event) {
 case EVENT.ecall: return unsupportedEcall(PROCESSOR_NAME, this.rfH.get(17), RV32IM_SERVES);
 case EVENT.illegal: return `unsupported instruction ${h8(insn)} at ${h8(pc)}`;
 case EVENT.ifault: return `misaligned instruction fetch at ${h8(pc)}`;
 default: return `misaligned ${sizeOf(insn)}-byte access at ${h8(s.exres_wb)} (instruction ${h8(insn)} at ${h8(pc)})`;
 }
 }
 dataByte(addr) { return this.dmem.readByte(addr >>> 0); }
 consoleWrite() {
 const fd = this.rfH.get(10); const buf = this.rfH.get(11); const n = this.rfH.get(12);
 if (fd !== 1 && fd !== 2) return `write to unsupported file descriptor ${fd}`;
 for (let k = 0; k < n; k++) this.output.push(this.dataByte((buf + k) >>> 0));
 let cut = null;
 if (this.output.length > 2 * OUTPUT_KEEP) {
 const drop = this.output.length - OUTPUT_KEEP;
 cut = this.output.splice(0, drop);
 this.outputDropped += drop;
 }
 this.writeUndo = { n, cut };
 return null;
 }
 step() {
 if (this.halted) return 'halt';
 if (this.error) return 'error';
 const s = this.signals();
 const valid = s.valid_wb === 1;
 const event = s.event_wb;
 if (valid && event !== EVENT.none && event !== EVENT.write) {
 this.errorPc = s.pc_wb;
 if (event === EVENT.halt) {
 this.halted = true;
 this.stop = stopKind(s.instr_wb, 93) ?? 'halt';
 this.haltPc = s.pc_wb;
 return 'halt';
 }
 this.error = this.stopMessage(event, s);
 return 'error';
 }
 const keep = this.historyLimit > 0;
 const rec = keep ? {
 ff: this.ev.snapshot().flipFlops, seqs: this.seqs, ifSeq: this.ifSeq, nextSeq: this.nextSeq, stats: { ...this.stats }, shadow: this.shadow,
 retiredCount: this.retiredCount, lastRet: this.lastRet, rd: -1, old: 0, mem: -1, memOld: 0, write: null, outDropped: this.outputDropped,
 } : null;
 if (valid && event === EVENT.write) {
 const bad = this.consoleWrite();
 if (bad) { this.error = bad; this.errorPc = s.pc_wb; return 'error'; }
 if (keep) rec.write = this.writeUndo;
 }
 this.trace[this.cycle] = this.record();
 const sh = this.shadow;
 let retire = null;
 if (valid) {
 const we = s.RegWrite_wb === 1 && s.rd_wb !== 0;
 retire = { order: this.retiredCount, pc: s.pc_wb >>> 0, insn: s.instr_wb >>> 0, pcNext: (sh.wb?.pcNext ?? 0) >>> 0, rd: we ? s.rd_wb : 0, rdWdata: we ? s.result_wb >>> 0 : 0,
 ...(sh.wb?.acc ?? NO_ACCESS), cycle: this.cycle };
 }
 let nextShadow;
 if (s.mem_stall) nextShadow = { mem: sh.mem, wb: null };
 else {
 let acc = NO_ACCESS;
 if (s.MemWrite_mem || s.MemRead_mem) {
 const size = sizeOf(s.instr_mem); const addr = s.exres_mem >>> 0;
 const mask = ((1 << size) - 1) << (addr & 3);
 acc = s.MemWrite_mem
 ? { memAddr: addr, memRmask: 0, memRdata: 0, memWmask: mask, memWdata: (size === 4 ? s.store_data_mem : s.store_data_mem & ((1 << (8 * size)) - 1)) >>> 0 }
 : { memAddr: addr, memRmask: mask, memRdata: s.rdata_mem >>> 0, memWmask: 0, memWdata: 0 };
 }
 nextShadow = { mem: s.valid_ex === 1 && !s.clear_mem ? { pcNext: s.pc_redirect_ex } : null, wb: sh.mem ? { pcNext: sh.mem.pcNext, acc } : null };
 }
 const st = this.stats;
 if (retire) st.retired += 1;
 if (s.imem_ready === 0) st.imemWait += 1;
 if (s.mem_stall) st.dmemWait += 1;
 if (s.div_stall) st.divStall += 1;
 if (s.stall_if && s.load_use) st.loadUse += 1;
 if (s.PCSel_ex && s.valid_ex && s.adv_en) st.redirects += 1;
 if (s.adv_en) st.flushed += s.flush_id + s.flush_ex;
 if (keep) {
 if (s.reg_we) { rec.rd = s.rd_wb; rec.old = this.rfH.get(s.rd_wb); }
 if (s.mem_we) { rec.mem = this.dmem.index(s.exres_mem); rec.memOld = this.dmemH.get(rec.mem); }
 }
 const q = this.seqs;
 const seqs = { wb: s.mem_stall ? 0 : q.mem, mem: s.clear_mem ? 0 : s.adv_en ? q.ex : q.mem, ex: q.ex, id: q.id };
 if (s.clear_ex) {
 let seq = 0;
 if (s.stall_id) {
 seq = this.nextSeq++;
 this.instances.set(seq, { kind: 'bubble', pc: s.pc_id >>> 0, instr: 0 });
 }
 seqs.ex = seq;
 } else if (s.adv_en) seqs.ex = q.id;
 if (s.clear_id) seqs.id = 0;
 else if (s.id_en) seqs.id = s.valid_if ? this.ifSeq : 0;
 const fetchedNow = Boolean(s.pc_en) || (s.id_en && s.valid_if && !s.clear_id);
 this.ev.clock();
 this.shadow = nextShadow;
 if (retire) { this.retiredCount += 1; this.lastRet = retire; }
 this.seqs = seqs;
 if (fetchedNow) {
 this.ifSeq = this.nextSeq++;
 if (!this.instances.has(this.ifSeq)) this.instances.set(this.ifSeq, { kind: 'instr', ...this.fetched(this.ev.read('pc_if')) });
 }
 this.cycle += 1;
 if (keep) {
 this.history.push(rec);
 if (this.history.length > this.historyLimit) {
 this.history.splice(0, this.history.length - this.historyLimit);
 this.dropped += 1;
 }
 } else this.dropped += 1;
 this.invalidate();
 return 'step';
 }
 back() {
 if (this.error || this.halted) {
 this.error = null; this.halted = false; this.stop = null; this.haltPc = null; this.errorPc = null;
 this.invalidate();
 return true;
 }
 const r = this.history.pop();
 if (!r) return false;
 if (r.mem >= 0) this.dmemH.set(r.mem, r.memOld);
 if (r.rd >= 0) this.rfH.set(r.rd, r.old);
 const state = this.ev.snapshot();
 state.flipFlops = r.ff;
 this.ev.restore(state);
 this.ev.settle();
 Object.assign(this, { seqs: r.seqs, ifSeq: r.ifSeq, nextSeq: r.nextSeq, stats: r.stats, shadow: r.shadow, retiredCount: r.retiredCount, lastRet: r.lastRet });
 if (r.write) {
 const full = r.write.cut ? r.write.cut.concat(this.output) : this.output;
 full.length -= r.write.n;
 this.output = full;
 }
 this.outputDropped = r.outDropped;
 this.cycle -= 1;
 this.invalidate();
 return true;
 }
 run(limit = 100_000, onRetire = null) {
 for (;;) {
 if (this.cycle >= limit) throw new Error(`no stop within ${limit} cycles`);
 const before = this.lastRet;
 const r = this.step();
 if (onRetire && this.lastRet !== before) onRetire(this.lastRet);
 if (r !== 'step') return r;
 }
 }
}
export function designFrom(design) {
 const netlist = lower(design, LIBRARY, DESIGN_OPTIONS);
 const netNames = design.hardware.nets.map((n) => n.name);
 let pathGeom = null; let pathModel = null;
 return {
 design,
 netlist,
 name: design.hardware?.name ?? 'design',
 create: (options) => new DesignRv32im(netlist, design, options),
 emit: () => emitSystemVerilog(design, LIBRARY),
 activePaths(model, geom) {
 if (pathGeom !== geom) { pathGeom = geom; pathModel = designPaths(design, LIBRARY, geom); }
 return pathModel.activeAhead(valuesAhead(model.ev, netNames, 6));
 },
 };
}
const loading = new Map();
export function loadDesign(entry = 'riscv-rv32im', base = BASE, fetchFn = undefined) {
 const file = RV32IM_DESIGN_FILES[entry];
 if (!file) return Promise.reject(new Error(`${entry}: not the RV32IM design`));
 const key = fetchFn ? null : entry;
 if (key === null || !loading.has(key)) {
 const p = (async () => designFrom(await fetchDesignFile(file, base, fetchFn)))();
 if (key === null) return p;
 loading.set(key, p.catch((e) => { loading.delete(key); throw e; }));
 }
 return loading.get(key);
}
