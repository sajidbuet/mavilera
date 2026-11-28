// make-design-rv32im.mjs -- writes the application's own RV32IM processor as a design file (HDL Design Studio DS-3b step 2, roadmap §9.5):
//   content/designs/riscv-rv32im.json   five-stage pipeline (IF, ID, EX, MEM, WB), all 41 instructions of RV32I_ISA and the eight of RV32M,
//                                       Harvard memories of 1,024 words, form 2 (mavilera-design/2, the tables inline), profile `rv32im`
// Organisation (the author's decisions D1-D6 of 2026-11-21): the Chapter 8 pipeline widened to the whole base ISA. Branches and jumps are
// resolved in EX, there is no predictor, a redirect flushes the two younger instructions; forwarding from MEM and WB and the load-use stall
// come from the same editable `forwarding` and `hazard` tables as riscv-pipe (hazardTables of make-design-pipe.mjs); the register file is
// write-first; the M unit sits in EX (withM of make-design-pipe.mjs adds the ALU-decoder row, the `exm` result select and a combinational `muldiv`; step 6b-2
// replaces that `muldiv` by a combinational `multiplier` (mul, mulh, mulhsu, mulhu: one EX cycle) and the sequential `divider` (div, divu, rem, remu), see
// dividingUnit below), its result forwarded like the ALU's. A divide or remainder holds EX for 34 cycles (33 more than another instruction), see the hold below.
// The signal names of the Chapter 8 design are kept, with the same stage suffixes, where the function is the same; new signals have new names.
// Tables (same forms as DS-3, so that the design workspace can edit them): main_decoder (every RV32I opcode: LOAD, STORE, OP, OP-IMM, BRANCH,
// JAL, JALR, LUI, AUIPC, MISC-MEM, SYSTEM), alu_decoder (with the M row), alu_ops, branch_cond, imm_sel, forwarding, hazard, and one new table,
// `legality` (pattern-rows: opcode, funct3, funct7 and the SYSTEM test -> legal), which says which encodings the processor executes. The
// width of a load or a store comes from funct3 through store_align, load_extend and align_check (library types of step 1), not from a table.
// Memories (D2): `imem` (instruction_memory) and `dm` (data_memory with the byte strobe), 1,024 words each, read combinationally. Two design
// inputs, `imem_ready` and `dmem_ready` (1 bit each): imem_ready = 0 holds the PC and puts a bubble into ID; dmem_ready = 0 while a load or a
// store is in MEM (net mem_stall) holds IF, ID, EX and MEM and puts a bubble into WB, the store does not write and the load is not taken. An
// instruction in EX that is held keeps its operands: ID/EX takes the forwarded values (rc_a, rc_b), since the instruction that supplied them
// leaves WB while EX waits. With both inputs 1 and no divide or remainder the timing is the Chapter 8 pipeline's. The second reason to hold
// EX (step 6b-2) is div_stall, the M unit's request while a divide or remainder in EX has not finished: ex_hold = mem_stall OR div_stall, adv_en is its
// inverse (it enables the PC, ID/EX and EX/MEM), id_en is NOR of stall_id and ex_hold; the PC, IF/ID and ID/EX hold, EX/MEM takes a bubble (clear_mem =
// div_stall AND NOT mem_stall: when MEM waits too, EX/MEM holds the access that waits instead), and MEM/WB takes the instruction in MEM as usual, so the
// older instructions drain. The same ex_hold makes ID/EX re-latch the forwarded operands, so the operands of the waiting divide stay steady in the drawing.
// Retirement (as riscv-pipe): valid_if ... valid_wb and pc_mem, pc_wb; an instruction retires in a cycle where valid_wb is 1 and event_wb is not a
// stop. A fetched word 0 is a bubble (Pipeline's rule; the instruction-level simulator treats 0 as an illegal word: the one difference).
// Events (D3: no CSRs, no traps): a 3-bit code travels with each instruction from the stage that finds it to WB (event_id, event_ex, event_mem,
// event_wb): 0 none, 1 halt (`jal x0, 0`, ebreak, ecall with a7 = 93), 2 console write (ecall with a7 = 64, not a stop: the adapter copies the
// bytes), 3 unsupported ecall, 4 illegal instruction, 5 misaligned fetch, 6 misaligned load or store. The output net stop_wb is 1 when a valid
// instruction in WB carries a stop event (1, 3, 4, 5 or 6); the adapter (src/arch/riscv/design-rv32im.js) judges it there, where every older
// instruction has written. ID finds 5 (the fetch slot carried ifault_id), 4 (legal_id = 0) and 1 (halt word, ebreak); EX finds the ecall
// events from the value of a7; MEM finds 6 (align_check) and gates the store's write. An illegal instruction has its MemWrite forced to 0 in
// ID (it would store in MEM, before it is judged), a misaligned store does not write, and the clock edge in which an instruction in WB carries
// a stop (stop_wb) writes no register and no store of the instruction behind it (nstop_wb gates reg_we and mem_we): the architectural state at
// the stop is the simulator's, whether or not the clock is stopped there.
// ecall: in ID the read addresses of an ecall are forced to x17 (a7) and x12 (a2) and its destination to x10 (a0), so a7 and a2 arrive through
// the normal read ports and the forwarding multiplexers; EX tells a7 = 93 and a7 = 64 apart (a7_exit_ex, a7_write_ex); for a7 = 64 the
// instruction writes x10 := a2 (the simulator's result `value = n`) through the normal WB path (RegWrite_ex_eff), so younger instructions see it
// by forwarding; the ALU passes its B operand (ALUOp 11) for it.
// A fetch whose address has bit 1 or bit 0 set is a slot with ifault_if = 1 and the word 0: it flows to WB like an instruction and stops the
// run there (after every older instruction), unless a redirect flushes it first. fence and fence.i decode to no-operations.
//   node tools/make-design-rv32im.mjs [--check]     (--check writes nothing and exits 1 where the file differs from what would be written)
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESIGN_FORMAT, serialiseDesign } from '../src/hdl/design.js';
import { LIBRARY } from '../src/hdl/library.js';
import { RV32I_ISA } from '../src/core/profiles.js';
import { OPCODE, HALT_WORD, ECALL_WORD, EBREAK_WORD } from '../src/isa/encoding.js';
import { slice, gate, mux, cmp, konst, adder, register, nets, copy, COPY, hazardTables, withM } from './make-design-pipe.mjs';
import { RV32IM_SIGNALS } from '../src/uarch/signals.js';
import { BLOCKS, teachingRecord } from './rv32im-layout.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));

