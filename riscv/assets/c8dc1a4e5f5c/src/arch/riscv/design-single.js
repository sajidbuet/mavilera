// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { migrateDesign, validateDesign } from '../../hdl/design.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { WordMemory } from '../../core/memory.js';
import { PROFILES } from '../../core/profiles.js';
import { ECALL_WORD, OPCODE, stopKind, unsupportedEcall, decodeMnemonic } from '../../isa/encoding.js';
import { buildDecoders } from '../../uarch/single.js';
import { SINGLE_SIGNALS } from '../../uarch/signals.js';
import { fsmProblems } from './design-fsm.js';
const BASE = new URL('../../../', import.meta.url);
const DESIGN_FILE = 'content/designs/riscv-single.json';
export const DESIGN_OPTIONS = Object.freeze({ opcodes: Object.freeze(Object.values(OPCODE)) });
export const h8 = (v) => `0x${(v >>> 0).toString(16).padStart(8, '0')}`;
export function designProblems(design) {
 let problems;
 try { problems = validateDesign(design, LIBRARY, DESIGN_OPTIONS); } catch (e) {
 return [{ severity: 'error', code: 'invalid-design', message: `The design could not be checked: ${e.message}` }];
 }
 if (!Array.isArray(design?.hardware?.isa) || !design.hardware.isa.length) {
 problems = [...problems, { severity: 'error', code: 'no-isa', field: 'isa',
 message: 'The design declares no instruction set (hardware.isa, the sorted list of the mnemonics it implements), so it cannot be run: add the list to the design.' }];
 }
 try { problems = [...problems, ...fsmProblems(design)]; } catch { }
 return problems;
}
export class DesignMemory {
 constructor(handle) { this.h = handle; }
 index(addr) { return (addr >>> 2) & (this.h.size - 1); }
 readByte(addr) { return (this.h.get(this.index(addr)) >>> (8 * (addr & 3))) & 0xff; }
 read(addr, size) {
 if (size === 4) return this.h.get(this.index(addr));
 if (size === 2) return this.readByte(addr) | (this.readByte(addr + 1) << 8);
 return this.readByte(addr);
 }
 get words() { return Uint32Array.from({ length: this.h.size }, (_, i) => this.h.get(i)); }
}
export class DesignSingleCycle {
 constructor(netlist, design, { historyLimit = 100_000 } = {}) {
 const isa = design?.hardware?.isa;
 if (!Array.isArray(isa) || !isa.length) {
 throw new Error('The design declares no instruction set (hardware.isa, the sorted list of the mnemonics it implements), so it cannot be run or compared: add the list to the design.');
 }
 this.dec = buildDecoders(design.hardware.tables);
 this.isa = new Set(isa);
 this.historyLimit = historyLimit;
 this.memsys = null;
 this.ext = false;
 this.ev = new Evaluator(netlist);
 const mem = (name) => {
 const h = this.ev.memories.get(name);
 if (!h || h.size !== PROFILES.ch06.words && name !== 'rf') throw new Error(`The design has no memory ${name} of ${PROFILES.ch06.words} words.`);
 return h;
 };
 this.imemH = mem('imem');
 this.dmemH = mem('dm');
 this.rfH = mem('rf');
 this.dmem = new DesignMemory(this.dmemH);
 this.imem = new DesignMemory(this.imemH);
 this.ev.poke('reset', 0);
 this.ev.poke('clk', 0);
 this.ev.settle();
 this.blank = this.ev.snapshot();
 this.load({ segments: [] });
 }
 load(program) {
 this.program = program;
 this.ev.restore(this.blank);
 for (const [h, exec] of [[this.imemH, true], [this.dmemH, false]]) {
 const wm = new WordMemory(h.size);
 for (const seg of program.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
 for (let i = 0; i < h.size; i++) h.set(i, wm.words[i]);
 }
 this.ev.settle();
 this.initial = this.ev.snapshot();
 this.reset();
 }
 reset() {
 this.ev.restore(this.initial);
 this.ev.settle();
 this.cycle = 0;
 this.halted = false;
 this.error = null;
 this.history = [];
 this.dropped = 0;
 this.cache = null;
 this.xCache = null;
 this.lastRet = null;
 }
 get pc() { return this.ev.read('pc'); }
 get x() {
 if (!this.xCache) this.xCache = Uint32Array.from({ length: 32 }, (_, i) => this.rfH.get(i));
 return this.xCache;
 }
 evaluate() {
 if (this.cache) return this.cache;
 const s = {};
 for (const d of SINGLE_SIGNALS) { try { s[d.name] = this.ev.read(d.name); } catch { s[d.name] = 0; } }
 const m = this.dec.main(s.op);
 const ad = this.dec.alu(s.ALUOp, (s.op >>> 5) & 1, s.funct3, s.instr30);
 const br = this.dec.branch(s.funct3, s);
 this.cache = {
 signals: s,
 cls: m.cls,
 rows: { main: m.index, alu: ad.index, branch: s.Branch ? br.index : -1 },
 mnemonic: decodeMnemonic(s.instr),
 halt: stopKind(s.instr, this.rfH.get(17)) !== null,
 };
 return this.cache;
 }
 step() {
 if (this.halted) return 'halt';
 if (this.error) return 'error';
 const c = this.evaluate();
 const s = c.signals;
 if (c.halt) { this.halted = true; return 'halt'; }
 if (s.instr === ECALL_WORD) { this.error = unsupportedEcall('single-cycle', this.rfH.get(17)); return 'error'; }
 if (!c.mnemonic || !this.isa.has(c.mnemonic)) {
 this.error = `instruction ${h8(s.instr)} at ${h8(s.pc)} is not implemented by the single-cycle processor`;
 return 'error';
 }
 if ((c.mnemonic === 'lw' || c.mnemonic === 'sw') && (s.alu_y & 3)) {
 this.error = `misaligned 4-byte access at ${h8(s.alu_y)} (instruction ${h8(s.instr)} at ${h8(s.pc)})`;
 return 'error';
 }
 const rec = { pc: s.pc, rd: 0, old: 0, mem: -1, memOld: 0, ff: this.historyLimit > 0 ? this.ev.snapshot().flipFlops : null };
 if (s.RegWrite && s.rd !== 0) { rec.rd = s.rd; rec.old = this.rfH.get(s.rd); }
 if (s.MemWrite) { rec.mem = s.alu_y; rec.memOld = this.dmemH.get(this.dmem.index(s.alu_y)); }
 if (s.MemWrite || s.ResultSel === 1) rec.acc = { addr: s.alu_y >>> 0, write: Boolean(s.MemWrite), value: (s.MemWrite ? s.rs2_val : s.rdata) >>> 0 };
 rec.retire = this.retirementRecord(s);
 this.ev.clock();
 this.cycle += 1;
 this.lastRet = rec.retire;
 this.history.push(rec);
 if (this.history.length > this.historyLimit) {
 this.history.splice(0, this.history.length - this.historyLimit);
 this.dropped += 1;
 }
 this.cache = null;
 this.xCache = null;
 return 'step';
 }
 retirementRecord(s) {
 const we = this.ev.read('reg_we') && s.rd !== 0;
 const w = Boolean(this.ev.read('mem_we'));
 const r = !w && s.ResultSel === 1;
 return {
 order: this.cycle, pc: s.pc >>> 0, insn: s.instr >>> 0, pcNext: this.ev.read('pc_next') >>> 0,
 rd: we ? s.rd : 0, rdWdata: we ? s.result >>> 0 : 0,
 memAddr: w || r ? s.alu_y >>> 0 : 0,
 memRmask: r ? 0b1111 : 0, memRdata: r ? s.rdata >>> 0 : 0,
 memWmask: w ? 0b1111 : 0, memWdata: w ? s.rs2_val >>> 0 : 0,
 };
 }
 get lastRetirement() {
 return this.lastRet;
 }
 back() {
 if (this.error) { this.error = null; this.cache = null; return true; }
 if (this.halted) { this.halted = false; return true; }
 const r = this.history.pop();
 if (!r) return false;
 if (r.mem >= 0) this.dmemH.set(this.dmem.index(r.mem), r.memOld);
 if (r.rd) this.rfH.set(r.rd, r.old);
 const state = this.ev.snapshot();
 state.flipFlops = r.ff;
 this.ev.restore(state);
 this.ev.settle();
 this.cycle -= 1;
 this.lastRet = this.history.length ? this.history[this.history.length - 1].retire : null;
 this.cache = null;
 this.xCache = null;
 return true;
 }
 get last() {
 return this.history.length ? this.history[this.history.length - 1] : null;
 }
 run(limit = 100_000) {
 for (;;) {
 if (this.cycle >= limit) throw new Error(`no halt within ${limit} cycles`);
 const r = this.step();
 if (r !== 'step') return r;
 }
 }
 golden() {
 const d = Array.from(this.x);
 d.push(this.pc, this.cycle);
 for (let i = 0; i < 64; i++) d.push(this.dmemH.get(i));
 return d;
 }
}
export function createDesignProcessor(design, options) {
 return new DesignSingleCycle(lower(design, LIBRARY, DESIGN_OPTIONS), design, options);
}
let loading = null;
export function loadDesign(tables, base = BASE) {
 loading ??= (async () => {
 const r = await fetch(new URL(DESIGN_FILE, base));
 if (!r.ok) throw new Error(`${DESIGN_FILE}: ${r.status}`);
 return designFrom(migrateDesign(await r.json(), tables, { isa: PROFILES.ch06.isa }));
 })().catch((e) => { loading = null; throw e; });
 return loading;
}
export function designFrom(design) {
 const netlist = lower(design, LIBRARY, DESIGN_OPTIONS);
 return {
 design,
 netlist,
 name: design.hardware?.name ?? 'design',
 create: (_tables, options) => new DesignSingleCycle(netlist, design, options),
 emit: () => emitSystemVerilog(design, LIBRARY),
 };
}
export function systemVerilogFile(emitted, header) {
 return `${header.join('\n')}\n\n${emitted.files.map((f) => `// ---- file: ${f.name} ----\n${f.text}`).join('\n')}`;
}
