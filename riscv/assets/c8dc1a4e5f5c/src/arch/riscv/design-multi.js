// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { fetchDesignFile } from '../../hdl/design-overlay.js';
import { WordMemory } from '../../core/memory.js';
import { PROFILES } from '../../core/profiles.js';
import { ECALL_WORD, stopKind, unsupportedEcall, decodeMnemonic } from '../../isa/encoding.js';
import { buildDecoders } from '../../uarch/single.js';
import { MULTI_SIGNALS } from '../../uarch/signals.js';
import { DESIGN_OPTIONS, DesignMemory, h8 } from './design-single.js';
import { fsmProblems, fsmSpec } from './design-fsm.js';
export const MULTI_DESIGN_FILES = Object.freeze({ 'riscv-multi': 'content/designs/riscv-multi.json', 'riscv-multi-m': 'content/designs/riscv-multi-m.overlay.json' });
const BASE = new URL('../../../', import.meta.url);
function stateNames(design) {
 const cols = design?.hardware?.tables?.fsm_outputs?.columns;
 if (!Array.isArray(cols) || !cols.length) throw new Error('The design has no state-output table (fsm_outputs), so the state of the controller cannot be named.');
 const names = [];
 for (const c of cols) names[c.code] = c.state;
 return { names, order: cols.map((c) => c.state) };
}
export class DesignMulticycle {
 constructor(netlist, design, { historyLimit = 100_000 } = {}) {
 const isa = design?.hardware?.isa;
 if (!Array.isArray(isa) || !isa.length) {
 throw new Error('The design declares no instruction set (hardware.isa, the sorted list of the mnemonics it implements), so it cannot be run or compared: add the list to the design.');
 }
 this.dec = buildDecoders(design.hardware.tables);
 const st = stateNames(design);
 this.stateName = st.names;
 this.stateIndex = new Map(st.order.map((n, i) => [n, i]));
 this.fsm = fsmSpec(design);
 this.isa = new Set(isa);
 this.historyLimit = historyLimit;
 this.memsys = null;
 this.jalrAvailable = this.stateIndex.has('JALR');
 this.jalr = this.jalrAvailable;
 this.words = PROFILES.ch07.words;
 this.ev = new Evaluator(netlist);
 for (const net of ['pc', 'ir', 'instr_pc', 'rs1_q', 'rs2_q', 'alu_q', 'mdr', ...MULTI_SIGNALS.map((d) => d.name)]) {
 try { this.ev.read(net); } catch { throw new Error(`The design has no net ${net}, which the multicycle view reads: it is not a multicycle design of this processor.`); }
 }
 const mem = (name, size) => {
 const h = this.ev.memories.get(name);
 if (!h || h.size !== size) throw new Error(`The design has no memory ${name} of ${size} words.`);
 return h;
 };
 this.memH = mem('mem', this.words);
 this.rfH = mem('rf', 32);
 this.mem = new DesignMemory(this.memH);
 this.imem = this.mem;
 this.ev.poke('reset', 0);
 this.ev.poke('clk', 0);
 this.ev.settle();
 this.blank = this.ev.snapshot();
 this.load({ segments: [] });
 }
 load(program) {
 this.program = program;
 this.ev.restore(this.blank);
 const wm = new WordMemory(this.memH.size);
 for (const seg of program.segments) wm.loadBytes(seg.address, seg.bytes);
 for (let i = 0; i < this.memH.size; i++) this.memH.set(i, wm.words[i]);
 this.ev.poke('reset', 1); this.ev.settle(); this.ev.clock(); this.ev.clock(); this.ev.poke('reset', 0); this.ev.settle();
 this.initial = this.ev.snapshot();
 this.reset();
 }
 reset() {
 this.ev.restore(this.initial);
 this.ev.settle();
 this.cycle = 0;
 this.retired = 0;
 this.halted = false;
 this.haltPc = null;
 this.error = null;
 this.history = [];
 this.dropped = 0;
 this.cache = null;
 this.xCache = null;
 this.pending = this.freshPending();
 this.lastRet = null;
 }
 get pc() { return this.ev.read('pc'); }
 get ir() { return this.ev.read('ir'); }
 get instr_pc() { return this.ev.read('instr_pc'); }
 get rs1_q() { return this.ev.read('rs1_q'); }
 get rs2_q() { return this.ev.read('rs2_q'); }
 get alu_q() { return this.ev.read('alu_q'); }
 get mdr() { return this.ev.read('mdr'); }
 get state() { return this.stateName[this.ev.read('state')]; }
 get x() {
 if (!this.xCache) this.xCache = Uint32Array.from({ length: 32 }, (_, i) => this.rfH.get(i));
 return this.xCache;
 }
 get instrAddress() {
 return this.state === 'FETCH' ? this.pc : this.instr_pc;
 }
 evaluate() {
 if (this.cache) return this.cache;
 const s = {};
 for (const d of MULTI_SIGNALS) s[d.name] = this.ev.read(d.name);
 const m = this.dec.main(s.op);
 const ad = this.dec.alu(s.ALUOp, (s.op >>> 5) & 1, s.funct3, s.instr30);
 const br = this.dec.branch(s.funct3, s);
 const state = this.stateName[s.state];
 const next = this.stateName[s.next];
 this.cache = {
 signals: s,
 state,
 next,
 cls: m.cls,
 rows: { state: this.stateIndex.get(state) ?? -1, alu: ad.index, branch: s.Branch ? br.index : -1 },
 mnemonic: decodeMnemonic(s.ir),
 halt: state === 'FETCH' && stopKind(s.rdata, this.rfH.get(17)) !== null,
 };
 return this.cache;
 }
 freshPending() {
 return { rd: 0, rdWdata: 0, memAddr: 0, memRmask: 0, memRdata: 0, memWmask: 0, memWdata: 0 };
 }
 step() {
 if (this.halted) return 'halt';
 if (this.error) return 'error';
 const c = this.evaluate();
 const s = c.signals;
 if (c.halt) { this.halted = true; this.haltPc = this.pc; return 'halt'; }
 if (c.state === 'DECODE' && s.ir === ECALL_WORD) { this.error = unsupportedEcall('multicycle', this.rfH.get(17)); return 'error'; }
 if (c.state === 'DECODE' && (!c.mnemonic || !this.isa.has(c.mnemonic))) {
 this.error = c.mnemonic === 'jalr'
 ? `jalr at ${h8(s.instr_pc)}: this multicycle design has no state for jalr`
 : `instruction ${h8(s.ir)} at ${h8(s.instr_pc)} is not implemented by the multicycle processor`;
 return 'error';
 }
 if (c.state === 'ADDR' && (s.alu_y & 3)) {
 this.error = `misaligned 4-byte access at ${h8(s.alu_y)} (instruction ${h8(s.ir)} at ${h8(s.instr_pc)})`;
 return 'error';
 }
 const rec = { state: c.state, pc: s.pc, ir: s.ir, instr_pc: s.instr_pc, rs1_q: s.rs1_q, rs2_q: s.rs2_q, alu_q: s.alu_q, mdr: s.mdr,
 at: this.instrAddress, rd: 0, old: 0, mem: -1, memOld: 0, done: c.next === 'FETCH', ff: this.historyLimit > 0 ? this.ev.snapshot().flipFlops : null };
 const before = this.pending;
 const pending = { ...before };
 if (s.RegWrite && s.rd !== 0) { rec.rd = s.rd; rec.old = this.rfH.get(s.rd); pending.rd = s.rd; pending.rdWdata = s.result >>> 0; }
 if (s.MemWrite) {
 rec.mem = s.addr;
 rec.memOld = this.memH.get(this.mem.index(s.addr));
 Object.assign(pending, { memAddr: s.addr >>> 0, memWmask: 0b1111, memWdata: s.rs2_q >>> 0 });
 } else if (c.state === 'MEMRD') Object.assign(pending, { memAddr: s.addr >>> 0, memRmask: 0b1111, memRdata: s.rdata >>> 0 });
 rec.pendingBefore = before;
 const order = this.retired;
 this.ev.clock();
 this.cycle += 1;
 if (rec.done) {
 this.retired += 1;
 rec.retire = { order, pc: s.instr_pc >>> 0, insn: s.ir >>> 0, pcNext: this.pc >>> 0, ...pending };
 this.lastRet = rec.retire;
 this.pending = this.freshPending();
 } else this.pending = pending;
 this.history.push(rec);
 if (this.history.length > this.historyLimit) {
 this.history.splice(0, this.history.length - this.historyLimit);
 this.dropped += 1;
 }
 this.cache = null;
 this.xCache = null;
 return 'step';
 }
 get lastRetirement() {
 return this.lastRet;
 }
 back() {
 if (this.error) { this.error = null; this.cache = null; return true; }
 if (this.halted) { this.halted = false; this.haltPc = null; return true; }
 const r = this.history.pop();
 if (!r) return false;
 if (r.mem >= 0) this.memH.set(this.mem.index(r.mem), r.memOld);
 if (r.rd) this.rfH.set(r.rd, r.old);
 const state = this.ev.snapshot();
 state.flipFlops = r.ff;
 this.ev.restore(state);
 this.ev.settle();
 this.cycle -= 1;
 if (r.done) this.retired -= 1;
 this.pending = r.pendingBefore;
 this.lastRet = null;
 for (let i = this.history.length - 1; i >= 0 && !this.lastRet; i--) this.lastRet = this.history[i].retire ?? null;
 this.cache = null;
 this.xCache = null;
 return true;
 }
 stepInstruction() {
 let r;
 do r = this.step(); while (r === 'step' && this.state !== 'FETCH');
 return r;
 }
 backInstruction() {
 if (!this.back()) return false;
 while (this.state !== 'FETCH' && this.back());
 return true;
 }
 get last() {
 return this.history.length ? this.history[this.history.length - 1] : null;
 }
 run(limit = 1_000_000) {
 for (;;) {
 if (this.cycle >= limit) throw new Error(`no halt within ${limit} cycles`);
 const r = this.step();
 if (r !== 'step') return r;
 }
 }
 golden() {
 const d = Array.from(this.x);
 d.push(this.haltPc ?? this.instrAddress, this.retired, this.cycle);
 for (let i = 0; i < this.words; i++) d.push(this.memH.get(i));
 return d;
 }
}
export function designFrom(design) {
 const bad = fsmProblems(design).find((p) => p.severity === 'error');
 if (bad) throw new Error(bad.message);
 const netlist = lower(design, LIBRARY, DESIGN_OPTIONS);
 return {
 design,
 netlist,
 name: design.hardware?.name ?? 'design',
 create: (_tables, options) => new DesignMulticycle(netlist, design, options),
 emit: () => emitSystemVerilog(design, LIBRARY),
 };
}
const loading = new Map();
export function loadDesign(entry, base = BASE) {
 const file = MULTI_DESIGN_FILES[entry];
 if (!file) return Promise.reject(new Error(`${entry}: not a multicycle design`));
 if (!loading.has(entry)) {
 loading.set(entry, (async () => {
 return designFrom(await fetchDesignFile(file, base));
 })().catch((e) => { loading.delete(entry); throw e; }));
 }
 return loading.get(entry);
}
