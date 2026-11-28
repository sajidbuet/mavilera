// make-design-pipe.mjs -- writes the pipelined designs of the Design Studio (DS-3 step 2, HDL Design Studio roadmap §9.4):
//   content/designs/riscv-pipe.json     the Chapter 8 pipelined processor, built from the component library, as src/uarch/pipe.js runs it
//                                       in the hazard mode `full` (forwarding from MEM and WB, load-use stall, flush on a redirect), branches
//                                       and jumps resolved in EX, no branch predictor, no early resolution (author's decision of 2026-11-20)
//   content/designs/riscv-pipe-m.overlay.json   the same with RV32M: the step-0 `muldiv` unit in EX (combinational), the ALU decoder widened by
//                                       funct7[0]; shipped as an overlay of riscv-pipe.json (src/hdl/design-overlay.js), found by
//                                       tools/design-overlay-diff.mjs from `withM`, which stays the source (the full design is derived at load)
// Both are form-2 designs (mavilera-design/2, the tables inline). The decoders, the ALU and the immediates are the Chapter 6 tables
// (content/data/ch06-tables.json, as Pipeline reads them). The hazard unit is three editable tables, written here from the rules of
// Pipeline (the book's hazard unit is code in its RTL, not a table):
//   forwarding   (pattern-rows, one component per operand, hu_fwd_a and hu_fwd_b, sharing the table)
//                inputs mem_hit, wb_hit; output fwd_sel. One row is one forwarding path:
//                   mem_hit 1                 -> 10  forward the EX/MEM result (exres_mem)
//                   mem_hit 0, wb_hit 1       -> 01  forward the MEM/WB result (result_wb)
//                mem_hit is RegWrite_mem AND rd_mem != 0 AND rd_mem == rs1_ex (rs2_ex for operand B); wb_hit likewise for WB.
//                The WB row names mem_hit = 0 so that the rows do not overlap: the priority of MEM over WB is in the table, and the
//                design check (conflicting-rows) stays quiet. No row for a source gives fwd_sel 00, the register value read in ID.
//   hazard       (pattern-rows, hu_hazard) inputs load_use, redirect; outputs stall_if, stall_id, flush_id, flush_ex. One row is one
//                hazard rule: the load-use stall (hold PC and IF/ID, a bubble into ID/EX) and the flush on a redirect (taken branch or
//                jump in EX: bubbles into IF/ID and ID/EX). load_use is MemRead_ex AND rd_ex != 0 AND rd_ex equals rs1_id or rs2_id;
//                redirect is PCSel_ex. The two rules cannot apply together (the instruction in EX is a load or a branch or a jump), so
//                the combination load_use = 1, redirect = 1 does not occur; the redirect row names load_use = 0 so that the rows do
//                not overlap (a load-use stall wins in that unreachable combination).
// The laboratory stages of the spec (WS-F-054, WS-V-022) are table edits of this design, the modes of Pipeline:
//   none    no forwarding row, no hazard row          mem    the MEM row only, no hazard row     memwb   both forwarding rows, no hazard row
//   stall   both forwarding rows and the load-use row     full   all rows (this design)
// Retirement information (for the adapter of step 3): the nets valid_if (the fetched word is not 0, as Pipeline treats the word 0 as a
// bubble), valid_id, valid_ex, valid_mem, valid_wb are registers beside the pipeline registers (cleared with them: a flush or a load-use
// bubble makes a stage invalid), and pc_mem, pc_wb carry the instruction's PC from pc_ex to WB. An instruction retires in the cycle where
// valid_wb is 1 and instr_wb is not the halt, ecall or ebreak word.
// Component ids are the block names of the pipeline drawing (content/geometry/ch08.json) where one component is one block (pcm, pc, imem,
// add4, rf, imm, dec, bm, alu, tm, tadd, bc, xm, dm, rm, fa, fb); each pipeline register r1..r4 is several components named r1_<field>,
// r2_<field>, ... (one per field), all drawn as the block of the register; the hazard unit has no block in the drawing. Net names are the
// 90 names of PIPE_SIGNALS (src/uarch/signals.js) plus the nets the model has no name for. Writes of the register file and of the data
// memory are gated with NOT reset (nets reg_we, mem_we), as in the single-cycle and multicycle designs: without it a write in WB or MEM would
// happen on a reset edge. Every register resets to 0 (a bubble, PC 0).
//   node tools/make-design-pipe.mjs [--check]     (--check writes nothing and exits 1 where a file differs from what would be written)
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESIGN_FORMAT } from '../src/hdl/design.js';
import { designFileTexts } from './design-overlay-diff.mjs';
import { PROFILES } from '../src/core/profiles.js';
import { PIPE_SIGNALS } from '../src/uarch/signals.js';
import { M_EXT, MEXT_CODE } from './make-design-multi.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
export const copy = (v) => JSON.parse(JSON.stringify(v));
export const COPY = 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: content (book-derived; Apache-2.0).';

