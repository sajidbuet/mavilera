// system.js -- the Hazard3 module's instruction-level machine (HDL Design Studio DS-7, roadmap §9.9 step 2; decision G1 of 2026-11-26:
// the instruction-level simulator is the module's engine, Hazard3 itself runs in the three-stage view). The shared simulator
// (src/core/iss.js, unchanged) set up as the application's system h3_soc (decision F8): one SRAM of 32 KiB for code and data, CONSOLE at
// 0x8000_0000 (the low byte of a store), EXIT at 0x8000_0004 (a store ends the run, the word its code), STOP at 0xffff_0000 (mtvec's reset
// value; it reads `jal x0, 0`, so a trap that no handler took ends the run there), an access fault anywhere else. Machine-mode traps as
// profile iss-priv's, with Hazard3's reset mtvec in place of iss-priv's "mtvec never written" error. No interrupt source is wired.
// No DOM.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { Hart } from '../../core/iss.js';
import { Session, STOP } from '../../core/session.js';
import { PROFILES } from '../../core/profiles.js';
import { Platform } from '../../mem/platform.js';
import { MemorySystem } from '../../mem/system.js';
import { Device } from '../../mem/device.js';
import { HALT_WORD } from '../../isa/encoding.js';
import { H3_PROFILE, MEM_WORDS, CONSOLE, EXIT, STOP_BASE } from './soc.js';

export const SRAM_BYTES = MEM_WORDS * 4;
/** The program's stack starts below the start-up's save area (content/hazard3/startup.s). */
export const STACK_TOP = SRAM_BYTES - 16;

/**
 * The module's profile: H3_PROFILE (RV32IM, one memory, code from 0, data from 0x4000) with the machine-mode instructions of iss-priv
 * (Zicsr, mret, wfi) and its traps. The start-up sets sp (the hardware sets none).
 */
export const H3_ISS_PROFILE = Object.freeze({ ...H3_PROFILE, id: 'hazard3', isa: PROFILES['iss-priv'].isa, priv: true });

/** CONSOLE and EXIT: two word registers at 0x8000_0000; a store of any width to CONSOLE sends its low byte. */
class ConsoleExit extends Device {
  constructor() {
    super({ name: 'SYS', size: 8, widths: [1, 2, 4], registers: [
      { offset: 0, name: 'CONSOLE', width: 32, access: 'wo' }, { offset: 4, name: 'EXIT', width: 32, access: 'wo' }] });
    this.reset();
  }

  reset() { this.tx = []; this.exitCode = null; }

  peek() { return 0; }

  write(offset, size, value) {
    this.touch();
    if (offset < 4) this.tx.push(value & 0xff);
    else this.exitCode = value >>> 0;
  }

  snapshot() { return { n: this.tx.length, exitCode: this.exitCode }; }

  restore(s) { this.tx.length = s.n; this.exitCode = s.exitCode; }
}

/** STOP: 0xffff_0000 to the end of the address space; every word reads `jal x0, 0`, writes do nothing. */
class StopRegion extends Device {
  constructor() { super({ name: 'STOP', size: 0x10000, widths: [1, 2, 4] }); }

  peek(offset, size) { return size === 4 ? HALT_WORD : (HALT_WORD >>> (8 * (offset & 3))) & (size === 2 ? 0xffff : 0xff); }
}

/** The platform the hart is given: iss-priv's timer and GPIO stay (unmapped, never interrupting); the system's devices are mapped. */
export class H3Platform extends Platform {
  constructor() {
    super({ uart: false, npu: false });
    this.sys = new ConsoleExit();
    this.stop = new StopRegion();
  }

  get parts() { return [...super.parts, ...(this.sys ? [this.sys] : [])]; }

  devices() { return [{ base: CONSOLE, device: this.sys }, { base: STOP_BASE, device: this.stop }]; }

  setJournal(j) { super.setJournal(j); this.stop.journal = j; }
}

/** Where an access of `size` bytes at `addr` may go (else an access fault): the SRAM, CONSOLE and EXIT, and fetches from STOP. */
function mapped(addr, size, kind) {
  const end = addr + size;
  if (end <= SRAM_BYTES) return true;
  if (kind !== 'x' && addr >= CONSOLE && end <= EXIT + 4) return true;
  return kind !== 'w' && addr >= STOP_BASE;
}

/** A hart on the system for `program` (assembled with H3_ISS_PROFILE). */
export function h3Hart(program, options = {}) {
  const platform = new H3Platform();
  const h = new Hart(program, { ...options, profile: H3_ISS_PROFILE, platform, memsys: new MemorySystem(), sp: false });
  const ps = h.priv;
  ps.mtvec = STOP_BASE; ps.mtvecSet = true; // Hazard3's MTVEC_INIT in h3_soc
  const check = ps.pmp.check.bind(ps.pmp);
  ps.pmp.check = (addr, size, kind, mode) => mapped(addr >>> 0, size, kind) && check(addr, size, kind, mode);
  return h;
}

/** Why a run on the system stopped, as h3_soc's H3Run names it: {kind: 'halt'|'exit'|'trap', pc?, code?, cause?}. */
export function stopOf(h) {
  const sys = h.platform.sys;
  if (sys.exitCode !== null) return { kind: 'exit', code: sys.exitCode };
  if (h.pc >= STOP_BASE) return { kind: 'trap', cause: h.priv.mcause & 0x7fffffff, irq: h.priv.mcause >>> 31, pc: h.priv.mepc };
  return { kind: 'halt', pc: h.pc };
}

/** A Session on the system: a store to EXIT ends the run after that store, as on h3_soc. */
export class H3Session extends Session {
  reset() {
    this.hart = this.runnable ? h3Hart(this.program, { abiCheck: false, uninitCheck: this.uninitCheck }) : null;
    this.history.clear();
    this.error = null;
    this.runCount = 0;
  }

  step() {
    const r = super.step();
    const h = this.hart;
    if (r === STOP.NONE && h.platform.sys.exitCode !== null) {
      h.halted = true;
      h.exitCode = h.platform.sys.exitCode;
      return STOP.HALT;
    }
    return r;
  }
}
