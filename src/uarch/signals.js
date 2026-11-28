// signals.js -- signal dictionary of the microarchitecture models (spec §5.2):
// name, width, kind, RTL instance path and value meanings, in the book's
// names (spec §8.1; Chapter 6 tables tab:sc-signals, tab:sc-imm,
// tab:sc-alu-ops; spec §8.2 and tab:mc-signals for Chapter 7; spec §8.3 and
// NOTATION_GUIDE §2b for Chapter 8). `values` maps a binary code to what it selects, in signal
// names; the interface adds prose from strings.js. `rtl` is the hierarchical
// name inside the processor instance, used only by the RTL lock-step check
// (WS-V-021). Pure data.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

const ctrl = (name, width, values = null, rtl = name) => ({ name, width, kind: 'control', values, rtl });
const data = (name, width, rtl = name) => ({ name, width, kind: 'data', values: null, rtl });

/** Chapter 6 single-cycle processor, rv32i_single (spec §8.1). */
export const SINGLE_SIGNALS = Object.freeze([
  // control: main decoder, ALU decoder, branch condition, next-PC selection
  ctrl('RegWrite', 1),
  ctrl('ImmSel', 3, { '000': 'I', '001': 'S', '010': 'B', '011': 'U', 100: 'J' }),
  ctrl('ALUSrc', 1, { 0: 'rs2_val', 1: 'imm' }),
  ctrl('MemWrite', 1),
  ctrl('ResultSel', 2, { '00': 'alu_y', '01': 'rdata', 10: 'pc_plus4', 11: 'pc_target' }),
  ctrl('Branch', 1, null, 'u_ctrl.Branch'),
  ctrl('Jump', 1, null, 'u_ctrl.Jump'),
  ctrl('ALUOp', 2, { '00': 'add', '01': 'sub', 10: 'funct3', 11: 'pass' }, 'u_ctrl.ALUOp'),
  ctrl('TargetSrc', 1, { 0: 'pc', 1: 'rs1_val' }),
  ctrl('ALUCtrl', 4, {
    '0000': 'add', 1000: 'sub', '0001': 'sll', '0010': 'slt', '0011': 'sltu', '0100': 'xor',
    '0101': 'srl', 1101: 'sra', '0110': 'or', '0111': 'and', 1111: 'pass',
  }),
  ctrl('BranchTaken', 1, null, 'u_ctrl.BranchTaken'),
  ctrl('PCSel', 1, { 0: 'pc_plus4', 1: 'pc_target' }),
  // data
  data('pc', 32), data('pc_plus4', 32), data('target_base', 32), data('pc_target', 32),
  data('pc_next', 32), data('instr', 32), data('op', 7), data('rs1', 5), data('rs2', 5),
  data('rd', 5), data('funct3', 3), data('instr30', 1), data('imm', 32),
  data('rs1_val', 32), data('rs2_val', 32), data('src_b', 32), data('alu_y', 32),
  data('zero', 1), data('lt', 1), data('ltu', 1), data('rdata', 32), data('result', 32),
]);

/** Signals added by the laboratory extension "xori and lbu" (Chapter 6; spec WS-F-036). */
export const SINGLE_EXT_SIGNALS = Object.freeze([data('load_val', 32)]);

// Value meanings shared by the stage-suffixed signals of Chapter 8.
const V = {
  ImmSel: SINGLE_SIGNALS.find((s) => s.name === 'ImmSel').values,
  ALUOp: SINGLE_SIGNALS.find((s) => s.name === 'ALUOp').values,
  ALUCtrl: SINGLE_SIGNALS.find((s) => s.name === 'ALUCtrl').values,
  ResultSel: { '00': 'alu_y', '01': 'rdata', 10: 'pc_plus4', 11: 'pc_target' },
  fwd: (reg) => ({ '00': `${reg}_ex`, '01': 'result_wb', 10: 'exres_mem' }),
};

