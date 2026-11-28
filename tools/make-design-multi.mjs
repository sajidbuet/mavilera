// make-design-multi.mjs -- writes the multicycle designs of the Design Studio (DS-3 step 1, HDL Design Studio roadmap §9.4):
//   content/designs/riscv-multi.json     the Chapter 7 multicycle processor, built from the component library, the JALR state included
//   content/designs/riscv-multi-m.overlay.json   the same with RV32M: a multiply and divide unit, the ALU decoder widened by funct7[0];
//                                       shipped as an overlay of riscv-multi.json (src/hdl/design-overlay.js), found by
//                                       tools/design-overlay-diff.mjs from `withM`, which stays the source (the full design is derived at load)
// Both are form-2 designs (mavilera-design/2, the tables inline). The tables are the book's, read from the shipped table files:
// the Chapter 6 tables (main decoder, ALU decoder, branch condition, ALU operations, immediate formats) and the Chapter 7
// controller (content/data/ch07-tables.json) with the JALR state merged back as src/uarch/ch07-jalr.js does (author's decision of
// 2026-11-20: the design includes JALR; the teaching model keeps the tables without it). The state table is written in the order
// of the state codes, which are those of the model (MC_STATES). The M design is derived from the base design by the function
// `withM` below, so the two cannot drift: a change to the base design reaches both when this script is run again.
//   node tools/make-design-multi.mjs [--check]     (--check writes nothing and exits 1 where a file differs from what would be written)
// Component ids are the block names of the multicycle drawing (content/geometry/ch07.json) where one component is one block (pc, am,
// mem, ipc, ir, mdr, rf, imm, rs1q, rs2q, sa, sb, alu, aq, rm); the controller's components (the state register, the state
// tables, the decoders) are the block "cu" through `layout.blocks`. Net names are the 42 names of MULTI_SIGNALS (src/uarch/signals.js)
// plus the nets the model has no name for (is_rtype, four, take_branch, run, reg_we, mem_we, result_hi, zero1, and in the M design
// instr25, mext, md_y, is_md, md_code, aq_d). Writes of the register file and the memory are gated with NOT reset (nets reg_we, mem_we),
// as in the single-cycle design (DS-1): without it a state that writes would write on a reset edge.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESIGN_FORMAT } from '../src/hdl/design.js';
import { designFileTexts } from './design-overlay-diff.mjs';
import { PROFILES } from '../src/core/profiles.js';
import { MULTI_SIGNALS, MC_STATES } from '../src/uarch/signals.js';
import { withJalr } from '../src/uarch/ch07-jalr.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const copy = (v) => JSON.parse(JSON.stringify(v));
const COPY = 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: content (book-derived; Apache-2.0).';
export const M_EXT = Object.freeze(['div', 'divu', 'mul', 'mulh', 'mulhsu', 'mulhu', 'rem', 'remu']);
/** The ALUCtrl code that the widened ALU decoder gives an RV32M instruction (no row of the ALU table: the unit's result replaces the ALU's). */
export const MEXT_CODE = '1110';

const nets = (...list) => list.map(([name, width, input]) => ({ name, width, ...(input ? { input: true } : {}) }));
const slice = (id, from, out, lsb, width, inWidth = 32) => ({ id, type: 'slice', params: { inWidth, lsb, width }, connect: { in: from, out } });
const register = (id, d, q, width, { en } = {}) => ({ id, type: 'register', params: { resetValue: 0, width, ...(en ? { enable: true } : {}) }, connect: { d, q, ...(en ? { en } : {}) } });
const gate = (id, op, ins, y) => ({ id, type: 'gate', params: { inputs: ins.length, op, width: 1 }, connect: { ...Object.fromEntries(ins.map((n, k) => [`in${k}`, n])), y } });
const mux = (id, ins, sel, y) => ({ id, type: 'mux', params: { inputs: ins.length, width: 32 }, connect: { ...Object.fromEntries(ins.map((n, k) => [`in${k}`, n])), sel, y } });