/** The event codes (the 3-bit nets event_*). */
export const EVENTS = Object.freeze({ none: 0, halt: 1, write: 2, ecall: 3, illegal: 4, ifault: 5, misal: 6 });
const WORDS = 1024;

// the pipeline registers: [field, width, input net, output net]; the register is named r<k>_<field>
const STAGES = {
  r1: { opts: { en: 'id_en', clear: 'clear_id' }, fields: [['instr', 32, 'instr_if', 'instr_id'], ['pc', 32, 'pc_if', 'pc_id'], ['pc_plus4', 32, 'pc_plus4_if', 'pc_plus4_id'],
    ['valid', 1, 'valid_if', 'valid_id'], ['ifault', 1, 'ifault_if', 'ifault_id']] },
  // ID/EX holds with adv_en; the two operand registers take the forwarded values while EX is held (no enable: rc_a, rc_b choose)
  r2: { opts: { en: 'adv_en', clear: 'clear_ex' }, fields: [['instr', 32, 'instr_id', 'instr_ex'], ['pc', 32, 'pc_id', 'pc_ex'], ['pc_plus4', 32, 'pc_plus4_id', 'pc_plus4_ex'],
    ['rs1_val', 32, 'rs1_val_d', 'rs1_val_ex', { en: null }], ['rs2_val', 32, 'rs2_val_d', 'rs2_val_ex', { en: null }], ['imm', 32, 'imm_id', 'imm_ex'],
    ['rs1', 5, 'rs1_id', 'rs1_ex'], ['rs2', 5, 'rs2_id', 'rs2_ex'], ['rd', 5, 'rd_id', 'rd_ex'], ['funct3', 3, 'funct3_id', 'funct3_ex'],
    ['RegWrite', 1, 'RegWrite_id', 'RegWrite_ex'], ['ALUSrc', 1, 'ALUSrc_id', 'ALUSrc_ex'], ['MemWrite', 1, 'MemWrite_id', 'MemWrite_ex'], ['Branch', 1, 'Branch_id', 'Branch_ex'],
    ['Jump', 1, 'Jump_id', 'Jump_ex'], ['TargetSrc', 1, 'TargetSrc_id', 'TargetSrc_ex'], ['ResultSel', 2, 'ResultSel_id', 'ResultSel_ex'], ['ALUCtrl', 4, 'ALUCtrl_id', 'ALUCtrl_ex'],
    ['valid', 1, 'valid_id', 'valid_ex'], ['event', 3, 'event_id', 'event_ex']] },
  // EX/MEM holds with adv_en (while MEM waits for the data memory) and takes a bubble while EX waits for a divide (clear_mem; a clear beats the enable)
  r3: { opts: { en: 'adv_en', clear: 'clear_mem' }, fields: [['instr', 32, 'instr_ex', 'instr_mem'], ['exres', 32, 'exres_ex', 'exres_mem'], ['store_data', 32, 'fwd_b_ex', 'store_data_mem'], ['rd', 5, 'rd_ex', 'rd_mem'],
    ['RegWrite', 1, 'RegWrite_ex_eff', 'RegWrite_mem'], ['MemWrite', 1, 'MemWrite_ex', 'MemWrite_mem'], ['ResultSel', 2, 'ResultSel_ex', 'ResultSel_mem'], ['pc', 32, 'pc_ex', 'pc_mem'],
    ['valid', 1, 'valid_ex', 'valid_mem'], ['event', 3, 'event_ex_x', 'event_mem']] },
  // MEM/WB is not held: while a load or store waits in MEM it takes a bubble (cleared by mem_stall)
  r4: { opts: { clear: 'mem_stall' }, fields: [['instr', 32, 'instr_mem', 'instr_wb'], ['exres', 32, 'exres_mem', 'exres_wb'], ['rdata', 32, 'rdata_mem', 'rdata_wb'], ['rd', 5, 'rd_mem', 'rd_wb'],
    ['RegWrite', 1, 'RegWrite_mem', 'RegWrite_wb'], ['ResultSel', 2, 'ResultSel_mem', 'ResultSel_wb'], ['pc', 32, 'pc_mem', 'pc_wb'], ['valid', 1, 'valid_mem', 'valid_wb'],
    ['event', 3, 'event_mem_x', 'event_wb']] },
};

