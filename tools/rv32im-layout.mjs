// rv32im-layout.mjs -- the layout record of the RV32IM design (which drawn block each component belongs to) and the function that makes its
// teaching record (the map from net to the signal of the dictionary in src/uarch/signals.js), shared by tools/make-design-rv32im.mjs (which
// writes them into content/designs/riscv-rv32im.json) and tools/make-design-rv32im-geometry.mjs (the drawing, content/geometry/rv32i.json).
// Data only: it imports nothing, so that neither generator needs the other (DS-3b step 4). Since DS-3b step 5b the signals' stage, width, kind
// and value codes are in the dictionary in code and their display texts are interface strings; the design keeps only the map.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

/** Component id -> block (element id of the drawing). A component that is a tap or a constant of a block is mapped with it. */
export const BLOCKS = (() => {
  const m = {};
  const to = (block, ...ids) => ids.forEach((id) => { m[id] = block; });
  // IF
  to('pcm', 'pcm'); to('pc', 'pc'); to('imem', 'imem'); to('add4', 'add4', 'four'); to('im', 'im', 'zero32');
  to('fck', 's_pc_low', 'zero2', 'c_pc_mis', 'g_npc_mis', 'g_fetch_ok', 'g_ifault', 'c_instr_nz', 'g_valid_if');
  // ID: the control unit, the operand select, the immediate, the event detection, the register file
  to('dec', 'dec'); to('alu_dec', 'alu_dec', 's_is_rtype', 's_instr25_id', 'g_mext'); to('leg', 'leg'); to('gmw', 'g_mw_id');
  to('rsel', 'op_lui', 'op_auipc', 'op_jal', 'op_r', 'op_store', 'op_branch', 'op_misc', 'op_system', 'c_is_lui', 'c_is_auipc', 'c_is_jal', 'c_is_r',
    'c_is_store', 'c_is_branch_id', 'c_is_misc', 'c_is_system', 'g_no_rs1', 'g_uses_rs1', 'g_uses_rs2', 'zero5', 'a0_reg', 'a2_reg', 'a7_reg',
    'm_rs1', 'm_rs2', 'm_rs1_sys', 'm_rs2_sys', 'm_rd_sys');
  to('evt', 'ecall_word', 'ebreak_word', 'halt_word', 'c_is_ecall_id', 'c_is_ebreak_id', 'c_is_halt_id', 'g_sys_ok', 'g_haltlike', 'ev_halt', 'ev_illegal',
    'ev_ifault', 'ev_cat', 'm_ev_legal', 'm_ev_ifault');
  to('imm', 'imm'); to('rf', 'rf'); to('rca', 'rc_a'); to('rcb', 'rc_b');
  // the stall and enable unit and the hazard unit
  to('stl', 'g_nstall_if', 'g_fetch_go', 'g_pc_en', 'g_access', 'g_dmem_wait', 'g_mem_stall', 'g_adv_en', 'g_id_en', 'g_clear_id', 'g_clear_ex', 'c_memread_mem',
    'g_ex_hold', 'g_nmem_stall', 'g_clear_mem');
  to('hz', 'rs_load', 'c_memread_ex', 'c_rd_mem_nz', 'c_rd_wb_nz', 'c_eq_mem_a', 'c_eq_wb_a', 'c_eq_mem_b', 'c_eq_wb_b', 'g_mem_hit_a', 'g_wb_hit_a',
    'g_mem_hit_b', 'g_wb_hit_b', 'hu_fwd_a', 'hu_fwd_b', 'c_rd_ex_nz', 'c_eq_lu_a', 'c_eq_lu_b', 'g_lu_any', 'g_load_use', 'hu_hazard');
  // EX
  to('fa', 'fa'); to('fb', 'fb'); to('bm', 'bm'); to('alu', 'alu'); to('bc', 'bc'); to('tm', 'tm'); to('tadd', 'tadd');
  to('tclr', 's_target_hi', 'zero1', 'tclr'); to('xm', 'xm'); to('rdr', 'g_br_hit', 'g_pcsel'); to('rdm', 'rdm');
  to('ecx', 'c_is_ecall_ex', 'a7_exit', 'a7_write', 'c_a7_exit', 'c_a7_write', 'm_ec_a', 'm_ec_b', 'm_ev_ex', 'g_ecall_wr', 'g_rw_eff', 'ev_write', 'ev_ecall');
  // the multiply and divide unit: the multiplier, the sequential divider, the result select, the division-wait logic (div_ex, div_stall, div_fin)
  to('md', 'md_mul', 'md_div', 'md_ymux', 's_md_op', 's_md_hi', 'c_ev_free_ex', 'g_div_ex', 'g_div_cmp', 'g_ndiv_cmp', 'g_div_stall', 'g_div_fin_d', 'r_div_fin');
  to('mdc', 'c_md_code', 'c_is_md'); to('exm', 'exm');
  // MEM
  to('ac', 's_off_mem', 's_size_mem', 'ac', 'g_nmisal'); to('sa', 'sa'); to('dm', 'dm'); to('mwe', 'g_run', 'g_mem_we');
  to('evm', 'ev_misal', 'c_ev_free_mem', 'g_ev_misal', 'm_ev_mem');
  // WB
  to('le', 's_off_wb', 's_funct3_wb', 'le'); to('rm', 'c_load_wb', 'rm'); to('rwe', 'g_reg_we');
  to('stp', 'ev_none', 'c_ev_none_wb', 'c_ev_write_wb', 'g_nostop', 'g_event_stop', 'g_stop', 'g_nstop');
  // the pipeline registers: one component per field; the control fields are drawn in the control part (r2_c, r3_c, r4_c)
  const fields = {
    r1: ['instr', 'pc', 'pc_plus4', 'valid', 'ifault'],
    r2: ['instr', 'pc', 'pc_plus4', 'rs1_val', 'rs2_val', 'imm', 'rs1', 'rs2', 'rd', 'funct3', 'RegWrite', 'ALUSrc', 'MemWrite', 'Branch', 'Jump', 'TargetSrc',
      'ResultSel', 'ALUCtrl', 'valid', 'event'],
    r3: ['instr', 'exres', 'store_data', 'rd', 'RegWrite', 'MemWrite', 'ResultSel', 'pc', 'valid', 'event'],
    r4: ['instr', 'exres', 'rdata', 'rd', 'RegWrite', 'ResultSel', 'pc', 'valid', 'event'],
  };
  const control = {
    r2: ['funct3', 'RegWrite', 'ALUSrc', 'MemWrite', 'Branch', 'Jump', 'TargetSrc', 'ResultSel', 'ALUCtrl'],
    r3: ['RegWrite', 'MemWrite', 'ResultSel'],
    r4: ['RegWrite', 'ResultSel'],
  };
  for (const [r, list] of Object.entries(fields)) for (const f of list) m[`${r}_${f}`] = control[r]?.includes(f) ? `${r}_c` : r;
  return Object.freeze(m);
})();

// --- the teaching record -----------------------------------------------------------------------------------------------------
// The record follows the existing designs' (riscv-pipe.json): `dictionary` names the signal dictionary, which is in code
// (src/uarch/signals.js, RV32IM_SIGNALS: width, stage, kind and value codes of every signal the drawing shows), and `signals` maps a
// design net to the dictionary's signal of the same name. The display texts and the words of the value codes are interface strings
// (src/arch/riscv/strings.js), not part of the design (author's decision, 2026-11-21).

/** The teaching record: every signal of the dictionary is a net of the design with the width the dictionary gives it, mapped to itself. */
export function teachingRecord(nets, dictionary) {
  const width = new Map(nets.map((n) => [n.name, n.width]));
  const signals = {};
  for (const s of dictionary) {
    if (width.get(s.name) !== s.width) throw new Error(`signal ${s.name}: width ${s.width} in the dictionary, net ${width.get(s.name)}`);
    signals[s.name] = s.name;
  }
  return { dictionary: 'src/uarch/signals.js#RV32IM_SIGNALS', signals };
}