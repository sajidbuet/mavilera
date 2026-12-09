// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.
import { H3_KEEP } from './soc.js';
const CORE = 'cpu.core.';
const ctrl = (stage, name, width = 1) => ({ name, width, kind: 'control', stage, rtl: CORE + name });
const data = (stage, name, width = 32) => ({ name, width, kind: 'data', stage, rtl: CORE + name });
export const H3_SIGNALS = Object.freeze([
 data('F', 'bus_haddr_i'), ctrl('F', 'bus_aph_req_i'), ctrl('F', 'bus_aph_ready_i'), ctrl('F', 'bus_dph_ready_i'), data('F', 'bus_rdata_i'),
 ctrl('F', 'frontend.fifo_empty'), ctrl('F', 'frontend.fifo_full'), ctrl('F', 'frontend.buf_level', 2),
 ctrl('F', 'f_jump_req'), ctrl('F', 'f_jump_now'), data('F', 'f_jump_target'),
 data('X', 'fd_cir'), data('X', 'd_pc'), ctrl('X', 'd_starved'), ctrl('X', 'd_rs1', 5), ctrl('X', 'd_rs2', 5), ctrl('X', 'd_rd', 5),
 ctrl('X', 'x_stall'), ctrl('X', 'x_stall_on_raw'), ctrl('X', 'x_stall_muldiv'), ctrl('X', 'x_stall_on_fence'), ctrl('X', 'x_stall_on_trap'),
 ctrl('X', 'x_rs1_select_regs_xm_mw', 3), ctrl('X', 'x_rs2_select_regs_xm_mw', 3), data('X', 'x_rs1_bypass'), data('X', 'x_rs2_bypass'),
 data('X', 'x_op_a'), data('X', 'x_op_b'), data('X', 'x_alu_result'),
 ctrl('X', 'x_jump_req'), data('X', 'x_jump_target'), ctrl('X', 'x_except', 4), ctrl('X', 'x_instr_ret'), ctrl('X', 'df_cir_use', 2),
 ctrl('X', 'bus_aph_req_d'), ctrl('X', 'bus_aph_ready_d'), ctrl('X', 'bus_hwrite_d'), data('X', 'bus_haddr_d'),
 ctrl('X', 'has_muldiv.x_muldiv_result_vld'), ctrl('X', 'has_muldiv.muldiv.ctr', 6),
 ctrl('M', 'xm_rd', 5), data('M', 'xm_result'), ctrl('M', 'xm_memop', 5), ctrl('M', 'xm_except', 4),
 ctrl('M', 'm_stall'), ctrl('M', 'm_bus_stall'), ctrl('M', 'm_trap_enter_vld'), ctrl('M', 'm_trap_enter_rdy'), ctrl('M', 'm_trap_enter_soon'), data('M', 'm_trap_addr'),
 ctrl('M', 'regs.wen'), ctrl('M', 'regs.waddr', 5), data('M', 'regs.wdata'), ctrl('M', 'mw_rd', 5), data('M', 'mw_result'),
]);
export const VIEW_SIGNALS = Object.freeze([
 { name: 'view.m_instr', width: 32, kind: 'data', stage: 'M', rtl: null },
 { name: 'view.m_pc', width: 32, kind: 'data', stage: 'M', rtl: null },
 { name: 'view.m_valid', width: 1, kind: 'control', stage: 'M', rtl: null },
]);
export const ALL_SIGNALS = Object.freeze([...H3_SIGNALS, ...VIEW_SIGNALS]);
export const H3_MODULE_KEEP = Object.freeze([...new Set([...H3_KEEP, ...H3_SIGNALS.map((s) => s.rtl)])]);
export const WAVE_DEFAULTS = Object.freeze(['d_pc', 'fd_cir', 'd_starved', 'x_stall', 'x_jump_req', 'x_rs1_select_regs_xm_mw', 'x_rs2_select_regs_xm_mw',
 'view.m_pc', 'm_stall', 'regs.wen']);