/** The main decoder: the Chapter 6 table with its lw and sw columns as load and store (every funct3 width), and the columns of MISC-MEM and SYSTEM. */
function mainDecoder(t6) {
  const t = copy(t6.main_decoder);
  for (const c of t.columns) { if (c.class === 'lw') c.class = 'load'; if (c.class === 'sw') c.class = 'store'; }
  t.columns.push(
    { class: 'fence', op: OPCODE.MISC_MEM, values: { RegWrite: '0', ImmSel: 'xxx', ALUSrc: '0', MemWrite: '0', ResultSel: '00', Branch: '0', Jump: '0', ALUOp: 'xx', TargetSrc: 'x' } },
    // ecall and ebreak: no register write here (an ecall with a7 = 64 writes x10 from EX); the ALU passes B (the value of a2) for the write
    { class: 'system', op: OPCODE.SYSTEM, values: { RegWrite: '0', ImmSel: 'xxx', ALUSrc: '0', MemWrite: '0', ResultSel: '00', Branch: '0', Jump: '0', ALUOp: '11', TargetSrc: 'x' } },
  );
  return t;
}

/** The legality table: which encodings the processor executes (the simulator's decoder: anything else is `unsupported instruction`). */
export function legalityTable() {
  const rows = [];
  const R = (op, f3, f7, used) => rows.push({ op: op.toString(2).padStart(7, '0'), funct3: f3, funct7: f7, sys: 'x', legal: '1', used_by: used });
  const X7 = 'xxxxxxx';
  R(OPCODE.OP, 'xxx', '0000000', 'add, sll, slt, sltu, xor, srl, or, and');
  R(OPCODE.OP, 'xxx', '0000001', 'mul, mulh, mulhsu, mulhu, div, divu, rem, remu');
  R(OPCODE.OP, '000', '0100000', 'sub');
  R(OPCODE.OP, '101', '0100000', 'sra');
  R(OPCODE.OP_IMM, '0x0', X7, 'addi, slti');
  R(OPCODE.OP_IMM, '011', X7, 'sltiu');
  R(OPCODE.OP_IMM, '1x0', X7, 'xori, ori');
  R(OPCODE.OP_IMM, '111', X7, 'andi');
  R(OPCODE.OP_IMM, '001', '0000000', 'slli');
  R(OPCODE.OP_IMM, '101', '0000000', 'srli');
  R(OPCODE.OP_IMM, '101', '0100000', 'srai');
  R(OPCODE.LOAD, '00x', X7, 'lb, lh');
  R(OPCODE.LOAD, '010', X7, 'lw');
  R(OPCODE.LOAD, '10x', X7, 'lbu, lhu');
  R(OPCODE.STORE, '00x', X7, 'sb, sh');
  R(OPCODE.STORE, '010', X7, 'sw');
  R(OPCODE.BRANCH, '00x', X7, 'beq, bne');
  R(OPCODE.BRANCH, '1xx', X7, 'blt, bge, bltu, bgeu');
  R(OPCODE.JAL, 'xxx', X7, 'jal');
  R(OPCODE.JALR, '000', X7, 'jalr');
  R(OPCODE.LUI, 'xxx', X7, 'lui');
  R(OPCODE.AUIPC, 'xxx', X7, 'auipc');
  R(OPCODE.MISC_MEM, 'xxx', X7, 'fence, fence.i: no-operations');
  rows.push({ op: OPCODE.SYSTEM.toString(2).padStart(7, '0'), funct3: 'xxx', funct7: X7, sys: '1', legal: '1', used_by: 'ecall, ebreak (exactly these two words)' });
  return rows;
}

/** The nets of a component list, each with the width of the port that names it (a width conflict is an error), in order of first use. */
function deriveNets(components, inputs) {
  const width = new Map(inputs.map(([n, w]) => [n, w]));
  const order = inputs.map(([n]) => n);
  for (const c of components) {
    const ports = LIBRARY[c.type].ports(c.params);
    for (const [port, net] of Object.entries(c.connect)) {
      const p = ports.find((q) => q.name === port);
      if (!p) throw new Error(`${c.id} (${c.type}) has no port ${port}`);
      if (!width.has(net)) { width.set(net, p.width); order.push(net); } else if (width.get(net) !== p.width) throw new Error(`net ${net} is ${width.get(net)} bits, but ${c.id}.${port} is ${p.width}`);
    }
  }
  return nets(...order.map((n) => [n, width.get(n), inputs.some(([i]) => i === n)]));
}

