// profiles.js -- machine profiles: ISA subset, memory map and halting rule
// (spec §6, WS-F-001 to WS-F-004). `priv`: traps and the platform devices; `devices`:
// the platform devices alone. `memory` names the memory organisation:
// 'sparse' (one byte-addressed memory), 'harvard' (instruction and data
// memories of `words` words each) or 'unified' (one memory of `words` words).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { INSTRUCTIONS } from '../isa/encoding.js';

const RV32I = Object.keys(INSTRUCTIONS).filter((mn) =>
  !['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu',
    'wfi', 'mret', 'csrrw', 'csrrs', 'csrrc', 'csrrwi', 'csrrsi', 'csrrci'].includes(mn));
const M_EXT = ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'];
const PRIV_EXT = ['wfi', 'mret', 'csrrw', 'csrrs', 'csrrc', 'csrrwi', 'csrrsi', 'csrrci'];

// Chapter 6 subset (spec §6): R-type, I-type ALU, lw, sw, six branches, jal, jalr, lui, auipc.
const CH06 = ['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and',
  'addi', 'slti', 'sltiu', 'xori', 'ori', 'andi', 'slli', 'srli', 'srai',
  'lw', 'sw', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'jal', 'jalr', 'lui', 'auipc'];

/** The RV32I base instructions the instruction-level simulator executes (no M, no privileged instructions). */
export const RV32I_ISA = Object.freeze(new Set(RV32I));

/**
 * A profile derived from a shipped one with another instruction set (HDL Design Studio DS-2: a design declares its own
 * instruction set, `hardware.isa`). Everything but the set is the shipped profile's (memory organisation, bases, size,
 * `id`); `chapter` is null and `subsets` is dropped, so that a diagnostic names the profile's set, not Chapter 6's. The
 * shipped profile is not changed. Pass the result as `options.profile` of `assemble` (src/asm/assembler.js) or of `Hart`
 * (src/core/iss.js), which accept a profile object as well as an id; only the assembler reads `isa`, the simulator
 * executes every RV32I instruction whatever the set.
 * @param {string} id a key of PROFILES
 * @param {Iterable<string>} isa the mnemonics
 */
export function profileWithIsa(id, isa) {
  const base = PROFILES[id];
  if (!base) throw new Error(`profileWithIsa: unknown profile "${id}".`);
  const { subsets: _subsets, ...rest } = base;
  return Object.freeze({ ...rest, chapter: null, isa: new Set(isa), derived: true });
}

export const PROFILES = Object.freeze({
  iss: Object.freeze({
    id: 'iss', chapter: null, isa: new Set([...RV32I, ...M_EXT]),
    textBase: 0x00000000, dataBase: 0x00010000, stackTop: 0x00100000, memory: 'sparse',
  }),
  // The instruction-level machine with traps and the platform devices (WS-F-111): Zicsr, mret and wfi
  // are instructions, ecall and ebreak trap instead of stopping the run, and the GPIO, timer and UART
  // sit at 0x4000_0000, 0x4000_1000 and 0x4000_2000. Semantics follow `rvsim.py --priv`.
  'iss-priv': Object.freeze({
    id: 'iss-priv', chapter: null, isa: new Set([...RV32I, ...M_EXT, ...PRIV_EXT]), priv: true,
    textBase: 0x00000000, dataBase: 0x00010000, stackTop: 0x00100000, memory: 'sparse',
  }),
  ch06: Object.freeze({
    id: 'ch06', chapter: 6, processor: 'single-cycle processor', isa: new Set(CH06),
    // Options of spec §6: the laboratory subset (Ch 6 brief D9) and the extension (lbu).
    subsets: Object.freeze({
      lab: new Set(['add', 'sub', 'sll', 'slt', 'sltu', 'xor', 'srl', 'sra', 'or', 'and',
        'addi', 'andi', 'ori', 'slti', 'lw', 'sw', 'beq', 'bne', 'lui', 'jal']),
      ext: new Set([...CH06, 'lbu']),
    }),
    textBase: 0x00000000, dataBase: 0x00000000, stackTop: null, memory: 'harvard', words: 256,
  }),
  // One unified memory: the chapter's programs keep their data at 0x200, above the code.
  ch07: Object.freeze({
    id: 'ch07', chapter: 7, processor: 'multicycle processor', isa: new Set(CH06),
    textBase: 0x00000000, dataBase: 0x00000200, stackTop: null, memory: 'unified', words: 256,
  }),
  ch08: Object.freeze({
    id: 'ch08', chapter: 8, processor: 'pipelined processor', isa: new Set(CH06),
    textBase: 0x00000000, dataBase: 0x00000000, stackTop: null, memory: 'harvard', words: 256,
  }),
  // The Chapter 11 laboratory on the instruction level (NPU-2): the SoC's Harvard memories (RAM of 1024 words, as
  // soc_npu.sv) and the platform devices at their slots, the NPU at 0x5000_0000 (decision G1); one instruction is one
  // cycle, as on the laboratory's single-cycle core, and no traps (`devices` without `priv`). RV32I + M, as the book's
  // simulator, which runs sw_mv_m (Table 11.5); the single-cycle view keeps the Chapter 6 instructions.
  ch11: Object.freeze({
    id: 'ch11', chapter: 11, processor: 'laboratory processor', isa: new Set([...RV32I, ...M_EXT]), devices: true,
    textBase: 0x00000000, dataBase: 0x00000000, stackTop: null, memory: 'harvard', words: 1024,
  }),
  // The application's own RV32IM five-stage pipelined processor (HDL Design Studio DS-3b): RV32I + M, Harvard instruction and
  // data memories of 1024 words each, no devices, no traps (ebreak and ecall stop the run; a misaligned access stops with a
  // fault, as the instruction-level simulator does). `menu: false`: it is the profile of a view (DS-3b step 5b: the RV32IM view), which engine.profiles
  // lists so that the view, the memory panel and a design (`profile`, src/arch/riscv/design-check.js) can name it, but it is not offered in the
  // instruction view's profile menu (contract Profile.menu).
  rv32im: Object.freeze({
    id: 'rv32im', chapter: null, processor: 'RV32IM pipelined processor', isa: new Set([...RV32I, ...M_EXT]), menu: false,
    textBase: 0x00000000, dataBase: 0x00000000, stackTop: null, memory: 'harvard', words: 1024,
  }),
});
