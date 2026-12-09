// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { Evaluator } from '../../hdl/evaluator.js';
import { LIBRARY } from '../../hdl/library.js';
import { lower } from '../../hdl/lower.js';
import { emitSystemVerilog } from '../../hdl/emit-sv.js';
import { fetchDesignFile } from '../../hdl/design-overlay.js';
import { OUTPUT_KEEP } from '../contract.js';
import { SIGNALS, controlWord } from './bus-model.js';
import { memoryImage, MEMORY_BYTES } from './language.js';
import { SAP1_STRINGS as S } from './strings.js';
export const SAP1_DESIGN_FILES = Object.freeze({ sap1: 'content/sap-1/designs/sap1.json' });
const BASE = new URL('../../../', import.meta.url);
const DRIVERS = Object.freeze([['Ep', 'PC'], ['CE', 'RAM'], ['Ei', 'IR'], ['Ea', 'A'], ['Eu', 'ALU']]);
const REGS = Object.freeze(['A', 'B', 'OUT', 'PC', 'IR', 'MAR']);
const NETS = Object.freeze([...REGS, 'T', 'bus', 'conflict', 'HLT', 'error', 'op', ...SIGNALS.map((s) => s.name)]);
export const SAP1_NETS = NETS;
const JOURNAL_KEEP = 1_000_000;
export class DesignSap1 {
 constructor(netlist, design, program = null) {
 this.design = design;
 this.ev = new Evaluator(netlist);
 for (const net of NETS) {
 try { this.ev.read(net); } catch { throw new Error(`The design has no net ${net}, which the SAP-1 runner reads: it is not a design of this computer.`); }
 }
 const ram = this.ev.memories.get('ram');
 if (!ram || ram.size !== MEMORY_BYTES || ram.width !== 8) throw new Error(`The design has no memory ram of ${MEMORY_BYTES} bytes.`);
 this.ram = ram;
 this.ev.poke('reset', 0);
 this.ev.poke('clk', 0);
 this.ev.settle();
 this.blank = this.ev.snapshot();
 this.load(program);
 }
 load(program) {
 if (program && (program.entry ?? 0) !== 0) throw new Error('A SAP-1 program starts at address 0.');
 this.program = program;
 this.ev.restore(this.blank);
 const image = program ? memoryImage(program) : new Uint8Array(MEMORY_BYTES);
 for (let i = 0; i < MEMORY_BYTES; i++) this.ram.set(i, image[i]);
 this.ev.poke('reset', 1); this.ev.settle(); this.ev.clock(); this.ev.poke('reset', 0); this.ev.settle();
 this.initial = this.ev.snapshot();
 this.reset();
 }
 reset() {
 this.ev.restore(this.initial);
 this.ev.settle();
 this.cycle = 0;
 this.retired = 0;
 this.halted = false;
 this.haltT = 0;
 this.error = null;
 this.instrPc = 0;
 this.last = null;
 this.output = '';
 this.outBase = 0;
 this.journal = [];
 }
 get regs() { return Object.fromEntries(REGS.map((r) => [r, this.ev.read(r)])); }
 get t() {
 if (this.halted && this.haltT) return this.haltT;
 const v = this.ev.read('T');
 for (let k = 0; k < 6; k++) if (v === 1 << k) return k + 1;
 return 0;
 }
 get mem() { return Uint8Array.from({ length: MEMORY_BYTES }, (_, i) => this.ram.get(i)); }
 evaluate() {
 const ev = this.ev;
 const on = (n) => ev.read(n) === 1;
 const signals = SIGNALS.map((s) => s.name).filter(on);
 const d = DRIVERS.find(([e]) => on(e));
 const bus = d ? ev.read('bus') : null;
 const driver = d ? d[1] : null;
 const value = ev.read('bus');
 const loads = [];
 if (on('Lm')) loads.push(['MAR', value & 0xf]);
 if (on('Li')) loads.push(['IR', value]);
 if (on('La')) loads.push(['A', value]);
 if (on('Lb')) loads.push(['B', value]);
 if (on('Lo')) loads.push(['OUT', value]);
 if (on('Cp')) loads.push(['PC', (ev.read('PC') + 1) & 0xf]);
 return { t: this.t, signals, bus, driver, loads, word: controlWord(signals), conflict: ev.read('conflict') === 1 };
 }
 step() {
 if (this.halted) return this.error ? 'error' : 'halt';
 const ev = this.ev;
 if (ev.read('error') === 1) {
 this.error = S.engine.badOpcode(ev.read('op'), this.instrPc);
 this.halted = true;
 return 'error';
 }
 this.journal.push({ state: ev.snapshot(), cycle: this.cycle, retired: this.retired, instrPc: this.instrPc, last: this.last, output: this.outBase + this.output.length });
 if (this.journal.length > 2 * JOURNAL_KEEP) this.journal.splice(0, JOURNAL_KEEP);
 const e = this.evaluate();
 ev.clock();
 const halt = e.t === 3 && ev.read('HLT') === 1;
 this.cycle += 1;
 this.last = e;
 if (e.loads.some(([id]) => id === 'OUT')) {
 this.output += S.engine.out(ev.read('OUT'));
 if (this.output.length > 2 * OUTPUT_KEEP) { const drop = this.output.length - OUTPUT_KEEP; this.output = this.output.slice(drop); this.outBase += drop; }
 }
 if (halt) { this.halted = true; this.haltT = 3; this.retired += 1; return 'halt'; }
 if (e.t === 6) { this.retired += 1; this.instrPc = ev.read('PC'); }
 return 'step';
 }
 back() {
 if (this.error) { this.error = null; this.halted = false; return true; }
 const j = this.journal.pop();
 if (!j) return false;
 this.ev.restore(j.state);
 this.ev.settle();
 Object.assign(this, { cycle: j.cycle, retired: j.retired, instrPc: j.instrPc, last: j.last });
 if (j.output >= this.outBase) this.output = this.output.slice(0, j.output - this.outBase);
 else { this.output = ''; this.outBase = j.output; }
 this.halted = false;
 this.haltT = 0;
 return true;
 }
 stepInstruction() {
 let r = this.step();
 while (r === 'step' && this.t !== 1) r = this.step();
 return r;
 }
 backInstruction() {
 if (!this.back()) return false;
 while (this.t !== 1 && this.back());
 return true;
 }
}
export function designFrom(design) {
 const netlist = lower(design, LIBRARY);
 return {
 design,
 netlist,
 name: design.hardware?.name ?? 'design',
 create: (program = null) => new DesignSap1(netlist, design, program),
 emit: () => emitSystemVerilog(design, LIBRARY),
 };
}
const loading = new Map();
export function loadDesign(entry = 'sap1', base = BASE, fetchFn = undefined) {
 const file = SAP1_DESIGN_FILES[entry];
 if (!file) return Promise.reject(new Error(`${entry}: not a SAP-1 design`));
 const key = fetchFn ? null : entry;
 if (key === null || !loading.has(key)) {
 const p = (async () => designFrom(await fetchDesignFile(file, base, fetchFn)))();
 if (key === null) return p;
 loading.set(key, p.catch((e) => { loading.delete(key); throw e; }));
 }
 return loading.get(key);
}