/** The processor without the M extension, in the signal names of the Chapter 8 design (withM adds the unit). */
function core() {
  const t6 = json('content', 'data', 'ch06-tables.json');
  const tables = {
    alu_decoder: copy(t6.alu_decoder),
    alu_ops: copy(t6.alu_ops),
    branch_cond: copy(t6.branch_cond),
    ...hazardTables(),
    imm_sel: copy(t6.imm_sel),
    legality: legalityTable(),
    main_decoder: mainDecoder(t6),
  };
  const mainOut = t6.main_decoder.signals.map((name) => ({ name, width: t6.main_decoder.columns[0].values[name].length }));
  const decOut = (name) => (name === 'MemWrite' ? `${name}_dec` : `${name}_id`);
  const opConst = (id, v) => konst(id, v, 7);
  const ev = (name) => konst(`ev_${name}`, EVENTS[name], 3);
  const components = [
    // ---- IF: the PC (held while stalled, while IF waits for the instruction memory, or while MEM waits for the data memory), the instruction memory,
    //      PC + 4; a fetch with an unaligned address, or with the memory not ready, gives the word 0 (a bubble; the unaligned one carries ifault_if)
    register('pc', 'pc_next', 'pc_if', 32, { en: 'pc_en' }),
    gate('g_nstall_if', 'not', ['stall_if'], 'nstall_if'),
    gate('g_fetch_go', 'or', ['imem_ready', 'PCSel_ex'], 'fetch_go'),
    gate('g_pc_en', 'and', ['nstall_if', 'adv_en', 'fetch_go'], 'pc_en'),
    { id: 'imem', type: 'instruction_memory', params: { addrWidth: 32, width: 32, words: WORDS }, connect: { addr: 'pc_if', rdata: 'instr_raw_if' } },
    konst('four', 4, 32),
    adder('add4', 'pc_if', 'four', 'pc_plus4_if'),
    slice('s_pc_low', 'pc_if', 'pc_low_if', 0, 2),
    konst('zero2', 0, 2),
    cmp('c_pc_mis', 'ne', 'pc_low_if', 'zero2', 'pc_mis_if', 2),
    gate('g_npc_mis', 'not', ['pc_mis_if'], 'npc_mis_if'),
    gate('g_fetch_ok', 'and', ['imem_ready', 'npc_mis_if'], 'fetch_ok_if'),
    gate('g_ifault', 'and', ['imem_ready', 'pc_mis_if'], 'ifault_if'),
    konst('zero32', 0, 32),
    mux('im', ['zero32', 'instr_raw_if'], 'fetch_ok_if', 'instr_if'),
    cmp('c_instr_nz', 'ne', 'instr_if', 'zero32', 'instr_nz_if', 32),
    gate('g_valid_if', 'or', ['instr_nz_if', 'ifault_if'], 'valid_if'),
    mux('pcm', ['pc_plus4_if', 'pc_redirect_ex'], 'PCSel_ex', 'pc_next'),
    // ---- the pipeline registers
    ...Object.entries(STAGES).flatMap(([r, { opts, fields }]) => fields.map(([f, w, d, q, over]) => register(`${r}_${f}`, d, q, w, over ? { ...opts, ...over } : opts))),
    // ---- ID: the fields, a source field the instruction does not read is x0 (so that it never causes a forward or a stall), the ecall's fixed registers
    slice('s_op_id', 'instr_id', 'op_id', 0, 7),
    slice('s_rd_id', 'instr_id', 'rd_raw', 7, 5),
    slice('s_funct3_id', 'instr_id', 'funct3_id', 12, 3),
    slice('s_rs1_raw', 'instr_id', 'rs1_raw', 15, 5),
    slice('s_rs2_raw', 'instr_id', 'rs2_raw', 20, 5),
    slice('s_instr30_id', 'instr_id', 'instr30_id', 30, 1),
    slice('s_funct7_id', 'instr_id', 'funct7_id', 25, 7),
    slice('s_is_rtype', 'op_id', 'is_rtype', 5, 1, 7),
    opConst('op_lui', OPCODE.LUI), opConst('op_auipc', OPCODE.AUIPC), opConst('op_jal', OPCODE.JAL), opConst('op_r', OPCODE.OP), opConst('op_store', OPCODE.STORE),
    opConst('op_branch', OPCODE.BRANCH), opConst('op_misc', OPCODE.MISC_MEM), opConst('op_system', OPCODE.SYSTEM),
    cmp('c_is_lui', 'eq', 'op_id', 'op_lui', 'is_lui', 7), cmp('c_is_auipc', 'eq', 'op_id', 'op_auipc', 'is_auipc', 7), cmp('c_is_jal', 'eq', 'op_id', 'op_jal', 'is_jal', 7),
    cmp('c_is_r', 'eq', 'op_id', 'op_r', 'is_r', 7), cmp('c_is_store', 'eq', 'op_id', 'op_store', 'is_store', 7), cmp('c_is_branch_id', 'eq', 'op_id', 'op_branch', 'is_branch_id', 7),
    cmp('c_is_misc', 'eq', 'op_id', 'op_misc', 'is_misc', 7), cmp('c_is_system', 'eq', 'op_id', 'op_system', 'is_system', 7),
    konst('ecall_word', ECALL_WORD, 32), konst('ebreak_word', EBREAK_WORD, 32), konst('halt_word', HALT_WORD, 32),
    cmp('c_is_ecall_id', 'eq', 'instr_id', 'ecall_word', 'is_ecall_id', 32), cmp('c_is_ebreak_id', 'eq', 'instr_id', 'ebreak_word', 'is_ebreak_id', 32),
    cmp('c_is_halt_id', 'eq', 'instr_id', 'halt_word', 'is_halt_id', 32),
    gate('g_sys_ok', 'or', ['is_ecall_id', 'is_ebreak_id'], 'sys_ok_id'),
    gate('g_haltlike', 'or', ['is_halt_id', 'is_ebreak_id'], 'haltlike_id'),
    gate('g_no_rs1', 'or', ['is_lui', 'is_auipc', 'is_jal', 'is_misc', 'is_system'], 'no_rs1'),
    gate('g_uses_rs1', 'not', ['no_rs1'], 'uses_rs1'),
    gate('g_uses_rs2', 'or', ['is_r', 'is_store', 'is_branch_id'], 'uses_rs2'),
    konst('zero5', 0, 5), konst('a0_reg', 10, 5), konst('a2_reg', 12, 5), konst('a7_reg', 17, 5),
    mux('m_rs1', ['zero5', 'rs1_raw'], 'uses_rs1', 'rs1_sel_id', 5),
    mux('m_rs2', ['zero5', 'rs2_raw'], 'uses_rs2', 'rs2_sel_id', 5),
    mux('m_rs1_sys', ['rs1_sel_id', 'a7_reg'], 'is_ecall_id', 'rs1_id', 5),
    mux('m_rs2_sys', ['rs2_sel_id', 'a2_reg'], 'is_ecall_id', 'rs2_id', 5),
    mux('m_rd_sys', ['rd_raw', 'a0_reg'], 'is_ecall_id', 'rd_id', 5),
    { id: 'dec', type: 'table_decoder', params: { form: 'opcode-columns', inputs: [{ name: 'op', width: 7 }], outputs: mainOut, table: 'main_decoder' },
      connect: { op: 'op_id', ...Object.fromEntries(mainOut.map((o) => [o.name, decOut(o.name)])) } },
    { id: 'alu_dec', type: 'table_decoder', params: { form: 'pattern-rows', inputs: [{ name: 'ALUOp', width: 2 }, { name: 'is_rtype', width: 1 }, { name: 'funct3', width: 3 }, { name: 'instr30', width: 1 }], outputs: [{ name: 'ALUCtrl', width: 4 }], table: 'alu_decoder' },
      connect: { ALUCtrl: 'ALUCtrl_id', ALUOp: 'ALUOp_id', funct3: 'funct3_id', instr30: 'instr30_id', is_rtype: 'is_rtype' } },
    { id: 'leg', type: 'table_decoder', params: { form: 'pattern-rows', inputs: [{ name: 'op', width: 7 }, { name: 'funct3', width: 3 }, { name: 'funct7', width: 7 }, { name: 'sys', width: 1 }], outputs: [{ name: 'legal', width: 1 }], table: 'legality' },
      connect: { op: 'op_id', funct3: 'funct3_id', funct7: 'funct7_id', sys: 'sys_ok_id', legal: 'legal_id' } },
    // an illegal encoding makes no store (it reaches MEM before WB, where it is judged); its register write is stopped in WB (nstop_wb)
    gate('g_mw_id', 'and', ['MemWrite_dec', 'legal_id'], 'MemWrite_id'),
    { id: 'imm', type: 'immediate_generator', params: { selWidth: 3, table: 'imm_sel' }, connect: { imm: 'imm_id', instr: 'instr_id', sel: 'ImmSel_id' } },
    // the events found in ID: a fetch fault (5), an illegal encoding (4), the halt word and ebreak (1)
    ev('none'), ev('halt'), ev('write'), ev('ecall'), ev('illegal'), ev('ifault'), ev('misal'),
    { id: 'ev_cat', type: 'concat', params: { widths: [1, 2] }, connect: { in0: 'haltlike_id', in1: 'zero2', out: 'ev_halt_id' } },
    mux('m_ev_legal', ['ev_illegal', 'ev_halt_id'], 'legal_id', 'ev_legal_id', 3),
    mux('m_ev_ifault', ['ev_legal_id', 'ev_ifault'], 'ifault_id', 'event_id', 3),
    // the write-first register file: the instruction in WB writes while the instruction in ID reads, and ID sees the new value
    { id: 'rf', type: 'register_file', params: { width: 32, words: 32, writeFirst: true }, connect: { ra1: 'rs1_id', ra2: 'rs2_id', wa: 'rd_wb', wd: 'result_wb', we: 'reg_we', rd1: 'rs1_val_id', rd2: 'rs2_val_id' } },
    // ---- the hold. Two reasons: MEM waits for the data memory (mem_stall: IF, ID, EX and MEM hold, WB takes a bubble) or EX waits for a divide or
    //      remainder (div_stall, from the M unit: IF, ID and EX hold, EX/MEM takes a bubble, MEM and WB go on). ex_hold is either; adv_en is its
    //      inverse (the enable of the PC, ID/EX and EX/MEM). A flush cannot act while EX is held.
    gate('g_access', 'or', ['MemRead_mem', 'MemWrite_mem'], 'access_mem'),
    gate('g_dmem_wait', 'not', ['dmem_ready'], 'dmem_wait'),
    gate('g_mem_stall', 'and', ['access_mem', 'dmem_wait'], 'mem_stall'),
    gate('g_ex_hold', 'or', ['mem_stall', 'div_stall'], 'ex_hold'),
    gate('g_adv_en', 'not', ['ex_hold'], 'adv_en'),
    gate('g_id_en', 'nor', ['stall_id', 'ex_hold'], 'id_en'),
    gate('g_clear_id', 'and', ['flush_id', 'adv_en'], 'clear_id'),
    gate('g_clear_ex', 'and', ['flush_ex', 'adv_en'], 'clear_ex'),
    // the bubble into EX/MEM while a divide waits in EX, unless MEM itself waits (then EX/MEM holds the access that waits)
    gate('g_nmem_stall', 'not', ['mem_stall'], 'nmem_stall'),
    gate('g_clear_mem', 'and', ['div_stall', 'nmem_stall'], 'clear_mem'),
    // the operands of an instruction that waits in EX: the forwarded values are kept (their producer leaves WB)
    mux('rc_a', ['rs1_val_id', 'src_a_ex'], 'ex_hold', 'rs1_val_d'),
    mux('rc_b', ['rs2_val_id', 'fwd_b_ex'], 'ex_hold', 'rs2_val_d'),
    // ---- the hazard unit: flags, and the two tables
    konst('rs_load', 1, 2),
    cmp('c_memread_ex', 'eq', 'ResultSel_ex', 'rs_load', 'MemRead_ex', 2),
    cmp('c_memread_mem', 'eq', 'ResultSel_mem', 'rs_load', 'MemRead_mem', 2),
    cmp('c_rd_mem_nz', 'ne', 'rd_mem', 'zero5', 'rd_mem_nz', 5), cmp('c_rd_wb_nz', 'ne', 'rd_wb', 'zero5', 'rd_wb_nz', 5),
    cmp('c_eq_mem_a', 'eq', 'rd_mem', 'rs1_ex', 'eq_mem_a', 5), cmp('c_eq_wb_a', 'eq', 'rd_wb', 'rs1_ex', 'eq_wb_a', 5),
    cmp('c_eq_mem_b', 'eq', 'rd_mem', 'rs2_ex', 'eq_mem_b', 5), cmp('c_eq_wb_b', 'eq', 'rd_wb', 'rs2_ex', 'eq_wb_b', 5),
    gate('g_mem_hit_a', 'and', ['RegWrite_mem', 'rd_mem_nz', 'eq_mem_a'], 'mem_hit_a'), gate('g_wb_hit_a', 'and', ['RegWrite_wb', 'rd_wb_nz', 'eq_wb_a'], 'wb_hit_a'),
    gate('g_mem_hit_b', 'and', ['RegWrite_mem', 'rd_mem_nz', 'eq_mem_b'], 'mem_hit_b'), gate('g_wb_hit_b', 'and', ['RegWrite_wb', 'rd_wb_nz', 'eq_wb_b'], 'wb_hit_b'),
    { id: 'hu_fwd_a', type: 'table_decoder', params: { form: 'pattern-rows', inputs: [{ name: 'mem_hit', width: 1 }, { name: 'wb_hit', width: 1 }], outputs: [{ name: 'fwd_sel', width: 2 }], table: 'forwarding' },
      connect: { mem_hit: 'mem_hit_a', wb_hit: 'wb_hit_a', fwd_sel: 'fwd_sel_a' } },
    { id: 'hu_fwd_b', type: 'table_decoder', params: { form: 'pattern-rows', inputs: [{ name: 'mem_hit', width: 1 }, { name: 'wb_hit', width: 1 }], outputs: [{ name: 'fwd_sel', width: 2 }], table: 'forwarding' },
      connect: { mem_hit: 'mem_hit_b', wb_hit: 'wb_hit_b', fwd_sel: 'fwd_sel_b' } },
    cmp('c_rd_ex_nz', 'ne', 'rd_ex', 'zero5', 'rd_ex_nz', 5),
    cmp('c_eq_lu_a', 'eq', 'rd_ex', 'rs1_id', 'eq_lu_a', 5), cmp('c_eq_lu_b', 'eq', 'rd_ex', 'rs2_id', 'eq_lu_b', 5),
    gate('g_lu_any', 'or', ['eq_lu_a', 'eq_lu_b'], 'lu_any'),
    gate('g_load_use', 'and', ['MemRead_ex', 'rd_ex_nz', 'lu_any'], 'load_use'),
    { id: 'hu_hazard', type: 'table_decoder', params: { form: 'pattern-rows', inputs: [{ name: 'load_use', width: 1 }, { name: 'redirect', width: 1 }],
      outputs: [{ name: 'stall_if', width: 1 }, { name: 'stall_id', width: 1 }, { name: 'flush_id', width: 1 }, { name: 'flush_ex', width: 1 }], table: 'hazard' },
      connect: { load_use: 'load_use', redirect: 'PCSel_ex', stall_if: 'stall_if', stall_id: 'stall_id', flush_id: 'flush_id', flush_ex: 'flush_ex' } },
    // ---- EX: forwarding multiplexers, the ALU, the branch condition, the target, the result, the next PC
    mux('fa', ['rs1_val_ex', 'result_wb', 'exres_mem'], 'fwd_sel_a', 'src_a_ex'),
    mux('fb', ['rs2_val_ex', 'result_wb', 'exres_mem'], 'fwd_sel_b', 'fwd_b_ex'),
    mux('bm', ['fwd_b_ex', 'imm_ex'], 'ALUSrc_ex', 'src_b_ex'),
    { id: 'alu', type: 'alu', params: { ctrlWidth: 4, table: 'alu_ops', width: 32 }, connect: { a: 'src_a_ex', b: 'src_b_ex', ctrl: 'ALUCtrl_ex', lt: 'lt_ex', ltu: 'ltu_ex', y: 'alu_y_ex', zero: 'zero_ex' } },
    { id: 'bc', type: 'table_decoder', params: { form: 'flag-rows', inputs: [{ name: 'funct3', width: 3 }, { name: 'zero', width: 1 }, { name: 'lt', width: 1 }, { name: 'ltu', width: 1 }], outputs: [{ name: 'BranchTaken', width: 1 }], select: 'funct3', table: 'branch_cond' },
      connect: { BranchTaken: 'BranchTaken_ex', funct3: 'funct3_ex', lt: 'lt_ex', ltu: 'ltu_ex', zero: 'zero_ex' } },
    mux('tm', ['pc_ex', 'src_a_ex'], 'TargetSrc_ex', 'target_base_ex'),
    adder('tadd', 'target_base_ex', 'imm_ex', 'target_sum_ex'),
    slice('s_target_hi', 'target_sum_ex', 'target_hi_ex', 1, 31),
    konst('zero1', 0, 1),
    { id: 'tclr', type: 'concat', params: { widths: [1, 31] }, connect: { in0: 'zero1', in1: 'target_hi_ex', out: 'pc_target_ex' } },
    mux('xm', ['alu_y_ex', 'alu_y_ex', 'pc_plus4_ex', 'pc_target_ex'], 'ResultSel_ex', 'exres_ex'),
    gate('g_br_hit', 'and', ['Branch_ex', 'BranchTaken_ex'], 'br_hit_ex'),
    gate('g_pcsel', 'or', ['Jump_ex', 'br_hit_ex'], 'PCSel_ex'),
    mux('rdm', ['pc_plus4_ex', 'pc_target_ex'], 'PCSel_ex', 'pc_redirect_ex'),
    // ecall in EX: a7 (src_a_ex) tells exit (93, event halt) from write (64, event console write) from the rest (event unsupported ecall); a write
    // also writes x10 := a2 (the ALU passes fwd_b_ex), so RegWrite_mem is RegWrite_ex or the ecall's write
    cmp('c_is_ecall_ex', 'eq', 'instr_ex', 'ecall_word', 'is_ecall_ex', 32),
    konst('a7_exit', 93, 32), konst('a7_write', 64, 32),
    cmp('c_a7_exit', 'eq', 'src_a_ex', 'a7_exit', 'a7_exit_ex', 32), cmp('c_a7_write', 'eq', 'src_a_ex', 'a7_write', 'a7_write_ex', 32),
    mux('m_ec_a', ['ev_ecall', 'ev_write'], 'a7_write_ex', 'ec_ev_a_ex', 3),
    mux('m_ec_b', ['ec_ev_a_ex', 'ev_halt'], 'a7_exit_ex', 'ec_ev_b_ex', 3),
    mux('m_ev_ex', ['event_ex', 'ec_ev_b_ex'], 'is_ecall_ex', 'event_ex_x', 3),
    gate('g_ecall_wr', 'and', ['is_ecall_ex', 'a7_write_ex'], 'ecall_wr_ex'),
    gate('g_rw_eff', 'or', ['RegWrite_ex', 'ecall_wr_ex'], 'RegWrite_ex_eff'),
    // ---- MEM: the alignment check (a misaligned access is not made and is the event 6), the byte lanes and strobe of a store, the data memory
    slice('s_off_mem', 'exres_mem', 'off_mem', 0, 2),
    slice('s_size_mem', 'instr_mem', 'size_mem', 12, 2),
    { id: 'ac', type: 'align_check', params: {}, connect: { offset: 'off_mem', size: 'size_mem', en: 'access_mem', misaligned: 'misal_mem' } },
    gate('g_nmisal', 'not', ['misal_mem'], 'nmisal_mem'),
    gate('g_run', 'not', ['reset'], 'run'),
    gate('g_mem_we', 'and', ['MemWrite_mem', 'run', 'nmisal_mem', 'dmem_ready', 'nstop_wb'], 'mem_we'),
    { id: 'sa', type: 'store_align', params: {}, connect: { data: 'store_data_mem', offset: 'off_mem', size: 'size_mem', en: 'mem_we', wdata: 'dm_wdata_mem', be: 'dm_be_mem' } },
    { id: 'dm', type: 'data_memory', params: { addrWidth: 32, width: 32, words: WORDS, byteEnable: true }, connect: { addr: 'exres_mem', rdata: 'rdata_mem', wdata: 'dm_wdata_mem', we: 'mem_we', be: 'dm_be_mem' } },
    cmp('c_ev_free_mem', 'eq', 'event_mem', 'ev_none', 'ev_free_mem', 3),
    gate('g_ev_misal', 'and', ['ev_free_mem', 'misal_mem'], 'ev_misal_mem'),
    mux('m_ev_mem', ['event_mem', 'ev_misal'], 'ev_misal_mem', 'event_mem_x', 3),
    // ---- WB: the loaded value cut from the word and extended, the result, the register write; the stop output
    cmp('c_load_wb', 'eq', 'ResultSel_wb', 'rs_load', 'load_wb', 2),
    slice('s_off_wb', 'exres_wb', 'off_wb', 0, 2),
    slice('s_funct3_wb', 'instr_wb', 'funct3_wb', 12, 3),
    { id: 'le', type: 'load_extend', params: {}, connect: { rdata: 'rdata_wb', offset: 'off_wb', funct3: 'funct3_wb', y: 'load_val_wb' } },
    mux('rm', ['exres_wb', 'load_val_wb'], 'load_wb', 'result_wb'),
    gate('g_reg_we', 'and', ['RegWrite_wb', 'run', 'nstop_wb'], 'reg_we'),
    cmp('c_ev_none_wb', 'eq', 'event_wb', 'ev_none', 'ev_none_wb', 3), cmp('c_ev_write_wb', 'eq', 'event_wb', 'ev_write', 'ev_write_wb', 3),
    gate('g_nostop', 'or', ['ev_none_wb', 'ev_write_wb'], 'nostop_wb'),
    gate('g_event_stop', 'not', ['nostop_wb'], 'event_stop_wb'),
    gate('g_stop', 'and', ['valid_wb', 'event_stop_wb'], 'stop_wb'),
    gate('g_nstop', 'not', ['stop_wb'], 'nstop_wb'),
  ];
  return {
    _copyright: COPY,
    format: DESIGN_FORMAT,
    kind: 'graph-constrained RTL (tiers 1 and 2), the application\'s own five-stage RV32I processor: the Chapter 8 pipeline (branches resolved in EX, no predictor, forwarding and load-use stall from editable tables) widened to the whole base instruction set with byte lanes, environment calls, illegal-instruction and misalignment events, and ready inputs on both memories',
    name: 'riscv_rv32im',
    profile: 'rv32im',
    hardware: {
      clock: 'clk',
      reset: 'reset',
      name: 'riscv_rv32im',
      isa: [...RV32I_ISA].sort(),
      tables,
      tablesFrom: {
        path: ['content/data/ch06-tables.json'],
        _source: { ch06: t6._source ?? null },
        written: ['forwarding', 'hazard', 'legality', 'main_decoder'],
      },
      nets: deriveNets(components, [['clk', 1], ['reset', 1], ['imem_ready', 1], ['dmem_ready', 1]]),
      components,
    },
  };
}