// the opcodes pipe.js names (uses_rs1, uses_rs2, the branch test of the fetch stage)
const OP = { R: 0b0110011, STORE: 0b0100011, BRANCH: 0b1100011, LUI: 0b0110111, AUIPC: 0b0010111, JAL: 0b1101111 };

export const slice = (id, from, out, lsb, width, inWidth = 32) => ({ id, type: 'slice', params: { inWidth, lsb, width }, connect: { in: from, out } });
export const gate = (id, op, ins, y) => ({ id, type: 'gate', params: { inputs: ins.length, op, width: 1 }, connect: { ...Object.fromEntries(ins.map((n, k) => [`in${k}`, n])), y } });
export const mux = (id, ins, sel, y, width = 32) => ({ id, type: 'mux', params: { inputs: ins.length, width }, connect: { ...Object.fromEntries(ins.map((n, k) => [`in${k}`, n])), sel, y } });
export const cmp = (id, op, a, b, y, width) => ({ id, type: 'comparator', params: { op, width }, connect: { a, b, y } });
export const konst = (id, value, width, y = id) => ({ id, type: 'constant', params: { value, width }, connect: { y } });
export const adder = (id, a, b, y) => ({ id, type: 'adder', params: { width: 32 }, connect: { a, b, y } });
export const register = (id, d, q, width, { en, clear } = {}) => ({
  id, type: 'register', params: { resetValue: 0, width, ...(en ? { enable: true } : {}), ...(clear ? { clear: true } : {}) },
  connect: { d, q, ...(en ? { en } : {}), ...(clear ? { clear } : {}) },
});
export const nets = (...list) => list.map(([name, width, input]) => ({ name, width, ...(input ? { input: true } : {}) }));

