// engine.js -- the Hazard3 module's engine (contract Engine; HDL Design Studio DS-7 step 2, decision G1 of 2026-11-26): an H3Session
// (system.js: the shared instruction-level simulator set up as h3_soc) for one program, with history, budget, breakpoints and watchpoints.
// Written after the RISC-V module's engine (src/arch/riscv/index.js create), which it does not import. A run that reaches STOP ends with
// the trap no handler took, stated as the run's error. A store to CONSOLE or EXIT is a device write, not a memory change: a step's record\n// lists stores to the SRAM only (the console shows the bytes). No DOM.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { HALT_WORD, ABI_NAMES } from '../../isa/encoding.js';
import { STOP } from '../../core/session.js';
import { TRAP } from '../../core/iss.js';
import { causeText } from '../../core/priv.js';
import { callStack } from '../../core/callstack.js';
import { dataAccessOf } from '../../ui/mem-viewmodel.js';
import { H3Session, H3_ISS_PROFILE, SRAM_BYTES, stopOf } from './system.js';
import { HAZARD3_STRINGS as S } from './strings.js';

export const REG_IDS = ABI_NAMES.map((_, i) => `x${i}`);

/** Bytes read without side effects, as a little-endian number. */
function peekWord(mem, address, size) {
  let v = 0;
  for (let i = size - 1; i >= 0; i--) v = v * 256 + mem.readByte((address + i) >>> 0);
  return v >>> 0;
}

const text = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.slice(i, i + 8192));
  return s;
};

/** The engine for one program (contract Engine). */
export function create(program, { historyLimit, runLimit } = {}) {
  const s = new H3Session({ ...(historyLimit ? { historyLimit } : {}), ...(runLimit ? { runLimit } : {}) });
  s.profile = H3_ISS_PROFILE;
  s.program = program;
  s.reset();
  const regs = () => Object.fromEntries(REG_IDS.map((id, i) => [id, s.hart ? s.hart.x[i] : 0]));
  /** The trap no handler took, as the run's error, once the hart has stopped at STOP. */
  const trapError = () => {
    const h = s.hart;
    if (!h?.halted) return null;
    const st = stopOf(h);
    return st.kind === 'trap' ? S.engine.trapStop(causeText(h.priv.mcause), st.pc) : null;
  };
  return {
    reset: () => s.reset(),
    state: () => {
      const h = s.hart;
      return { pc: h ? h.pc : program.entry, registers: regs(), halted: s.halted, error: s.error ?? trapError(), retired: h ? h.instret : 0,
        exitCode: h ? h.platform.sys.exitCode : null, output: h ? text(h.platform.sys.tx) : '', outputDropped: 0,
        historyDropped: s.history.dropped, steps: s.runCount };
    },
    last: () => {
      const t = s.last;
      const h = s.hart;
      if (!t || !h) return null;
      return {
        pc: t.pc, word: peekWord(h.imem, t.pc, 4), size: 4, nextPc: h.pc,
        registers: t.rd ? [{ id: REG_IDS[t.rd], old: t.regOld, value: h.x[t.rd] }] : [],
        memory: t.memSize && t.memAddr < SRAM_BYTES ? [{ address: t.memAddr, size: t.memSize, old: t.memOld, value: peekWord(h.mem, t.memAddr, t.memSize) }] : [],
      };
    },
    callDepth: () => s.callDepth(),
    stepOverTarget: () => s.stepOverTarget(),
    stepOutTarget: () => s.stepOutTarget(),
    loopRange: () => s.loopRange(),
    counters: () => {
      const h = s.hart;
      return h ? [[S.counterNames.instructions, h.instret], [S.counterNames.traps, h.traps]] : [];
    },
    callStack: () => (s.hart ? callStack(s.hart, program).map((f) => ({ ...f, args: f.args.map((value, k) => ({ name: `a${k}`, value })) })) : []),
    dataAccess: () => {
      const h = s.hart;
      if (!h || h.halted) return null;
      const a = dataAccessOf(peekWord(h.imem, h.pc, 4), h.x);
      return a ? { address: a.addr, size: a.size } : null;
    },
    step: () => {
      if (s.halted) return null;
      const h = s.hart;
      const pc = h.pc;
      const before = s.runCount;
      const tx = h.platform.sys.tx.length;
      const stop = s.step();
      if (stop === STOP.ERROR) return null;
      if (s.runCount === before) return { pc, word: HALT_WORD, size: 4, nextPc: pc, registers: [], memory: [], halt: true };
      const rec = {
        pc: h.d_pc, word: h.d_cls === TRAP ? peekWord(h.imem, h.d_pc, 4) : h.d_word, size: 4, nextPc: h.d_next, // a trap step: the instruction that raised it
        registers: h.d_rd ? [{ id: REG_IDS[h.d_rd], old: h.d_regOld, value: h.x[h.d_rd] }] : [],
        memory: h.d_memSize && h.d_memAddr < SRAM_BYTES ? [{ address: h.d_memAddr, size: h.d_memSize, old: h.d_memOld, value: h.d_memVal }] : [],
        reads: h.d_ldSize ? [{ address: h.d_ldAddr, size: h.d_ldSize }] : [],
      };
      if (h.halted) rec.halt = true;
      if (h.platform.sys.tx.length > tx) rec.output = text(h.platform.sys.tx.slice(tx));
      if (h.d_cls === TRAP) rec.trap = { cause: h.d_trap, label: causeText(h.d_trap) };
      return rec;
    },
    back: () => s.back(),
    run: ({ chunk, breakpoints = new Set(), target = null, depth = null, resumed = false, watch = {} } = {}) => {
      s.breakpoints = breakpoints;
      s.watchRegs = new Set([...(watch.registers ?? [])].map((id) => REG_IDS.indexOf(id)).filter((n) => n > 0));
      s.watchWords = new Set(watch.memory ?? []);
      return s.run({ ...(chunk ? { chunk } : {}), target, depth, resumed });
    },
    peek: (address, length) => {
      const out = new Uint8Array(length);
      const m = s.hart?.mem;
      if (m) for (let i = 0; i < length; i++) out[i] = m.readByte((address + i) >>> 0);
      return out;
    },
    snapshot: () => ({ hart: s.hart.snapshot(), runCount: s.runCount, error: s.error, history: s.history.export() }),
    restore: (snap) => {
      s.hart.restore(structuredClone(snap.hart));
      s.runCount = snap.runCount;
      s.error = snap.error;
      s.history.clear();
      s.history.append(structuredClone(snap.history));
    },
  };
}
