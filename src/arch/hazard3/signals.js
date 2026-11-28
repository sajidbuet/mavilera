// signals.js -- the three-stage view's signal map (HDL Design Studio DS-7 step 3, roadmap §9.9; decision F2): the nets of Hazard3 v1.1.1
// that the view reads every clock cycle, by stage, under their own names in the RTL (relative to the core, `cpu.core.`), and the three
// signals the view derives itself (`view.*`, not nets: Hazard3 keeps no instruction or PC for its M stage). The pack's netlist keeps
// every net named here (H3_MODULE_KEEP, tools/hazard3/stage.mjs); opt removes the rest.
//
// What the stages hold (read in hazard3_core.v and hazard3_frontend.v of v1.1.1):
//   F  the frontend: the fetch's address phase on the instruction side of the bus (bus_*_i), the prefetch FIFO and the instruction
//      buffer; a fetch holds no instruction of its own until it reaches the current-instruction register fd_cir.
//   X  the instruction in fd_cir at d_pc (none while d_starved): decode, the operand bypass, the ALU, the branch compare and jump, a
//      load's or store's address phase (bus_*_d).
//   M  the xm_* registers: the data phase of a load or store and the write-back (regs.wen/waddr/wdata). The view's own view.m_instr,
//      view.m_pc and view.m_valid follow X into M by the rule of Hazard3's formal monitor (hazard3_rvfi_monitor.vh, rvfm_m_valid): when X is
//      not stalled, M takes X's instruction, valid if X used it (df_cir_use) and no trap entry was accepted (the instruction in a trap's
//      shadow is squashed); when X is stalled and M is not, M holds a bubble; else M holds its instruction.
// No DOM.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { H3_KEEP } from './soc.js';

const CORE = 'cpu.core.';
const ctrl = (stage, name, width = 1) => ({ name, width, kind: 'control', stage, rtl: CORE + name });
const data = (stage, name, width = 32) => ({ name, width, kind: 'data', stage, rtl: CORE + name });

/** The nets the view reads, by stage. `name` is the net's own name under the core, `rtl` its flattened path in h3_soc. */
export const H3_SIGNALS = Object.freeze([
  // F: fetch
  data('F', 'bus_haddr_i'), ctrl('F', 'bus_aph_req_i'), ctrl('F', 'bus_aph_ready_i'), ctrl('F', 'bus_dph_ready_i'), data('F', 'bus_rdata_i'),
  ctrl('F', 'frontend.fifo_empty'), ctrl('F', 'frontend.fifo_full'), ctrl('F', 'frontend.buf_level', 2),
  ctrl('F', 'f_jump_req'), ctrl('F', 'f_jump_now'), data('F', 'f_jump_target'),
  // X: decode and execute
  data('X', 'fd_cir'), data('X', 'd_pc'), ctrl('X', 'd_starved'), ctrl('X', 'd_rs1', 5), ctrl('X', 'd_rs2', 5), ctrl('X', 'd_rd', 5),
  ctrl('X', 'x_stall'), ctrl('X', 'x_stall_on_raw'), ctrl('X', 'x_stall_muldiv'), ctrl('X', 'x_stall_on_fence'), ctrl('X', 'x_stall_on_trap'),
  ctrl('X', 'x_rs1_select_regs_xm_mw', 3), ctrl('X', 'x_rs2_select_regs_xm_mw', 3), data('X', 'x_rs1_bypass'), data('X', 'x_rs2_bypass'),
  data('X', 'x_op_a'), data('X', 'x_op_b'), data('X', 'x_alu_result'),
  ctrl('X', 'x_jump_req'), data('X', 'x_jump_target'), ctrl('X', 'x_except', 4), ctrl('X', 'x_instr_ret'), ctrl('X', 'df_cir_use', 2),
  ctrl('X', 'bus_aph_req_d'), ctrl('X', 'bus_aph_ready_d'), ctrl('X', 'bus_hwrite_d'), data('X', 'bus_haddr_d'),
  ctrl('X', 'has_muldiv.x_muldiv_result_vld'), ctrl('X', 'has_muldiv.muldiv.ctr', 6),
  // M: memory and write-back
  ctrl('M', 'xm_rd', 5), data('M', 'xm_result'), ctrl('M', 'xm_memop', 5), ctrl('M', 'xm_except', 4),
  ctrl('M', 'm_stall'), ctrl('M', 'm_bus_stall'), ctrl('M', 'm_trap_enter_vld'), ctrl('M', 'm_trap_enter_rdy'), ctrl('M', 'm_trap_enter_soon'), data('M', 'm_trap_addr'),
  ctrl('M', 'regs.wen'), ctrl('M', 'regs.waddr', 5), data('M', 'regs.wdata'), ctrl('M', 'mw_rd', 5), data('M', 'mw_result'),
]);

/** The signals the view derives (not nets of the RTL): M's instruction, its PC and whether M holds one. */
export const VIEW_SIGNALS = Object.freeze([
  { name: 'view.m_instr', width: 32, kind: 'data', stage: 'M', rtl: null },
  { name: 'view.m_pc', width: 32, kind: 'data', stage: 'M', rtl: null },
  { name: 'view.m_valid', width: 1, kind: 'control', stage: 'M', rtl: null },
]);

/** Every signal the view shows, the waveform and the VCD export. */
export const ALL_SIGNALS = Object.freeze([...H3_SIGNALS, ...VIEW_SIGNALS]);

/** The nets the module's netlist keeps: the run's (H3_KEEP) and the view's. */
export const H3_MODULE_KEEP = Object.freeze([...new Set([...H3_KEEP, ...H3_SIGNALS.map((s) => s.rtl)])]);

/** The waveform's first signals (WS-F-146). */
export const WAVE_DEFAULTS = Object.freeze(['d_pc', 'fd_cir', 'd_starved', 'x_stall', 'x_jump_req', 'x_rs1_select_regs_xm_mw', 'x_rs2_select_regs_xm_mw',
  'view.m_pc', 'm_stall', 'regs.wen']);