// the pipeline registers: [field, width, input net, output net]; the register is named r<k>_<field>
const STAGES = {
  r1: { opts: { en: 'id_en', clear: 'flush_id' }, fields: [['instr', 32, 'instr_if', 'instr_id'], ['pc', 32, 'pc_if', 'pc_id'], ['pc_plus4', 32, 'pc_plus4_if', 'pc_plus4_id'], ['pred', 1, 'pred_if', 'pred_id'], ['valid', 1, 'valid_if', 'valid_id']] },
  r2: { opts: { clear: 'flush_ex' }, fields: [['instr', 32, 'instr_id', 'instr_ex'], ['pc', 32, 'pc_id', 'pc_ex'], ['pc_plus4', 32, 'pc_plus4_id', 'pc_plus4_ex'], ['rs1_val', 32, 'rs1_val_id', 'rs1_val_ex'],
    ['rs2_val', 32, 'rs2_val_id', 'rs2_val_ex'], ['imm', 32, 'imm_id', 'imm_ex'], ['rs1', 5, 'rs1_id', 'rs1_ex'], ['rs2', 5, 'rs2_id', 'rs2_ex'], ['rd', 5, 'rd_id', 'rd_ex'],
    ['funct3', 3, 'funct3_id', 'funct3_ex'], ['pred', 1, 'pred_id', 'pred_ex'], ['RegWrite', 1, 'RegWrite_id', 'RegWrite_ex'], ['ALUSrc', 1, 'ALUSrc_id', 'ALUSrc_ex'],
    ['MemWrite', 1, 'MemWrite_id', 'MemWrite_ex'], ['Branch', 1, 'Branch_id', 'Branch_ex'], ['Jump', 1, 'Jump_id', 'Jump_ex'], ['TargetSrc', 1, 'TargetSrc_id', 'TargetSrc_ex'],
    ['ResultSel', 2, 'ResultSel_id', 'ResultSel_ex'], ['ALUCtrl', 4, 'ALUCtrl_id', 'ALUCtrl_ex'], ['valid', 1, 'valid_id', 'valid_ex']] },
  r3: { opts: {}, fields: [['instr', 32, 'instr_ex', 'instr_mem'], ['exres', 32, 'exres_ex', 'exres_mem'], ['store_data', 32, 'fwd_b_ex', 'store_data_mem'], ['rd', 5, 'rd_ex', 'rd_mem'],
    ['RegWrite', 1, 'RegWrite_ex', 'RegWrite_mem'], ['MemWrite', 1, 'MemWrite_ex', 'MemWrite_mem'], ['ResultSel', 2, 'ResultSel_ex', 'ResultSel_mem'], ['pc', 32, 'pc_ex', 'pc_mem'],
    ['valid', 1, 'valid_ex', 'valid_mem']] },
  r4: { opts: {}, fields: [['instr', 32, 'instr_mem', 'instr_wb'], ['exres', 32, 'exres_mem', 'exres_wb'], ['rdata', 32, 'rdata_mem', 'rdata_wb'], ['rd', 5, 'rd_mem', 'rd_wb'],
    ['RegWrite', 1, 'RegWrite_mem', 'RegWrite_wb'], ['ResultSel', 2, 'ResultSel_mem', 'ResultSel_wb'], ['pc', 32, 'pc_mem', 'pc_wb'], ['valid', 1, 'valid_mem', 'valid_wb']] },
};

/** The forwarding and hazard tables (rows in the order of priority; `used_by` says what each row is). */
export function hazardTables() {
  return {
    forwarding: [
      { mem_hit: '1', wb_hit: 'x', fwd_sel: '10', used_by: 'forward from MEM: the result of the instruction one ahead (exres_mem)' },
      { mem_hit: '0', wb_hit: '1', fwd_sel: '01', used_by: 'forward from WB: the result of the instruction two ahead (result_wb)' },
    ],
    hazard: [
      { load_use: '1', redirect: 'x', stall_if: '1', stall_id: '1', flush_id: '0', flush_ex: '1', used_by: 'load-use stall: hold the PC and IF/ID, a bubble into ID/EX' },
      { load_use: '0', redirect: '1', stall_if: '0', stall_id: '0', flush_id: '1', flush_ex: '1', used_by: 'taken branch or jump resolved in EX: bubbles into IF/ID and ID/EX' },
    ],
  };
}