/** The base design (Chapter 7, JALR included), form 2. */
export function baseDesign() {
  const t6 = json('content', 'data', 'ch06-tables.json');
  const t7raw = json('content', 'data', 'ch07-tables.json');
  const x = json('content', 'data', 'ch07-jalr.json');
  const t7 = withJalr(null, t7raw, x).t7;
  const code = Object.fromEntries(MC_STATES.map((s, i) => [s, i]));
  const columns = t7.state_outputs.columns.map((c) => ({ state: c.state, code: code[c.state], values: { ...c.values } })).sort((a, b) => a.code - b.code);
  const outputs = t7.state_outputs.signals.map((name) => ({ name, width: t7.state_outputs.columns[0].values[name].length }));
  const tables = {
    alu_decoder: copy(t6.alu_decoder),
    alu_ops: copy(t6.alu_ops),
    branch_cond: copy(t6.branch_cond),
    fsm_next: {
      classes: t6.main_decoder.columns.map((c) => ({ class: c.class, op: c.op })),
      default: 'FETCH',
      transitions: t7.transitions.map((r) => ({ from: r.from, on: r.on, to: r.to })),
    },
    fsm_outputs: { columns },
    imm_sel: copy(t6.imm_sel),
    main_decoder: copy(t6.main_decoder),
  };
  const netList = nets(
    ['clk', 1, true], ['reset', 1, true],
    // the controller
    ['state', 4], ['next', 4], ['PCWrite', 1], ['Branch', 1], ['IRWrite', 1], ['AddrSel', 1], ['MemWrite', 1], ['RegWrite', 1],
    ['ALUSrcA', 2], ['ALUSrcB', 2], ['ALUOp', 2], ['ResultSel', 2], ['ImmSel', 3], ['ALUCtrl', 4], ['BranchTaken', 1], ['PCEn', 1],
    // the registers
    ['pc', 32], ['instr_pc', 32], ['ir', 32], ['mdr', 32], ['rs1_q', 32], ['rs2_q', 32], ['alu_q', 32],
    // the fields, the nets of the datapath
    ['op', 7], ['rd', 5], ['funct3', 3], ['rs1', 5], ['rs2', 5], ['instr30', 1], ['is_rtype', 1],
    ['addr', 32], ['rdata', 32], ['rs1_val', 32], ['rs2_val', 32], ['imm', 32], ['four', 32], ['src_a', 32], ['src_b', 32],
    ['alu_y', 32], ['zero', 1], ['lt', 1], ['ltu', 1], ['result', 32], ['result_hi', 31], ['zero1', 1], ['pc_next', 32],
    // the PC enable and the gated writes
    ['take_branch', 1], ['run', 1], ['reg_we', 1], ['mem_we', 1],
  );
  const components = [
    // registers: the PC and the instruction register (with the address it came from) hold until written; the others take their input every cycle
    register('pc', 'pc_next', 'pc', 32, { en: 'PCEn' }),
    register('ipc', 'pc', 'instr_pc', 32, { en: 'IRWrite' }),
    register('ir', 'rdata', 'ir', 32, { en: 'IRWrite' }),
    register('mdr', 'rdata', 'mdr', 32),
    register('rs1q', 'rs1_val', 'rs1_q', 32),
    register('rs2q', 'rs2_val', 'rs2_q', 32),
    register('aq', 'alu_y', 'alu_q', 32),
    // the controller: the state register, the Moore output table and the next-state table (the opcode chooses only the next state)
    register('state_reg', 'next', 'state', 4),
    { id: 'fsm_outputs', type: 'table_decoder', params: { form: 'state-columns', inputs: [{ name: 'state', width: 4 }], outputs, table: 'fsm_outputs' },
      connect: { state: 'state', ...Object.fromEntries(outputs.map((o) => [o.name, o.name])) } },
    { id: 'fsm_next', type: 'table_decoder', params: { form: 'next-state', inputs: [{ name: 'state', width: 4 }, { name: 'op', width: 7 }], outputs: [{ name: 'next', width: 4 }], states: 'fsm_outputs', table: 'fsm_next' },
      connect: { state: 'state', op: 'op', next: 'next' } },
    // the instruction fields, from the instruction register
    slice('s_op', 'ir', 'op', 0, 7), slice('s_rd', 'ir', 'rd', 7, 5), slice('s_funct3', 'ir', 'funct3', 12, 3), slice('s_rs1', 'ir', 'rs1', 15, 5),
    slice('s_rs2', 'ir', 'rs2', 20, 5), slice('s_instr30', 'ir', 'instr30', 30, 1), slice('s_is_rtype', 'op', 'is_rtype', 5, 1, 7),
    // the immediate: the Chapter 6 main decoder gives ImmSel (its other columns are not used here), from the opcode alone
    { id: 'main_decoder', type: 'table_decoder', params: { form: 'opcode-columns', inputs: [{ name: 'op', width: 7 }], outputs: [{ name: 'ImmSel', width: 3 }], table: 'main_decoder' },
      connect: { ImmSel: 'ImmSel', op: 'op' } },
    { id: 'imm', type: 'immediate_generator', params: { selWidth: 3, table: 'imm_sel' }, connect: { imm: 'imm', instr: 'ir', sel: 'ImmSel' } },
    // the register file (a read gives the old content even while the register is written) and the one memory for code and data
    { id: 'rf', type: 'register_file', params: { width: 32, words: 32 }, connect: { ra1: 'rs1', ra2: 'rs2', rd1: 'rs1_val', rd2: 'rs2_val', wa: 'rd', wd: 'result', we: 'reg_we' } },
    mux('am', ['pc', 'alu_q'], 'AddrSel', 'addr'),
    { id: 'mem', type: 'unified_memory', params: { addrWidth: 32, width: 32, words: 256 }, connect: { addr: 'addr', rdata: 'rdata', wdata: 'rs2_q', we: 'mem_we' } },
    // the ALU and its operand multiplexers
    { id: 'four', type: 'constant', params: { value: 4, width: 32 }, connect: { y: 'four' } },
    mux('sa', ['pc', 'instr_pc', 'rs1_q'], 'ALUSrcA', 'src_a'),
    mux('sb', ['rs2_q', 'four', 'imm'], 'ALUSrcB', 'src_b'),
    { id: 'alu_decoder', type: 'table_decoder', params: { form: 'pattern-rows', inputs: [{ name: 'ALUOp', width: 2 }, { name: 'is_rtype', width: 1 }, { name: 'funct3', width: 3 }, { name: 'instr30', width: 1 }], outputs: [{ name: 'ALUCtrl', width: 4 }], table: 'alu_decoder' },
      connect: { ALUCtrl: 'ALUCtrl', ALUOp: 'ALUOp', funct3: 'funct3', instr30: 'instr30', is_rtype: 'is_rtype' } },
    { id: 'alu', type: 'alu', params: { ctrlWidth: 4, table: 'alu_ops', width: 32 }, connect: { a: 'src_a', b: 'src_b', ctrl: 'ALUCtrl', lt: 'lt', ltu: 'ltu', y: 'alu_y', zero: 'zero' } },
    // the branch condition and the PC enable
    { id: 'branch_cond', type: 'table_decoder', params: { form: 'flag-rows', inputs: [{ name: 'funct3', width: 3 }, { name: 'zero', width: 1 }, { name: 'lt', width: 1 }, { name: 'ltu', width: 1 }], outputs: [{ name: 'BranchTaken', width: 1 }], select: 'funct3', table: 'branch_cond' },
      connect: { BranchTaken: 'BranchTaken', funct3: 'funct3', lt: 'lt', ltu: 'ltu', zero: 'zero' } },
    gate('g_take_branch', 'and', ['Branch', 'BranchTaken'], 'take_branch'),
    gate('g_pcen', 'or', ['PCWrite', 'take_branch'], 'PCEn'),
    // the result multiplexer and the next PC (bit 0 cleared, for jalr)
    mux('rm', ['alu_q', 'mdr', 'alu_y', 'pc'], 'ResultSel', 'result'),
    slice('s_result_hi', 'result', 'result_hi', 1, 31),
    { id: 'zero1', type: 'constant', params: { value: 0, width: 1 }, connect: { y: 'zero1' } },
    { id: 'pc_clr', type: 'concat', params: { widths: [1, 31] }, connect: { in0: 'zero1', in1: 'result_hi', out: 'pc_next' } },
    // writes are gated with NOT reset
    gate('g_run', 'not', ['reset'], 'run'),
    gate('g_reg_we', 'and', ['RegWrite', 'run'], 'reg_we'),
    gate('g_mem_we', 'and', ['MemWrite', 'run'], 'mem_we'),
  ];
  const ids = new Set(components.map((c) => c.id));
  const blocks = Object.fromEntries([...['pc', 'am', 'mem', 'ipc', 'ir', 'mdr', 'rf', 'imm', 'rs1q', 'rs2q', 'sa', 'sb', 'alu', 'aq', 'rm'].map((b) => [b, b]),
    ...['state_reg', 'fsm_outputs', 'fsm_next', 'main_decoder', 'alu_decoder', 'branch_cond'].map((c) => [c, 'cu'])]);
  for (const id of Object.keys(blocks)) if (!ids.has(id)) throw new Error(`layout names the component ${id}, which the design does not have`);
  return {
    _copyright: COPY,
    format: DESIGN_FORMAT,
    kind: 'graph-constrained RTL (tiers 1 and 2), the Chapter 7 multicycle processor as drawn in the views and computed by Multicycle, with the JALR state (the author\'s decision of 2026-11-20); the tables are the book\'s',
    name: 'riscv_multi',
    profile: 'ch07',
    hardware: {
      clock: 'clk',
      reset: 'reset',
      name: 'riscv_multi',
      isa: [...PROFILES.ch07.isa].sort(),
      tables,
      tablesFrom: {
        path: ['content/data/ch06-tables.json', 'content/data/ch07-tables.json', 'content/data/ch07-jalr.json'],
        _source: { ch06: t6._source ?? null, ch07: t7raw._source ?? null, ch07_jalr: x._source ?? null },
      },
      nets: netList,
      components,
    },
    teaching: { dictionary: 'src/uarch/signals.js#MULTI_SIGNALS', signals: Object.fromEntries(MULTI_SIGNALS.map((s) => [s.name, s.name])) },
    layout: { geometry: 'content/geometry/ch07.json', blocks },
  };
}