/**
 * The multiply and divide unit of this design (DS-3b step 6b-2), in place of withM's combinational `muldiv` `md`: the multiplier (`md_mul`, the
 * four multiplying operations, combinational) and the sequential divider (`md_div`, div, divu, rem and remu, 33 clock edges from an accepted start
 * to the result, `divider` of src/hdl/library.js), and the logic that holds EX while a divide waits. The unit's result md_y_ex is the divider's for
 * funct3[2] = 1 (md_hi_ex) and the multiplier's otherwise, so the result path of EX (exm, ex_y_ex, exres_ex) is withM's.
 *   div_ex     a valid divide or remainder in EX: M-type ALU code (is_md_ex), funct3[2] = 1, no event (an illegal encoding that looks like one does
 *              not start a division: it only stops the run)
 *   div_cmp    the division of the instruction in EX is complete: the divider's `done` pulse is 1 now, or div_fin (below) says it was
 *   div_stall  div_ex AND NOT div_cmp: the divider's `start` (it accepts it once, when it is idle) and the request to hold EX
 *   div_fin    flip-flop: the occupant of EX completed its division in an earlier cycle and has not left EX (it waited in the `done` cycle for
 *              another reason: mem_stall). Next value: ex_hold AND div_cmp (while EX is held, a completion is kept; when EX advances it is cleared,
 *              and the next instruction in EX starts clean). Without it, the cycle after `done` would see div_stall = 1 again and the divider, idle
 *              and not done, would accept a second start of the same division.
 * The instruction leaves EX in the cycle `done` is 1 (when nothing else holds EX): its result is the divider's y, held from that cycle until
 * the next start, which cannot come while the occupant of EX has div_cmp = 1.
 */
