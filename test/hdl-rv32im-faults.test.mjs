// hdl-rv32im-faults.test.mjs -- DS-3b step 2 (HDL Design Studio roadmap §9.5): deliberate faults. Each fault is an edit of a copy of the design (a table
// row, a parameter, a connection, an added component), made in memory; the faulty design is lowered, run through the same comparison with the
// instruction-level simulator as the shipped design (test/hdl-rv32im-helpers.mjs `compare`: every retirement, the stop, the registers, the whole data
// memory, the console output) on the directed programs, M programs, random programs and the ready scenarios, and the test asserts that at least one program
// shows the fault. The first program that does is named in the diagnostic. A fault that no program shows is a hole in the tests. The shipped file is
// not touched.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { DesignRv32im } from '../src/arch/riscv/design-rv32im.js';
import { DESIGN_OPTIONS } from '../src/arch/riscv/design-single.js';
import { DESIGN, asm, compare, randomReady, newProcessor } from './hdl-rv32im-helpers.mjs';
import { assembledDirected, randomProgram } from './hdl-rv32im-programs.mjs';

const copy = (v) => JSON.parse(JSON.stringify(v));
const comp = (d, id) => { const c = d.hardware.components.find((x) => x.id === id); assert.ok(c, `component ${id}`); return c; };
const table = (d, name) => d.hardware.tables[name];
const addNet = (d, name, width) => d.hardware.nets.push({ name, width });
const addComp = (d, c) => d.hardware.components.push(c);
const konst = (id, value, width) => ({ id, type: 'constant', params: { value, width }, connect: { y: id } });
const noClear = (d, id) => { const c = comp(d, id); delete c.params.clear; delete c.connect.clear; };