/**
 * Chapter 8 pipelined processor, rv32i_pipe (spec §8.3; NOTATION_GUIDE §2b):
 * every signal carries the stage that uses it as a suffix. `stage` is the
 * stage of the signal; pipeline-register outputs are the signals of the
 * stage after the register (instr_id is the output of IF/ID).
 */
export const PIPE_SIGNALS = Object.freeze([
  // IF
  ...[data('pc_if', 32), data('pc_next', 32), data('pc_plus4_if', 32), data('instr_if', 32),
    data('imm_b_if', 32), data('pc_pred_if', 32), ctrl('predict_taken', 1), ctrl('pred_if', 1)].map((s) => ({ ...s, stage: 'IF' })),
  // ID
  ...[data('instr_id', 32), data('pc_id', 32), data('pc_plus4_id', 32), ctrl('pred_id', 1),
    data('op_id', 7), data('rs1_id', 5), data('rs2_id', 5), data('rd_id', 5), data('funct3_id', 3),
    data('instr30_id', 1), ctrl('uses_rs1', 1), ctrl('uses_rs2', 1),
    data('rs1_val_id', 32), data('rs2_val_id', 32), data('imm_id', 32),
    ctrl('RegWrite_id', 1), ctrl('ImmSel_id', 3, V.ImmSel), ctrl('ALUSrc_id', 1, { 0: 'fwd_b_ex', 1: 'imm_ex' }),
    ctrl('MemWrite_id', 1), ctrl('ResultSel_id', 2, V.ResultSel), ctrl('Branch_id', 1), ctrl('Jump_id', 1),
    ctrl('ALUOp_id', 2, V.ALUOp), ctrl('TargetSrc_id', 1, { 0: 'pc_ex', 1: 'src_a_ex' }),
    ctrl('ALUCtrl_id', 4, V.ALUCtrl)].map((s) => ({ ...s, stage: 'ID' })),
  // EX
  ...[data('instr_ex', 32), data('pc_ex', 32), data('pc_plus4_ex', 32), ctrl('pred_ex', 1),
    data('rs1_ex', 5), data('rs2_ex', 5), data('rd_ex', 5), data('funct3_ex', 3),
    data('rs1_val_ex', 32), data('rs2_val_ex', 32), data('imm_ex', 32),
    ctrl('RegWrite_ex', 1), ctrl('ALUSrc_ex', 1, { 0: 'fwd_b_ex', 1: 'imm_ex' }), ctrl('MemWrite_ex', 1),
    ctrl('ResultSel_ex', 2, V.ResultSel), ctrl('Branch_ex', 1), ctrl('Jump_ex', 1),
    ctrl('TargetSrc_ex', 1, { 0: 'pc_ex', 1: 'src_a_ex' }), ctrl('ALUCtrl_ex', 4, V.ALUCtrl), ctrl('MemRead_ex', 1),
    data('src_a_ex', 32), data('fwd_b_ex', 32), data('src_b_ex', 32), data('alu_y_ex', 32),
    data('zero_ex', 1), data('lt_ex', 1), data('ltu_ex', 1), ctrl('BranchTaken_ex', 1),
    data('target_base_ex', 32), data('target_sum_ex', 32), data('pc_target_ex', 32),
    ctrl('taken_ex', 1), ctrl('PCSel_ex', 1, { 0: 'prediction', 1: 'pc_redirect_ex' }),
    data('pc_redirect_ex', 32), data('exres_ex', 32)].map((s) => ({ ...s, stage: 'EX' })),
  // MEM
  ...[data('instr_mem', 32), data('exres_mem', 32), data('store_data_mem', 32), data('rd_mem', 5),
    ctrl('RegWrite_mem', 1), ctrl('MemWrite_mem', 1), ctrl('ResultSel_mem', 2, V.ResultSel),
    ctrl('MemRead_mem', 1), data('rdata_mem', 32)].map((s) => ({ ...s, stage: 'MEM' })),
  // WB
  ...[data('instr_wb', 32), data('exres_wb', 32), data('rdata_wb', 32), data('rd_wb', 5),
    ctrl('RegWrite_wb', 1), ctrl('ResultSel_wb', 2, V.ResultSel), data('result_wb', 32)].map((s) => ({ ...s, stage: 'WB' })),
  // hazard unit
  ...[ctrl('fwd_sel_a', 2, V.fwd('rs1_val')), ctrl('fwd_sel_b', 2, V.fwd('rs2_val')),
    ctrl('stall_if', 1), ctrl('stall_id', 1), ctrl('flush_id', 1), ctrl('flush_ex', 1)].map((s) => ({ ...s, stage: 'hazard' })),
]);