/**
 * The same design with RV32M, as a minimal change: the ALU decoder gets a sixth input `mext` (funct7[0], instruction bit 25, of an
 * R-type instruction: bit 25 AND is_rtype) and one row that gives the code 1110 to ALUOp 10 with mext 1; every other ALUOp 10 row
 * says mext 0, the rows of the other ALUOp values say x. The ALU has no row for 1110, so it gives 0; the multiply and divide unit
 * `md` (operands src_a and src_b, which in EXEC_R are rs1_q and rs2_q, operation funct3) has its result chosen for alu_q when the
 * code is 1110. Nothing else changes: an M instruction takes the four cycles of an R-type instruction (the unit is combinational).
 */
export function withM(base) {
  const d = copy(base);
  const hw = d.hardware;
  d.name = 'riscv_multi_m'; hw.name = 'riscv_multi_m';
  d.kind = `${base.kind}; with RV32M: a multiply and divide unit, the ALU decoder widened by funct7[0]`;
  hw.isa = [...new Set([...base.hardware.isa, ...M_EXT])].sort();
  const rows = hw.tables.alu_decoder;
  for (const r of rows) r.mext = r.ALUOp === '10' ? '0' : 'x';
  const at = rows.findIndex((r) => r.used_by === 'sra, srai') + 1;
  if (at === 0) throw new Error('the base ALU decoder has no sra, srai row');
  rows.splice(at, 0, { ALUOp: '10', is_rtype: '1', funct3: 'xxx', instr30: 'x', mext: '1', ALUCtrl: MEXT_CODE, used_by: 'mul, mulh, mulhsu, mulhu, div, divu, rem, remu: the unit md' });
  const dec = hw.components.find((c) => c.id === 'alu_decoder');
  dec.params.inputs.push({ name: 'mext', width: 1 });
  dec.connect.mext = 'mext';
  hw.nets.push(...nets(['instr25', 1], ['mext', 1], ['md_y', 32], ['md_code', 4], ['is_md', 1], ['aq_d', 32]));
  const aq = hw.components.find((c) => c.id === 'aq');
  aq.connect.d = 'aq_d';
  hw.components.push(
    slice('s_instr25', 'ir', 'instr25', 25, 1),
    gate('g_mext', 'and', ['is_rtype', 'instr25'], 'mext'),
    { id: 'md', type: 'muldiv', params: { width: 32 }, connect: { a: 'src_a', b: 'src_b', op: 'funct3', y: 'md_y' } },
    { id: 'md_const', type: 'constant', params: { value: parseInt(MEXT_CODE, 2), width: 4 }, connect: { y: 'md_code' } },
    { id: 'is_md', type: 'comparator', params: { op: 'eq', width: 4 }, connect: { a: 'ALUCtrl', b: 'md_code', y: 'is_md' } },
    mux('aqm', ['alu_y', 'md_y'], 'is_md', 'aq_d'),
  );
  return d;
}

export const FILES = { 'riscv-multi.json': () => baseDesign(), 'riscv-multi-m.json': () => withM(baseDesign()) };
/** Designs shipped as an overlay of another (src/hdl/design-overlay.js) instead of in full: the file `riscv-multi-m.overlay.json`. */
export const OVERLAYS = { 'riscv-multi-m.json': 'riscv-multi.json' };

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