/** The faults: [name, edit(d)]. */
const FAULTS = [
  ['lb and lh not sign-extended (load_extend sees funct3[2] = 1)', (d) => {
    addNet(d, 'f3_lo_wb', 2); addNet(d, 'one1', 1); addNet(d, 'f3_unsigned_wb', 3);
    addComp(d, { id: 'x_f3lo', type: 'slice', params: { inWidth: 3, lsb: 0, width: 2 }, connect: { in: 'funct3_wb', out: 'f3_lo_wb' } });
    addComp(d, konst('one1', 1, 1));
    addComp(d, { id: 'x_f3cat', type: 'concat', params: { widths: [2, 1] }, connect: { in0: 'f3_lo_wb', in1: 'one1', out: 'f3_unsigned_wb' } });
    comp(d, 'le').connect.funct3 = 'f3_unsigned_wb';
  }],
  ['sb writes the wrong byte lane (store_align sees offset 0)', (d) => { comp(d, 'sa').connect.offset = 'zero2'; }],
  ['a store writes while dmem_ready = 0', (d) => { comp(d, 'g_mem_we').connect.in3 = 'run'; }],
  ['a misaligned store writes', (d) => { comp(d, 'g_mem_we').connect.in2 = 'run'; }],
  ['ecall with a7 = 64 does not write a0 (RegWrite_ex_eff ignores the ecall)', (d) => { addNet(d, 'x_zero1', 1); addComp(d, konst('x_zero1', 0, 1)); comp(d, 'g_rw_eff').connect.in1 = 'x_zero1'; }],
  ['ecall reads a1 instead of a2 (the forced read address is x11)', (d) => { comp(d, 'a2_reg').params.value = 11; }],
  ['ecall writes x11 instead of x10 (the forced destination)', (d) => { comp(d, 'a0_reg').params.value = 11; }],
  ['ecall does not read a7 through the forced address (rs1 stays the instruction\'s field)', (d) => { addNet(d, 'x_zero1', 1); addComp(d, konst('x_zero1', 0, 1)); comp(d, 'm_rs1_sys').connect.sel = 'x_zero1'; }],
  ['an illegal word is not flagged (a catch-all row in the legality table)', (d) => { table(d, 'legality').push({ op: 'xxxxxxx', funct3: 'xxx', funct7: 'xxxxxxx', sys: 'x', legal: '1', used_by: 'fault: everything is legal' }); }],
  ['an illegal store still writes (MemWrite is not gated by legality)', (d) => { addNet(d, 'x_one1', 1); addComp(d, konst('x_one1', 1, 1)); comp(d, 'g_mw_id').connect.in1 = 'x_one1'; }],
  ['an instruction that carries a stop still writes its register (reg_we ignores stop_wb)', (d) => { comp(d, 'g_reg_we').connect.in2 = 'run'; }],
  ['the store behind an instruction that carries a stop still writes (mem_we ignores stop_wb)', (d) => { comp(d, 'g_mem_we').connect.in4 = 'run'; }],
  ['a flushed instruction keeps its valid bit (r1_valid and r2_valid are not cleared)', (d) => { noClear(d, 'r1_valid'); noClear(d, 'r2_valid'); }],
  ['fence.i is treated as illegal (the MISC-MEM legality row takes funct3 000 only)', (d) => { table(d, 'legality').find((r) => r.used_by.startsWith('fence')).funct3 = '000'; }],
  ['bltu branches as blt (the branch condition row for funct3 110 reads lt)', (d) => { table(d, 'branch_cond').find((r) => r.funct3 === '110').BranchTaken = 'lt'; }],
  ['srai shifts as srli (the ALU decoder row of sra and srai gives the srl code)', (d) => { table(d, 'alu_decoder').find((r) => r.used_by === 'sra, srai').ALUCtrl = '0101'; }],
  ['mulh, mulhu, divu and remu act as mul, mulhsu, div and rem (the multiplier and the divider see funct3 bit 0 cleared)', (d) => {
    addNet(d, 'f3_hi_ex', 1); addNet(d, 'f3_cleared_ex', 2);
    addComp(d, { id: 'x_f3hi', type: 'slice', params: { inWidth: 3, lsb: 1, width: 1 }, connect: { in: 'funct3_ex', out: 'f3_hi_ex' } });
    addComp(d, { id: 'x_f3cat', type: 'concat', params: { widths: [1, 1] }, connect: { in0: 'zero1', in1: 'f3_hi_ex', out: 'f3_cleared_ex' } });
    comp(d, 'md_mul').connect.op = 'f3_cleared_ex'; comp(d, 'md_div').connect.op = 'f3_cleared_ex';
  }],
  // ---- the division wait (step 6b-2): each is an edit of the control, caught by the comparison with the simulator or by the division probe of compare (test/hdl-rv32im-helpers.mjs)
  ['the restart hazard: the completed flag is dropped (a divide still in EX after its done cycle, held by the data memory, starts its division again)', (d) => {
    addNet(d, 'x_zero1', 1); addComp(d, konst('x_zero1', 0, 1)); comp(d, 'g_div_cmp').connect.in1 = 'x_zero1';
  }],
  ['no bubble into EX/MEM while a divide waits (the EX/MEM register is not cleared: the divide is repeated down the pipeline)', (d) => { for (const f of ['instr', 'exres', 'store_data', 'rd', 'RegWrite', 'MemWrite', 'ResultSel', 'pc', 'valid', 'event']) noClear(d, `r3_${f}`); }],
  ['the divide result is taken one cycle early (the stall is released in the last cycle of the division, when the divider holds a partial result)', (d) => {
    // a counter of the cycles the divider is busy: 0 in its first busy cycle, 31 in its last; busy AND count = 31 also completes the division
    addNet(d, 'x_nbusy', 1); addNet(d, 'x_cnt', 6); addNet(d, 'x_cnt1', 6); addNet(d, 'x_one6', 6); addNet(d, 'x_c31', 6); addNet(d, 'x_is31', 1); addNet(d, 'x_early', 1);
    addComp(d, { id: 'x_gnb', type: 'gate', params: { inputs: 1, op: 'not', width: 1 }, connect: { in0: 'div_busy', y: 'x_nbusy' } });
    addComp(d, konst('x_one6', 1, 6)); addComp(d, konst('x_c31', 31, 6));
    addComp(d, { id: 'x_add', type: 'adder', params: { width: 6 }, connect: { a: 'x_cnt', b: 'x_one6', y: 'x_cnt1' } });
    addComp(d, { id: 'x_cntr', type: 'register', params: { width: 6, resetValue: 0, clear: true }, connect: { d: 'x_cnt1', q: 'x_cnt', clear: 'x_nbusy' } });
    addComp(d, { id: 'x_c', type: 'comparator', params: { op: 'eq', width: 6 }, connect: { a: 'x_cnt', b: 'x_c31', y: 'x_is31' } });
    addComp(d, { id: 'x_ge', type: 'gate', params: { inputs: 2, op: 'and', width: 1 }, connect: { in0: 'div_busy', in1: 'x_is31', y: 'x_early' } });
    const g = comp(d, 'g_div_cmp'); g.params.inputs = 3; g.connect.in2 = 'x_early';
  }],
  ['the stall is released one cycle late (the completion is seen one cycle after the done pulse)', (d) => {
    addNet(d, 'x_done_q', 1); addComp(d, { id: 'x_dq', type: 'register', params: { width: 1, resetValue: 0 }, connect: { d: 'div_done', q: 'x_done_q' } });
    comp(d, 'g_div_cmp').connect.in0 = 'x_done_q';
  }],
  ['an illegal encoding that looks like a divide starts a division (the event of the instruction in EX is not looked at)', (d) => { addNet(d, 'x_one1', 1); addComp(d, konst('x_one1', 1, 1)); comp(d, 'g_div_ex').connect.in3 = 'x_one1'; }],
  ['the result of a divide is the multiplier\'s (the unit\'s result select is stuck at the multiplier)', (d) => { comp(d, 'md_ymux').connect.sel = 'zero1'; }],
  ['a divide in EX does not hold the front (div_stall is not part of the hold: the PC, IF/ID and ID/EX go on)', (d) => { addNet(d, 'x_zero1', 1); addComp(d, konst('x_zero1', 0, 1)); comp(d, 'g_ex_hold').connect.in1 = 'x_zero1'; }],
  ['the bubble is put into EX/MEM also while MEM waits (a store or load that waits in MEM is lost behind the divide)', (d) => { addNet(d, 'x_one1', 1); addComp(d, konst('x_one1', 1, 1)); comp(d, 'g_clear_mem').connect.in1 = 'x_one1'; }],
  ['the operands of a divide are not kept while it waits (ID/EX takes the register values of the instruction in ID: only the data memory hold recaptures)', (d) => { comp(d, 'rc_a').connect.sel = 'mem_stall'; comp(d, 'rc_b').connect.sel = 'mem_stall'; }],
  ['the divider is started for every EX occupant with an M-type code (a multiply starts a division too: funct3 bit 2 is not looked at)', (d) => { comp(d, 'g_div_ex').connect.in2 = 'is_md_ex'; }],
  ['imem_ready = 0 drops an instruction (the PC advances while a bubble enters ID)', (d) => { addNet(d, 'x_one1', 1); addComp(d, konst('x_one1', 1, 1)); comp(d, 'g_fetch_go').connect.in0 = 'x_one1'; }],
  ['imem_ready = 0 lets a stale word in (the fetch ignores the ready input)', (d) => { addNet(d, 'x_one1', 1); addComp(d, konst('x_one1', 1, 1)); comp(d, 'g_fetch_ok').connect.in0 = 'x_one1'; }],
  ['an instruction held in EX loses its forwarded operand (no recapture while MEM waits)', (d) => { addNet(d, 'x_zero1', 1); addComp(d, konst('x_zero1', 0, 1)); comp(d, 'rc_a').connect.sel = 'x_zero1'; comp(d, 'rc_b').connect.sel = 'x_zero1'; }],
  ['WB takes no bubble while MEM waits (the instruction retires again)', (d) => { for (const f of ['instr', 'exres', 'rdata', 'rd', 'RegWrite', 'ResultSel', 'pc', 'valid', 'event']) noClear(d, `r4_${f}`); }],
  ['EX and MEM do not hold while MEM waits (adv_en stays 1)', (d) => { addNet(d, 'x_zero1', 1); addComp(d, konst('x_zero1', 0, 1)); comp(d, 'g_adv_en').connect.in0 = 'x_zero1'; }],
  ['a misaligned fetch is not detected (the PC low bits are taken as 0)', (d) => { comp(d, 'c_pc_mis').connect.a = 'zero2'; }],
  ['a misaligned load or store is not detected (align_check is never enabled)', (d) => { addNet(d, 'x_zero1', 1); addComp(d, konst('x_zero1', 0, 1)); comp(d, 'ac').connect.en = 'x_zero1'; }],
  ['the load-use stall row is removed from the hazard table', (d) => { table(d, 'hazard').splice(table(d, 'hazard').findIndex((r) => r.load_use === '1'), 1); }],
  ['the flush row is removed from the hazard table', (d) => { table(d, 'hazard').splice(table(d, 'hazard').findIndex((r) => r.redirect === '1' && r.load_use === '0'), 1); }],
  ['forwarding from MEM is removed from the forwarding table', (d) => { table(d, 'forwarding').splice(0, 1); }],
  ['forwarding from WB is removed from the forwarding table', (d) => { table(d, 'forwarding').splice(1, 1); }],
  ['ebreak and the halt word do not stop (the halt event code is 0)', (d) => { comp(d, 'ev_halt').params.value = 0; }],
  ['an ecall with an unsupported a7 is an exit (the ecall event is halt)', (d) => { comp(d, 'm_ec_a').connect.in0 = 'ev_halt'; }],
  ['ecall with a7 = 93 is an unsupported ecall (a7 compared with 94)', (d) => { comp(d, 'a7_exit').params.value = 94; }],
  ['ecall with a7 = 64 is not a write (a7 compared with 65)', (d) => { comp(d, 'a7_write').params.value = 65; }],
];