/**
 * Signals of the Chapter 8 model that are not names of rv32i_pipe.sv, so not in the
 * RTL lock-step: pc_seq_if, the fetch stage's own choice between PC + 4 and the
 * predicted target (unnamed in the RTL, drawn with the prediction hardware), and the
 * signals of early branch resolution in ID (WS-F-057, an extension, not the book's
 * reference processor). `extension` marks the latter.
 */
export const PIPE_EXT_SIGNALS = Object.freeze([
  { ...data('pc_seq_if', 32, null), stage: 'IF' },
  ...[ctrl('fwd_id_a', 2, { '00': 'rs1_val_id', 10: 'exres_mem' }, null), ctrl('fwd_id_b', 2, { '00': 'rs2_val_id', 10: 'exres_mem' }, null),
    data('cmp_a_id', 32, null), data('cmp_b_id', 32, null), ctrl('BranchTaken_id', 1, null, null), data('pc_target_id', 32, null),
    ctrl('taken_id', 1, null, null), ctrl('PCSel_id', 1, { 0: 'pc_seq_if', 1: 'pc_redirect_id' }, null),
    data('pc_redirect_id', 32, null)].map((s) => ({ ...s, stage: 'ID', extension: true })),
]);

export const SIGNAL_INFO = Object.freeze(Object.fromEntries(
  [...SINGLE_SIGNALS, ...SINGLE_EXT_SIGNALS, ...PIPE_SIGNALS, ...PIPE_EXT_SIGNALS].map((s) => [s.name, s])));

// --- the application's own RV32IM pipelined processor (HDL Design Studio DS-3b; content/designs/riscv-rv32im.json, drawing
// content/geometry/rv32i.json) --------------------------------------------------------------------------------------------------
// The signals are the nets that the drawing shows, in the Chapter 8 names where a net has the same function and a new name where it has
// not. A signal of the Chapter 8 dictionary with the same meaning is taken from PIPE_SIGNALS as it is (`pipe`); the others are defined
// here. `values` names the signal each code selects (as PIPE_SIGNALS does); a code that stands for an event or a size has its words in the
// interface strings (src/arch/riscv/strings.js, `codes`, named by `codes` here), and every signal has its display text there too
// (`rv32i.signals`). Nothing here is a model of the processor: the nets are read from the design that runs.
const pipe = (name, over = {}) => ({ ...PIPE_SIGNALS.find((s) => s.name === name), ...over });
const at = (stage, ...list) => list.map((s) => ({ ...s, stage }));
const flag = (name, codes = null) => ({ ...ctrl(name, 1), ...(codes ? { codes } : {}) });
const EVENT_CODE = (name) => ({ ...ctrl(name, 3), codes: 'event' });
const RV_ALU = { ...V.ALUCtrl, 1110: 'muldiv' }; // the code of the multiply and divide unit, which the ALU decoder gives with funct7[0]

/**
 * The signals of the RV32IM pipelined processor (`riscv_rv32im`): name, width, kind, stage ('hazard' for the hazard unit and the stall and
 * enable unit), value codes, RTL path (the net's own name in the generated SystemVerilog). One entry for each net the drawing shows, which
 * a test keeps equal to the drawing's.
 */
