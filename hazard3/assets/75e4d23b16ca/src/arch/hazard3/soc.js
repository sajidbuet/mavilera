// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { Evaluator } from '../../hdl/evaluator.js';
import { BINDINGS_FORMAT } from '../../hdl/imported.js';
import { PROFILES } from '../../core/profiles.js';
import { HALT_WORD } from '../../isa/encoding.js';
export const H3_TOP = 'h3_soc';
export const MEM_WORDS = 8192;
export const CONSOLE = 0x80000000;
export const EXIT = 0x80000004;
export const STOP_BASE = 0xffff0000;
export const H3_PROFILE = Object.freeze({
 id: 'hazard3', chapter: null, processor: 'Hazard3 (RV32IM)', isa: new Set(PROFILES.iss.isa),
 menu: false, textBase: 0x00000000, dataBase: 0x00004000, stackTop: null, memory: 'unified', words: MEM_WORDS,
});
const C = 'cpu.core.';
export const NETS = Object.freeze({
 regWen: `${C}regs.wen`, regAddr: `${C}regs.waddr`, regData: `${C}regs.wdata`,
 xInstr: `${C}fd_cir`, xRet: `${C}x_instr_ret`, xPc: `${C}d_pc`,
 mcauseCode: `${C}csr_u.mcause_code`, mcauseIrq: `${C}csr_u.mcause_irq`, mepc: `${C}csr_u.mepc`,
 storeEn: 'dph_sram_w', storeIdx: 'dph_idx', storeMask: 'dph_mask', hwdata: 'hwdata',
});
export const H3_KEEP = Object.freeze(Object.values(NETS).filter((n) => n.includes('.')));
export const H3_BINDINGS = Object.freeze({
 format: BINDINGS_FORMAT, top: H3_TOP, clock: 'clk', reset: { name: 'rst_n', active: 0 }, resetCycles: 2, inputs: {},
 signals: [
 { path: NETS.xPc, width: 32, name: 'X pc', format: 'hex' },
 { path: NETS.xInstr, width: 32, name: 'X instruction', format: 'hex' },
 { path: NETS.regWen, width: 1, name: 'register write', format: 'unsigned' },
 { path: NETS.regAddr, width: 5, name: 'register', format: 'unsigned' },
 { path: NETS.regData, width: 32, name: 'register value', format: 'hex' },
 { path: 'tx_valid', width: 1, name: 'console write', format: 'unsigned' },
 { path: 'tx_data', width: 8, name: 'console byte', format: 'hex' },
 { path: 'fetch_stop', width: 1, name: 'trap not handled', format: 'unsigned' },
 ],
});
export const CAUSES = Object.freeze({
 0: 'instruction address misaligned', 1: 'instruction access fault', 2: 'illegal instruction', 3: 'breakpoint',
 4: 'load address misaligned', 5: 'load access fault', 6: 'store/AMO address misaligned', 7: 'store/AMO access fault',
 11: 'environment call from M-mode',
});
export class H3Run {
 constructor(netlist) {
 this.ev = new Evaluator(netlist, H3_TOP);
 const mems = [...this.ev.memories.values()];
 this.sram = this.ev.memories.get('mem') ?? mems.find((m) => m.size === MEM_WORDS && m.width === 32);
 this.regs = mems.find((m) => m.size === 32 && m.width === 32 && m.name.includes('regs'));
 if (!this.sram || !this.regs) throw new Error(`h3_soc: SRAM or register file not found among memories ${mems.map((m) => m.name).join(', ')}`);
 for (const n of Object.values(NETS)) this.ev.read(n);
 this.reset();
 }
 reset() {
 this.regs.fill(0);
 this.ev.poke('rst_n', 0); this.ev.settle(); this.ev.clock(); this.ev.clock();
 this.ev.poke('rst_n', 1); this.ev.settle();
 this.cycle = 0; this.stop = null; this.output = []; this.pendingStop = null;
 }
 load(program) {
 this.sram.fill(0);
 for (const seg of program.segments) {
 seg.bytes.forEach((b, k) => {
 const a = seg.address + k; const i = a >>> 2;
 if (i >= MEM_WORDS) throw new RangeError(`program byte at 0x${a.toString(16)} is outside the SRAM (${MEM_WORDS * 4} bytes)`);
 const sh = (a & 3) * 8;
 this.sram.set(i, ((this.sram.get(i) & ~(0xff << sh)) | (b << sh)) >>> 0);
 });
 }
 this.reset();
 }
 get x() { const out = new Uint32Array(32); for (let i = 1; i < 32; i++) out[i] = this.regs.get(i); return out; }
 step() {
 if (this.stop) return null;
 const ev = this.ev; const r = (n) => ev.read(n);
 const e = { cycle: this.cycle };
 if (r('fetch_stop')) {
 ev.clock();
 this.cycle += 1;
 this.stop = { kind: 'trap', cause: r(NETS.mcauseCode), irq: r(NETS.mcauseIrq), pc: r(NETS.mepc), a7: this.regs.get(17) };
 return e;
 }
 if (r(NETS.regWen) && r(NETS.regAddr) !== 0) e.reg = { rd: r(NETS.regAddr), value: r(NETS.regData) };
 if (r(NETS.storeEn)) e.store = { addr: r(NETS.storeIdx) * 4, mask: r(NETS.storeMask), data: r(NETS.hwdata) };
 if (r('tx_valid')) { e.tx = r('tx_data'); this.output.push(e.tx); }
 if (r('exit_valid')) this.pendingStop = { kind: 'exit', code: r('exit_code') };
 else if (r(NETS.xRet) && r(NETS.xInstr) === HALT_WORD) this.pendingStop = { kind: 'halt', pc: r(NETS.xPc) };
 ev.clock();
 this.cycle += 1;
 if (this.pendingStop) { this.stop = this.pendingStop; this.pendingStop = null; }
 return e;
 }
 run(limit = 100000) {
 while (!this.stop && this.cycle < limit) this.step();
 this.stop ??= { kind: 'limit' };
 return this.stop;
 }
}