// ---- the detectors -----------------------------------------------------------------------------------------------------------------------------

const good = newProcessor();
const detectors = [
  ...assembledDirected().map((d) => ({ label: d.label, prog: d.prog })),
  ...Array.from({ length: 12 }, (_, k) => ({ label: `random seed ${k + 1}`, prog: randomProgram(k + 1) })),
  ...[1, 2, 3].map((k) => ({ label: `random misaligned seed ${k}`, prog: randomProgram(k, { misaligned: true, units: 30 }) })),
];
for (const d of detectors) { const r = compare(good, d.prog); assert.ok(r.ok, `${d.label}: ${r.what}`); d.cycles = r.cycles; }

/** Ready scenarios: the cycle in which a store is in MEM is found on the good processor; a hold there, reactive dmem stalls, and imem stalls. */
function scenarios() {
  const out = [];
  const storeCycle = (prog) => { good.load(prog); good.setReady(null); for (let c = 0; c < 60; c++) { if (good.signals().MemWrite_mem) return c; if (good.step() !== 'step') break; } return -1; };
  const held = asm(`        li   x1, 7
        addi x5, x0, 9
        sw   x1, 0x40(x0)
        add  x6, x5, x5
        sw   x6, 0x44(x0)
        ebreak`);
  const at = storeCycle(held);
  for (const hold of [1, 2, 4]) out.push({ label: `held EX operand, ${hold} cycle(s)`, prog: held, ready: (c) => ({ dmem: c >= at && c < at + hold ? 0 : 1 }) });
  // a store, then a divide and its consumer: the data memory is held for H cycles from the store's cycle in MEM, so that the division completes while MEM waits (H > 33), or before
  const sd = asm(`        li   x1, 77
        li   x4, 1000
        li   x5, 9
        sw   x1, 0x40(x0)
        div  x3, x4, x5
        add  x6, x3, x3
        sw   x6, 0x44(x0)
        ebreak`);
  const sdAt = storeCycle(sd);
  for (const hold of [3, 36, 50]) out.push({ label: `store held ${hold} cycles over a divide`, prog: sd, ready: (c) => ({ dmem: c >= sdAt && c < sdAt + hold ? 0 : 1 }) });
  const imem = asm(`        li   x1, 1
        addi x2, x1, 1
        addi x3, x2, 1
        beq  x0, x0, far
        addi x4, x0, 4
        addi x5, x0, 5
far:    addi x6, x3, 1
        addi x7, x6, 1
        ebreak`);
  out.push({ label: 'imem stalls around a redirect', prog: imem, ready: (c) => ({ imem: [2, 3, 6, 7, 8, 9, 10].includes(c) ? 0 : 1 }) });
  const mem = asm(`        li   x1, 0x55
        li   x2, 0x66
        sw   x1, 0x40(x0)
        lw   x3, 0x40(x0)
        addi x4, x3, 1
        sb   x2, 0x41(x0)
        lbu  x5, 0x41(x0)
        add  x6, x5, x4
        ebreak`);
  for (const [name, p] of [['sw lw sb lbu with stalls', mem]]) {
    out.push({ label: name, prog: p, ready: (c) => ({ dmem: c % 5 === 0 || c % 5 === 1 || c % 7 === 3 ? 0 : 1 }) });
  }
  return out;
}
const SCENARIOS = scenarios();