function dividingUnit(d) {
  const hw = d.hardware;
  const at = hw.components.findIndex((c) => c.id === 'md');
  const old = hw.components[at];
  if (at < 0 || old.type !== 'muldiv' || old.connect.y !== 'md_y_ex') throw new Error('withM did not give the design its muldiv component md.');
  hw.components.splice(at, 1,
    slice('s_md_op', 'funct3_ex', 'md_op_ex', 0, 2, 3),
    slice('s_md_hi', 'funct3_ex', 'md_hi_ex', 2, 1, 3),
    { id: 'md_mul', type: 'multiplier', params: { width: 32 }, connect: { a: 'src_a_ex', b: 'src_b_ex', op: 'md_op_ex', y: 'mul_y_ex' } },
    { id: 'md_div', type: 'divider', params: { width: 32 }, connect: { start: 'div_stall', op: 'md_op_ex', a: 'src_a_ex', b: 'src_b_ex', busy: 'div_busy', done: 'div_done', y: 'div_y_ex' } },
    mux('md_ymux', ['mul_y_ex', 'div_y_ex'], 'md_hi_ex', 'md_y_ex'),
    cmp('c_ev_free_ex', 'eq', 'event_ex', 'ev_none', 'ev_free_ex', 3),
    gate('g_div_ex', 'and', ['valid_ex', 'is_md_ex', 'md_hi_ex', 'ev_free_ex'], 'div_ex'),
    gate('g_div_cmp', 'or', ['div_done', 'div_fin'], 'div_cmp'),
    gate('g_ndiv_cmp', 'not', ['div_cmp'], 'ndiv_cmp'),
    gate('g_div_stall', 'and', ['div_ex', 'ndiv_cmp'], 'div_stall'),
    gate('g_div_fin_d', 'and', ['ex_hold', 'div_cmp'], 'div_fin_d'),
    register('r_div_fin', 'div_fin_d', 'div_fin', 1),
  );
  hw.nets.push(...nets(['md_op_ex', 2], ['md_hi_ex', 1], ['mul_y_ex', 32], ['div_y_ex', 32], ['div_busy', 1], ['div_done', 1], ['ev_free_ex', 1], ['div_ex', 1], ['div_cmp', 1],
    ['ndiv_cmp', 1], ['div_fin_d', 1], ['div_fin', 1]));
}

