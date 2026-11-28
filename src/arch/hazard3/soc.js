// soc.js -- Hazard3 in the application's own system (src/arch/hazard3/rtl/h3_soc.v) run on the Design Studio's evaluator (HDL Design
// Studio DS-7, roadmap §9.9 step 1; decisions F1, F4): the machine profile the assembler and the instruction-level simulator take for it,
// the nets the elaboration keeps (opt removes every other name, F4), the bindings manifest of src/hdl/imported.js, and H3Run, which writes
// a program into the SRAM, holds the reset, and clocks the system one cycle at a time, reporting what each cycle did: the register file's
// write (Hazard3 v1.1.1's hazard3_cpu_1port has no trace port; the write port of hazard3_regfile_1w2r is read), the SRAM store, the
// console byte, and the stop.
//
// Stops: `jal x0, 0` taken by X (a halt, as the instruction-level simulator's rule: the instruction is not counted, nothing after it runs);
// a store to EXIT; a fetch from the STOP region (mtvec's reset value: a trap that no handler of the program took), with mcause and mepc
// read from the CSR file. Hazard3 traps where the instruction-level simulator of profile iss stops: ebreak (cause 3) and ecall (cause 11;
// a7 = 93 is the simulator's exit), a misaligned load or store (4, 6), an illegal instruction (2), an access outside the memory map (5, 7).
// No DOM, no Node-only API.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Evaluator } from '../../hdl/evaluator.js';
import { BINDINGS_FORMAT } from '../../hdl/imported.js';
import { PROFILES } from '../../core/profiles.js';
import { HALT_WORD } from '../../isa/encoding.js';

export const H3_TOP = 'h3_soc';
export const MEM_WORDS = 8192; // h3_soc's default MEM_WORDS: 32 KiB
export const CONSOLE = 0x80000000;
export const EXIT = 0x80000004;
export const STOP_BASE = 0xffff0000; // MTVEC_INIT

/**
 * The machine profile of the Hazard3 system: RV32I + M, one memory of MEM_WORDS words for code and data (unified), code from 0 (the
 * reset vector), data from 0x4000; no stack pointer is set (the hardware sets none: a program sets sp itself). Not a key of PROFILES:
 * the assembler and the simulator take it as an object (options.profile).
 */
export const H3_PROFILE = Object.freeze({
  id: 'hazard3', chapter: null, processor: 'Hazard3 (RV32IM)', isa: new Set(PROFILES.iss.isa), // RV32I + M
  menu: false, textBase: 0x00000000, dataBase: 0x00004000, stackTop: null, memory: 'unified', words: MEM_WORDS,
});

// Nets of Hazard3 the run reads (flattened names of hazard3_cpu_1port `cpu`, its core `core`); the top module's own nets keep their names.
const C = 'cpu.core.';
export const NETS = Object.freeze({
  regWen: `${C}regs.wen`, regAddr: `${C}regs.waddr`, regData: `${C}regs.wdata`,
  xInstr: `${C}fd_cir`, xRet: `${C}x_instr_ret`, xPc: `${C}d_pc`,
  mcauseCode: `${C}csr_u.mcause_code`, mcauseIrq: `${C}csr_u.mcause_irq`, mepc: `${C}csr_u.mepc`,
  storeEn: 'dph_sram_w', storeIdx: 'dph_idx', storeMask: 'dph_mask', hwdata: 'hwdata',
});

/** The nets the elaboration keeps (elaborationScript `keep`): the run's own. A view adds its signal map (DS-7 step 3). */
export const H3_KEEP = Object.freeze(Object.values(NETS).filter((n) => n.includes('.')));

/** A first bindings manifest for the Imported RTL panel and the waveform: the system's ports and the register write. */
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

/** mcause codes Hazard3 can raise in this system (machine mode, no interrupts wired), as the stop names them. */
export const CAUSES = Object.freeze({
  0: 'instruction address misaligned', 1: 'instruction access fault', 2: 'illegal instruction', 3: 'breakpoint',
  4: 'load address misaligned', 5: 'load access fault', 6: 'store/AMO address misaligned', 7: 'store/AMO access fault',
  11: 'environment call from M-mode',
});

/**
 * Hazard3 in h3_soc on the evaluator.
 *   const r = new H3Run(netlist); r.load(program); while (!r.stop) r.step();
 * step() returns the cycle's events {cycle, reg?: {rd, value}, store?: {addr, mask, data}, tx?: byte}; `stop` is then null or
 * {kind: 'halt'|'exit'|'trap'|'limit', pc?, code?, cause?, irq?, a7?} (kind 'trap': mcause `cause`, mepc `pc`).
 */
export class H3Run {
  constructor(netlist) {
    this.ev = new Evaluator(netlist, H3_TOP);
    const mems = [...this.ev.memories.values()];
    this.sram = this.ev.memories.get('mem') ?? mems.find((m) => m.size === MEM_WORDS && m.width === 32);
    this.regs = mems.find((m) => m.size === 32 && m.width === 32 && m.name.includes('regs'));
    if (!this.sram || !this.regs) throw new Error(`h3_soc: SRAM or register file not found among memories ${mems.map((m) => m.name).join(', ')}`);
    for (const n of Object.values(NETS)) this.ev.read(n); // every net the run reads exists (else: thrown here, naming it)
    this.reset();
  }

  /** Clears the state the program does not set, holds the reset for two edges and releases it. */
  reset() {
    this.regs.fill(0); // RESET_REGFILE = 0: the register file has no reset; the simulator starts from zeros as well
    this.ev.poke('rst_n', 0); this.ev.settle(); this.ev.clock(); this.ev.clock();
    this.ev.poke('rst_n', 1); this.ev.settle();
    this.cycle = 0; this.stop = null; this.output = []; this.pendingStop = null;
  }

  /** Writes the program's segments into the SRAM (one memory for code and data), zeroes the rest, and resets. */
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

  /** The register file (x0 reads 0). */
  get x() { const out = new Uint32Array(32); for (let i = 1; i < 32; i++) out[i] = this.regs.get(i); return out; }

  /** One clock cycle: the events of the values settled before the edge, then the edge. */
  step() {
    if (this.stop) return null;
    const ev = this.ev; const r = (n) => ev.read(n);
    const e = { cycle: this.cycle };
    if (r('fetch_stop')) {
      // the vector's fetch is in its address phase: every older instruction has written back; mcause and mepc take their values
      // at this edge (the trap entry), so they are read after it. The fetch's data phase does nothing.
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

  /** Steps until a stop or `limit` cycles; returns the stop. */
  run(limit = 100000) {
    while (!this.stop && this.cycle < limit) this.step();
    this.stop ??= { kind: 'limit' };
    return this.stop;
  }
}