/** Runs the detectors on a faulty design; returns the label of the first program (and schedule) that shows a difference from the simulator, or null. */
function detect(design) {
  const netlist = lower(design, LIBRARY, DESIGN_OPTIONS);
  const bad = new DesignRv32im(netlist, design, { historyLimit: 0 });
  for (const d of detectors) {
    const r = compare(bad, d.prog, { limit: 3 * d.cycles + 100 });
    if (!r.ok) return `${d.label} (ready 1): ${r.what}`;
  }
  for (const s of SCENARIOS) {
    const r = compare(bad, s.prog, { ready: s.ready, limit: 400 });
    if (!r.ok) return `${s.label}: ${r.what}`;
  }
  for (const d of detectors.slice(0, 48)) {
    for (const [k, seed] of [0, 1].entries()) {
      const r = compare(bad, d.prog, { ready: randomReady(900 + seed + 13 * detectors.indexOf(d), k ? { imem: 60, dmem: 60 } : { imem: 30, dmem: 30 }), limit: 30 * d.cycles + 400 });
      if (!r.ok) return `${d.label} (ready schedule ${k}): ${r.what}`;
    }
  }
  return null;
}

test('the shipped design passes every detector (so that a difference is the fault\'s)', () => {
  assert.equal(detect(DESIGN), null);
});

for (const [name, edit] of FAULTS) {
  test(`deliberate fault: ${name}`, (t) => {
    const d = copy(DESIGN);
    edit(d);
    assert.notDeepEqual(d, DESIGN, 'the edit changes the design');
    const found = detect(d);
    assert.notEqual(found, null, `no program shows the fault: ${name}`);
    t.diagnostic(`shown by ${found.slice(0, 160)}`);
  });
}

test('the faults are at least fifteen, and each is a different edit', () => {
  assert.ok(FAULTS.length >= 15, `${FAULTS.length} faults`);
  assert.equal(new Set(FAULTS.map(([n]) => n)).size, FAULTS.length);
});