/** The base design (Chapter 8, hazard mode full, no predictor), form 2. */
export function baseDesign() {
  const t6 = json('content', 'data', 'ch06-tables.json');
  const tables = {
    alu_decoder: copy(t6.alu_decoder),
    alu_ops: copy(t6.alu_ops),
    branch_cond: copy(t6.branch_cond),
    ...hazardTables(),
    imm_sel: copy(t6.imm_sel),
    main_decoder: copy(t6.main_decoder),
  };
  const immB = t6.imm_sel.find((r) => String(r.format)[0] === 'B');
  if (!immB) throw new Error('the immediate table has no B format');
  const mainOut = t6.main_decoder.signals.map((name) => ({ name, width: t6.main_decoder.columns[0].values[name].length }));
  const extra = nets(
    ['clk', 1, true], ['reset', 1, true],
    // IF
    ['pc_seq_if', 32], ['pc_en', 1], ['four', 32], ['sel_b', 3], ['op_if', 7], ['is_branch_if', 1], ['op_branch', 7], ['zero32', 32], ['valid_if', 1],
    // ID
    ['id_en', 1], ['rs1_raw', 5], ['rs2_raw', 5], ['zero5', 5], ['is_rtype', 1], ['op_lui', 7], ['op_auipc', 7], ['op_jal', 7], ['op_r', 7], ['op_store', 7],
    ['is_lui', 1], ['is_auipc', 1], ['is_jal', 1], ['is_r', 1], ['is_store', 1], ['is_branch_id', 1], ['valid_id', 1], ['no_rs1', 1],
    // EX
    ['target_hi_ex', 31], ['zero1', 1], ['br_hit_ex', 1], ['br_mis_ex', 1], ['br_redir_ex', 1], ['valid_ex', 1],
    ['rd_mem_nz', 1], ['rd_wb_nz', 1], ['eq_mem_a', 1], ['eq_wb_a', 1], ['eq_mem_b', 1], ['eq_wb_b', 1], ['mem_hit_a', 1], ['wb_hit_a', 1], ['mem_hit_b', 1], ['wb_hit_b', 1],
    ['rd_ex_nz', 1], ['eq_lu_a', 1], ['eq_lu_b', 1], ['lu_any', 1], ['load_use', 1], ['rs_load', 2],
    // MEM, WB
    ['pc_mem', 32], ['valid_mem', 1], ['mem_we', 1], ['pc_wb', 32], ['valid_wb', 1], ['load_wb', 1], ['reg_we', 1], ['run', 1],
  );
  const netList = [...PIPE_SIGNALS.map((s) => ({ name: s.name, width: s.width })), ...extra];
  const components = [
    // ---- IF: the PC (held while stalled), the instruction memory, PC + 4, and (for a later predictor) the branch-target adder and the prediction
    register('pc', 'pc_next', 'pc_if', 32, { en: 'pc_en' }),
    gate('g_pc_en', 'not', ['stall_if'], 'pc_en'),
    { id: 'imem', type: 'instruction_memory', params: { addrWidth: 32, width: 32, words: 256 }, connect: { addr: 'pc_if', rdata: 'instr_if' } },
    konst('four', 4, 32),
    adder('add4', 'pc_if', 'four', 'pc_plus4_if'),
    konst('c_sel_b', parseInt(immB.ImmSel, 2), 3, 'sel_b'),
    { id: 'immb', type: 'immediate_generator', params: { selWidth: 3, table: 'imm_sel' }, connect: { imm: 'imm_b_if', instr: 'instr_if', sel: 'sel_b' } },
    adder('padd', 'pc_if', 'imm_b_if', 'pc_pred_if'),
    konst('c_no_predictor', 0, 1, 'predict_taken'),
    slice('s_op_if', 'instr_if', 'op_if', 0, 7),
    konst('c_op_branch', OP.BRANCH, 7, 'op_branch'),
    cmp('c_is_branch_if', 'eq', 'op_if', 'op_branch', 'is_branch_if', 7),
    gate('g_pred_if', 'and', ['predict_taken', 'is_branch_if'], 'pred_if'),
    mux('pm', ['pc_plus4_if', 'pc_pred_if'], 'pred_if', 'pc_seq_if'),
    konst('zero32', 0, 32),
    cmp('c_valid_if', 'ne', 'instr_if', 'zero32', 'valid_if', 32),
    // ---- the pipeline registers
    ...Object.entries(STAGES).flatMap(([r, { opts, fields }]) => fields.map(([f, w, d, q]) => register(`${r}_${f}`, d, q, w, opts))),
    // ---- ID: the fields, a source field the instruction does not read is x0 (so that it never causes a forward or a stall), the decoders
    slice('s_op_id', 'instr_id', 'op_id', 0, 7),
    slice('s_rd_id', 'instr_id', 'rd_id', 7, 5),
    slice('s_funct3_id', 'instr_id', 'funct3_id', 12, 3),
    slice('s_rs1_raw', 'instr_id', 'rs1_raw', 15, 5),
    slice('s_rs2_raw', 'instr_id', 'rs2_raw', 20, 5),
    slice('s_instr30_id', 'instr_id', 'instr30_id', 30, 1),
    slice('s_is_rtype', 'op_id', 'is_rtype', 5, 1, 7),
    konst('c_op_lui', OP.LUI, 7, 'op_lui'), konst('c_op_auipc', OP.AUIPC, 7, 'op_auipc'), konst('c_op_jal', OP.JAL, 7, 'op_jal'),
    konst('c_op_r', OP.R, 7, 'op_r'), konst('c_op_store', OP.STORE, 7, 'op_store'),
    cmp('c_is_lui', 'eq', 'op_id', 'op_lui', 'is_lui', 7), cmp('c_is_auipc', 'eq', 'op_id', 'op_auipc', 'is_auipc', 7), cmp('c_is_jal', 'eq', 'op_id', 'op_jal', 'is_jal', 7),
    cmp('c_is_r', 'eq', 'op_id', 'op_r', 'is_r', 7), cmp('c_is_store', 'eq', 'op_id', 'op_store', 'is_store', 7), cmp('c_is_branch_id', 'eq', 'op_id', 'op_branch', 'is_branch_id', 7),
    gate('g_no_rs1', 'or', ['is_lui', 'is_auipc', 'is_jal'], 'no_rs1'),
    gate('g_uses_rs1', 'not', ['no_rs1'], 'uses_rs1'),
    gate('g_uses_rs2', 'or', ['is_r', 'is_store', 'is_branch_id'], 'uses_rs2'),
    konst('zero5', 0, 5),
    mux('m_rs1', ['zero5', 'rs1_raw'], 'uses_rs1', 'rs1_id', 5),
    mux('m_rs2', ['zero5', 'rs2_raw'], 'uses_rs2', 'rs2_id', 5),
    { id: 'dec', type: 'table_decoder', params: { form: 'opcode-columns', inputs: [{ name: 'op', width: 7 }], outputs: mainOut, table: 'main_decoder' },
      connect: { op: 'op_id', ...Object.fromEntries(mainOut.map((o) => [o.name, `${o.name}_id`])) } },
    { id: 'alu_dec', type: 'table_decoder', params: { form: 'pattern-rows', inputs: [{ name: 'ALUOp', width: 2 }, { name: 'is_rtype', width: 1 }, { name: 'funct3', width: 3 }, { name: 'instr30', width: 1 }], outputs: [{ name: 'ALUCtrl', width: 4 }], table: 'alu_decoder' },
      connect: { ALUCtrl: 'ALUCtrl_id', ALUOp: 'ALUOp_id', funct3: 'funct3_id', instr30: 'instr30_id', is_rtype: 'is_rtype' } },
    { id: 'imm', type: 'immediate_generator', params: { selWidth: 3, table: 'imm_sel' }, connect: { imm: 'imm_id', instr: 'instr_id', sel: 'ImmSel_id' } },
    // the write-first register file: the instruction in WB writes while the instruction in ID reads, and ID sees the new value
    { id: 'rf', type: 'register_file', params: { width: 32, words: 32, writeFirst: true }, connect: { ra1: 'rs1_id', ra2: 'rs2_id', wa: 'rd_wb', wd: 'result_wb', we: 'reg_we', rd1: 'rs1_val_id', rd2: 'rs2_val_id' } },
    gate('g_id_en', 'not', ['stall_id'], 'id_en'),
    // ---- the hazard unit: flags, and the two tables
    konst('c_rs_load', 1, 2, 'rs_load'),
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
    konst('c_zero1', 0, 1, 'zero1'),
    { id: 'tclr', type: 'concat', params: { widths: [1, 31] }, connect: { in0: 'zero1', in1: 'target_hi_ex', out: 'pc_target_ex' } },
    mux('xm', ['alu_y_ex', 'alu_y_ex', 'pc_plus4_ex', 'pc_target_ex'], 'ResultSel_ex', 'exres_ex'),
    gate('g_br_hit', 'and', ['Branch_ex', 'BranchTaken_ex'], 'br_hit_ex'),
    gate('g_taken', 'or', ['Jump_ex', 'br_hit_ex'], 'taken_ex'),
    gate('g_br_mis', 'xor', ['BranchTaken_ex', 'pred_ex'], 'br_mis_ex'),
    gate('g_br_redir', 'and', ['Branch_ex', 'br_mis_ex'], 'br_redir_ex'),
    gate('g_pcsel', 'or', ['Jump_ex', 'br_redir_ex'], 'PCSel_ex'),
    mux('rdm', ['pc_plus4_ex', 'pc_target_ex'], 'taken_ex', 'pc_redirect_ex'),
    mux('pcm', ['pc_seq_if', 'pc_redirect_ex'], 'PCSel_ex', 'pc_next'),
    // ---- MEM and WB
    { id: 'dm', type: 'data_memory', params: { addrWidth: 32, width: 32, words: 256 }, connect: { addr: 'exres_mem', rdata: 'rdata_mem', wdata: 'store_data_mem', we: 'mem_we' } },
    cmp('c_load_wb', 'eq', 'ResultSel_wb', 'rs_load', 'load_wb', 2),
    mux('rm', ['exres_wb', 'rdata_wb'], 'load_wb', 'result_wb'),
    // ---- writes are gated with NOT reset
    gate('g_run', 'not', ['reset'], 'run'),
    gate('g_reg_we', 'and', ['RegWrite_wb', 'run'], 'reg_we'),
    gate('g_mem_we', 'and', ['MemWrite_mem', 'run'], 'mem_we'),
  ];
  const ids = new Set(components.map((c) => c.id));
  const blocks = Object.fromEntries([
    ...['pcm', 'pc', 'imem', 'add4', 'rf', 'imm', 'dec', 'bm', 'alu', 'tm', 'tadd', 'bc', 'xm', 'dm', 'rm', 'fa', 'fb'].map((b) => [b, b]),
    ['alu_dec', 'dec'],
    ...Object.entries(STAGES).flatMap(([r, { fields }]) => fields.map(([f]) => [`${r}_${f}`, r])),
  ]);
  for (const id of Object.keys(blocks)) if (!ids.has(id)) throw new Error(`layout names the component ${id}, which the design does not have`);
  return {
    _copyright: COPY,
    format: DESIGN_FORMAT,
    kind: 'graph-constrained RTL (tiers 1 and 2), the Chapter 8 pipelined processor as drawn in the views and computed by Pipeline in the hazard mode full (no branch predictor, branches resolved in EX); the decoder tables are the book\'s, the forwarding and hazard tables are written from the rules of Pipeline',
    name: 'riscv_pipe',
    profile: 'ch08',
    hardware: {
      clock: 'clk',
      reset: 'reset',
      name: 'riscv_pipe',
      isa: [...PROFILES.ch08.isa].sort(),
      tables,
      tablesFrom: {
        path: ['content/data/ch06-tables.json'],
        _source: { ch06: t6._source ?? null },
        written: ['forwarding', 'hazard'],
      },
      nets: netList,
      components,
    },
    teaching: { dictionary: 'src/uarch/signals.js#PIPE_SIGNALS', signals: Object.fromEntries(PIPE_SIGNALS.map((s) => [s.name, s.name])) },
    layout: { geometry: 'content/geometry/ch08.json', blocks },
  };
}