export const RV32IM_SIGNALS = Object.freeze([
  // IF
  ...at('IF', pipe('pc_next'), pipe('pc_if'), pipe('pc_plus4_if'), data('instr_raw_if', 32), data('zero32', 32), pipe('instr_if'),
    flag('fetch_ok_if'), flag('valid_if'), flag('ifault_if'), flag('imem_ready')),
  // ID
  ...at('ID', pipe('instr_id'), data('rs1_raw', 5), data('rs2_raw', 5), data('rd_raw', 5), pipe('op_id'), pipe('funct3_id'), data('funct7_id', 7),
    pipe('instr30_id'), data('instr25_id', 1), pipe('RegWrite_id'), pipe('ALUSrc_id'), pipe('Branch_id'), pipe('Jump_id'), pipe('TargetSrc_id'),
    pipe('ResultSel_id'), ctrl('ALUCtrl_id', 4, RV_ALU), pipe('MemWrite_id'), pipe('rs1_id'), pipe('rs2_id'), pipe('rd_id'), pipe('imm_id'),
    flag('ifault_id'), EVENT_CODE('event_id'), pipe('pc_id'), pipe('pc_plus4_id'), pipe('rs1_val_id'), pipe('rs2_val_id'),
    data('rs1_val_d', 32), data('rs2_val_d', 32), pipe('ALUOp_id'), flag('is_rtype'), flag('sys_ok_id'), flag('MemWrite_dec'), flag('legal_id'),
    flag('is_ecall_id'), pipe('ImmSel_id')),
  // EX
  ...at('EX', pipe('rs1_val_ex'), pipe('rs2_val_ex'), pipe('src_a_ex'), pipe('fwd_b_ex'), pipe('imm_ex'), pipe('src_b_ex'), pipe('alu_y_ex'),
    data('md_y_ex', 32), flag('is_md_ex'), data('ex_y_ex', 32), pipe('exres_ex'), pipe('zero_ex'), pipe('lt_ex'), pipe('ltu_ex'), pipe('BranchTaken_ex'),
    pipe('pc_ex'), pipe('target_base_ex'), pipe('target_sum_ex'), pipe('pc_target_ex'), pipe('pc_plus4_ex'), EVENT_CODE('event_ex'),
    EVENT_CODE('event_ex_x'), pipe('rd_ex'), pipe('MemWrite_ex'), pipe('ResultSel_ex'), ctrl('PCSel_ex', 1, { 0: 'pc_plus4_if', 1: 'pc_redirect_ex' }),
    pipe('pc_redirect_ex'), pipe('ALUSrc_ex'), ctrl('ALUCtrl_ex', 4, RV_ALU), pipe('funct3_ex'), pipe('Branch_ex'), pipe('Jump_ex'), pipe('TargetSrc_ex'),
    pipe('instr_ex'), pipe('RegWrite_ex'), flag('RegWrite_ex_eff'), pipe('rs1_ex'), pipe('rs2_ex')),
  // MEM
  ...at('MEM', pipe('exres_mem'), data('off_mem', 2), pipe('store_data_mem'), flag('misal_mem'), EVENT_CODE('event_mem'), EVENT_CODE('event_mem_x'),
    data('dm_wdata_mem', 32), ctrl('dm_be_mem', 4), flag('mem_we'), pipe('rdata_mem'), pipe('rd_mem'), pipe('RegWrite_mem'), pipe('ResultSel_mem'),
    flag('access_mem'), { ...ctrl('size_mem', 2), codes: 'size' }, pipe('MemWrite_mem'), flag('nmisal_mem'), flag('dmem_ready')),
  // WB
  ...at('WB', pipe('result_wb'), pipe('exres_wb'), pipe('rdata_wb'), data('load_val_wb', 32), EVENT_CODE('event_wb'), pipe('rd_wb'), pipe('RegWrite_wb'),
    flag('reg_we'), flag('nstop_wb'), flag('valid_wb'), flag('stop_wb'), flag('load_wb'), data('off_wb', 2), data('funct3_wb', 3)),
  // the hazard unit and the stall and enable unit
  ...at('hazard', pipe('stall_if'), pipe('stall_id'), pipe('flush_id'), pipe('flush_ex'), pipe('fwd_sel_a'), pipe('fwd_sel_b'), flag('pc_en'), flag('id_en'),
    flag('clear_id'), flag('mem_stall'), flag('adv_en'), flag('clear_ex'), flag('run'), flag('div_stall'), flag('ex_hold'), flag('clear_mem')),
]);