/** The design: the core with RV32M (withM of make-design-pipe.mjs: the ALU decoder widened by funct7[0], the M unit in EX; dividingUnit gives it the sequential divider). */
export function rv32imDesign() {
  const base = core();
  base.hardware.nets.forEach((n) => { if (['clk', 'reset', 'imem_ready', 'dmem_ready'].includes(n.name)) n.input = true; });
  const d = withM(base);
  dividingUnit(d);
  d.name = 'riscv_rv32im'; d.hardware.name = 'riscv_rv32im';
  d.kind = `${base.kind}; with RV32M: a multiplier in EX (the ALU decoder widened by funct7[0]) and a sequential divider that holds EX for 34 cycles (div_stall), their result forwarded like the ALU's`;
  // the drawing (step 4): the layout record (component -> block of content/geometry/rv32i.json, written by make-design-rv32im-geometry.mjs) and the teaching record
  const ids = new Set(d.hardware.components.map((c) => c.id));
  for (const id of Object.keys(BLOCKS)) if (!ids.has(id)) throw new Error(`layout names the component ${id}, which the design does not have`);
  d.layout = { geometry: 'content/geometry/rv32i.json', blocks: { ...BLOCKS } };
  d.teaching = teachingRecord(d.hardware.nets, RV32IM_SIGNALS);
  return d;
}

export const FILES = { 'riscv-rv32im.json': () => rv32imDesign() };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  let differ = 0;
  for (const [name, make] of Object.entries(FILES)) {
    const text = serialiseDesign(make());
    const path = join(ROOT, 'content', 'designs', name);
    if (check) {
      let old = '';
      try { old = readFileSync(path, 'utf8'); } catch { /* missing */ }
      if (old !== text) { console.log(`DIFFERS content/designs/${name}`); differ++; }
    } else { writeFileSync(path, text); console.log(`written content/designs/${name} (${text.length} bytes)`); }
  }
  process.exitCode = differ ? 1 : 0;
}