/**
 * The same design with RV32M, as a minimal change (as withM of tools/make-design-multi.mjs): the ALU decoder gets a sixth input `mext`
 * (funct7[0], instruction bit 25, of an R-type instruction: bit 25 of instr_id AND is_rtype) and one row that gives the code 1110 to
 * ALUOp 10 with mext 1; every other ALUOp 10 row says mext 0, the others x. The ALU has no row for 1110 and gives 0; the multiply and
 * divide unit `md` (operands src_a_ex and src_b_ex, after forwarding, operation funct3_ex) has its result chosen for the EX result when
 * ALUCtrl_ex is 1110 (net ex_y_ex, the input 0 and 1 of the result multiplexer xm). The unit is combinational: an M instruction takes
 * the one EX cycle of any other, its result is forwarded like an ALU result, and no stall is needed.
 */
export function withM(base) {
  const d = copy(base);
  const hw = d.hardware;
  d.name = 'riscv_pipe_m'; hw.name = 'riscv_pipe_m';
  d.kind = `${base.kind}; with RV32M: a multiply and divide unit in EX, the ALU decoder widened by funct7[0]`;
  hw.isa = [...new Set([...base.hardware.isa, ...M_EXT])].sort();
  const rows = hw.tables.alu_decoder;
  for (const r of rows) r.mext = r.ALUOp === '10' ? '0' : 'x';
  const at = rows.findIndex((r) => r.used_by === 'sra, srai') + 1;
  if (at === 0) throw new Error('the base ALU decoder has no sra, srai row');
  rows.splice(at, 0, { ALUOp: '10', is_rtype: '1', funct3: 'xxx', instr30: 'x', mext: '1', ALUCtrl: MEXT_CODE, used_by: 'mul, mulh, mulhsu, mulhu, div, divu, rem, remu: the unit md' });
  const dec = hw.components.find((c) => c.id === 'alu_dec');
  dec.params.inputs.push({ name: 'mext', width: 1 });
  dec.connect.mext = 'mext_id';
  hw.nets.push(...nets(['instr25_id', 1], ['mext_id', 1], ['md_y_ex', 32], ['md_code', 4], ['is_md_ex', 1], ['ex_y_ex', 32]));
  const xm = hw.components.find((c) => c.id === 'xm');
  xm.connect.in0 = 'ex_y_ex'; xm.connect.in1 = 'ex_y_ex';
  hw.components.push(
    slice('s_instr25_id', 'instr_id', 'instr25_id', 25, 1),
    gate('g_mext', 'and', ['is_rtype', 'instr25_id'], 'mext_id'),
    { id: 'md', type: 'muldiv', params: { width: 32 }, connect: { a: 'src_a_ex', b: 'src_b_ex', op: 'funct3_ex', y: 'md_y_ex' } },
    konst('c_md_code', parseInt(MEXT_CODE, 2), 4, 'md_code'),
    cmp('c_is_md', 'eq', 'ALUCtrl_ex', 'md_code', 'is_md_ex', 4),
    mux('exm', ['alu_y_ex', 'md_y_ex'], 'is_md_ex', 'ex_y_ex'),
  );
  return d;
}

export const FILES = { 'riscv-pipe.json': () => baseDesign(), 'riscv-pipe-m.json': () => withM(baseDesign()) };
/** Designs shipped as an overlay of another (src/hdl/design-overlay.js) instead of in full: the file `riscv-pipe-m.overlay.json`. */
export const OVERLAYS = { 'riscv-pipe-m.json': 'riscv-pipe.json' };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  let differ = 0;
  for (const name of Object.keys(OVERLAYS)) { // the full file of an overlaid design is no longer shipped
    if (existsSync(join(ROOT, 'content', 'designs', name))) { console.log(`STALE content/designs/${name} (shipped as ${name.replace(/\.json$/, '.overlay.json')})`); differ++; }
  }
  for (const [name, text] of Object.entries(designFileTexts(FILES, OVERLAYS, { copyright: COPY }))) {
    const path = join(ROOT, 'content', 'designs', name);
    if (check) {
      let old = '';
      try { old = readFileSync(path, 'utf8'); } catch { /* missing */ }
      if (old !== text) { console.log(`DIFFERS content/designs/${name}`); differ++; }
    } else { writeFileSync(path, text); console.log(`written content/designs/${name} (${text.length} bytes)`); }
  }
  process.exitCode = differ ? 1 : 0;
}