export const RV32IM_INFO = Object.freeze(Object.fromEntries(RV32IM_SIGNALS.map((s) => [s.name, s])));

/**
 * States of the Chapter 7 controller mc_fsm, by their codes in the chapter's
 * laboratory starting point (code/chapter07/rtl/mc_fsm_start.sv).
 */
export const MC_STATES = Object.freeze(['FETCH', 'DECODE', 'ADDR', 'MEMRD', 'LOADWB', 'MEMWR', 'EXEC_R', 'EXEC_I',
  'EXECWB', 'BRANCH', 'JAL', 'JALR', 'LUI', 'AUIPC']);
const stateCodes = Object.fromEntries(MC_STATES.map((s, i) => [binary(i, 4), s]));

/**
 * Chapter 7 multicycle processor, rv32i_multi (spec §8.2; tab:mc-signals). Some
 * names are those of Chapter 6 with other meanings (ResultSel is re-encoded), so
 * these signals have their own table, MULTI_INFO, and are not in SIGNAL_INFO.
 */
export const MULTI_SIGNALS = Object.freeze([
  // controller: state, next state, state outputs, ALU decoder, ImmSel decoder, branch condition, PC enable
  ctrl('state', 4, stateCodes), ctrl('next', 4, stateCodes, 'u_ctrl.u_fsm.next'),
  ctrl('PCWrite', 1, null, 'u_ctrl.PCWrite'), ctrl('Branch', 1, null, 'u_ctrl.Branch'), ctrl('IRWrite', 1),
  ctrl('AddrSel', 1, { 0: 'pc', 1: 'alu_q' }), ctrl('MemWrite', 1), ctrl('RegWrite', 1),
  ctrl('ALUSrcA', 2, { '00': 'pc', '01': 'instr_pc', 10: 'rs1_q' }),
  ctrl('ALUSrcB', 2, { '00': 'rs2_q', '01': '4', 10: 'imm' }),
  ctrl('ALUOp', 2, SINGLE_SIGNALS.find((s) => s.name === 'ALUOp').values, 'u_ctrl.ALUOp'),
  ctrl('ResultSel', 2, { '00': 'alu_q', '01': 'mdr', 10: 'alu_y', 11: 'pc' }),
  ctrl('ImmSel', 3, SINGLE_SIGNALS.find((s) => s.name === 'ImmSel').values),
  ctrl('ALUCtrl', 4, SINGLE_SIGNALS.find((s) => s.name === 'ALUCtrl').values),
  ctrl('BranchTaken', 1, null, 'u_ctrl.BranchTaken'), ctrl('PCEn', 1),
  // data: registers (non-architectural ones included), fields, nets
  data('pc', 32), data('instr_pc', 32), data('ir', 32), data('op', 7), data('rd', 5), data('funct3', 3),
  data('rs1', 5), data('rs2', 5), data('instr30', 1), data('addr', 32), data('rdata', 32), data('mdr', 32),
  data('rs1_val', 32), data('rs2_val', 32), data('rs1_q', 32), data('rs2_q', 32), data('imm', 32),
  data('src_a', 32), data('src_b', 32), data('alu_y', 32), data('zero', 1), data('lt', 1), data('ltu', 1),
  data('alu_q', 32), data('result', 32), data('pc_next', 32),
]);

export const MULTI_INFO = Object.freeze(Object.fromEntries(MULTI_SIGNALS.map((s) => [s.name, s])));

/** Binary text of a signal value, `width` digits. */
export function binary(value, width) {
  return (value >>> 0).toString(2).padStart(width, '0').slice(-width);
}

/** What a control value selects, from `values` of `info` (default SIGNAL_INFO), or null. */
export function meaning(name, value, info = SIGNAL_INFO) {
  const s = info[name];
  if (!s?.values) return null;
  return s.values[binary(value, s.width)] ?? null;
}
