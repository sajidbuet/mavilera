// make-design-sap1.mjs -- writes SAP-1 as a design file (HDL Design Studio DS-4 step 4, roadmap §9.6; the pilot of datapath editing, tier 2):
//   content/sap-1/designs/sap1.json   form 2 (mavilera-design/2, the tables inline), profile `sap1`, built from library components only
// Behaviour: that of the SAP-1 bus model (src/arch/sap-1/bus-model.js) at every clock, which src/arch/sap-1/design-sap1.js runs and
// test/hdl-sap1-design.test.mjs holds in lock-step with it. One clock is one timing state.
//   - Timing states: a one-hot ring counter `ring` (6 bits, T1 = 000001 after reset; each clock rotates it one place left, T6 back to T1),
//     as SAP-1's ring counter; its enable is NOT HLT, so the clock stops in T4 of HLT (the state holds).
//   - Control matrix: one editable table `control` (form pattern-rows) over the timing state T (one-hot, 6 bits) and the opcode (the upper
//     nibble of IR, 4 bits). Its outputs are the twelve signals of the control word CON (Cp Ep Lm CE Li Ei La Ea Su Eu Lb Lo) written as
//     ASSERTED = 1 whatever the signal's polarity on the real SAP-1 (Lm', CE', Li', Ei', La', Lb' and Lo' are active low there; the
//     netlist models what is asserted, not the voltage on the wire), plus HLT (the instruction decoder's halt line, asserted in T4 of
//     HLT) and `known` (1 in T4 of each of the five instructions). A row for an input no row matches gives 0 everywhere.
//   - error = T4 AND NOT known: an opcode that is no SAP-1 instruction reaches T4 (the bus model's rule: the run stops before that clock).
//   - The W bus (decision D1): a `bus` part, AND-OR with a conflict flag (an FPGA has no internal tri-state). Drivers: d0 the PC (4 bits,
//     zero-extended), d1 A, d2 the memory, d3 the adder-subtracter, d4 the address field of IR (zero-extended); enables Ep, Ea, CE, Eu, Ei.
//   - Units: PC (4-bit register, enable Cp, d = PC + 1), MAR (4 bits, enable Lm, d = the bus's low nibble), the memory `ram` (16 bytes,
//     read-only during a run, word-addressed by MAR, filled with the program image), IR (enable Li), A (La), B (Lb), OUT (Lo), the
//     adder-subtracter `alu` (the library ALU, 8 bits, a table of two operations: add when Su = 0, sub when Su = 1). Every register resets
//     to 0, the ring counter to T1. SAP-1 never writes its memory while running (no store instruction).
// Ids that the exercise of decision D4 keeps: the bus `w_bus`, the memory `ram`, the control decoder `control`. Net names follow the bus
// model's: A, B, OUT, PC, IR, MAR, bus, and the CON signal names.
// Layout: `layout.placed` for every component, an arrangement of the application's own (C4): the W bus horizontal in the middle, the
// fetch units (PC, MAR, memory, IR) above it, the arithmetic units (A, adder-subtracter, B, OUT) below it, the control (ring counter,
// control table, halt and error logic) at the left. The connections follow the bus model, which cites Malvino and Brown, Digital
// Computer Electronics, 3rd ed., ch. 10; nothing here is copied from a figure.
// Run: node tools/make-design-sap1.mjs [--check]
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serialiseDesign, DESIGN_FORMAT } from '../src/hdl/design.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The control word's signals, in CON order, and the opcodes (src/arch/sap-1/bus-model.js, language.js). */
export const CON = Object.freeze(['Cp', 'Ep', 'Lm', 'CE', 'Li', 'Ei', 'La', 'Ea', 'Su', 'Eu', 'Lb', 'Lo']);
export const OPS = Object.freeze({ LDA: '0000', ADD: '0001', SUB: '0010', OUT: '1110', HLT: '1111' });
const T = (k) => '000000'.split('').map((_, i) => (5 - i === k - 1 ? '1' : '0')).join(''); // one-hot, MSB first: T1 = 000001

/** One row of the control table: the timing state, the opcode pattern, the asserted signals, a label. */
function row(t, op, asserted, label, extra = {}) {
  const r = { T: T(t), op, used_by: label };
  for (const s of CON) r[s] = asserted.includes(s) ? '1' : '0';
  r.HLT = extra.HLT ? '1' : '0';
  r.known = extra.known ? '1' : '0';
  return r;
}

/** The control matrix: the fetch states for every opcode, then the execute states of each instruction (rows that assert nothing are left out). */
export function controlTable() {
  return [
    row(1, 'xxxx', ['Ep', 'Lm'], 'fetch T1: address state'),
    row(2, 'xxxx', ['Cp'], 'fetch T2: increment state'),
    row(3, 'xxxx', ['CE', 'Li'], 'fetch T3: memory state'),
    row(4, OPS.LDA, ['Ei', 'Lm'], 'LDA T4', { known: true }),
    row(5, OPS.LDA, ['CE', 'La'], 'LDA T5'),
    row(4, OPS.ADD, ['Ei', 'Lm'], 'ADD T4', { known: true }),
    row(5, OPS.ADD, ['CE', 'Lb'], 'ADD T5'),
    row(6, OPS.ADD, ['Eu', 'La'], 'ADD T6'),
    row(4, OPS.SUB, ['Ei', 'Lm'], 'SUB T4', { known: true }),
    row(5, OPS.SUB, ['CE', 'Lb'], 'SUB T5'),
    row(6, OPS.SUB, ['Su', 'Eu', 'La'], 'SUB T6'),
    row(4, OPS.OUT, ['Ea', 'Lo'], 'OUT T4', { known: true }),
    row(4, OPS.HLT, [], 'HLT T4: stop the clock', { HLT: true, known: true }),
  ];
}

const net = (name, width, input = false) => (input ? { name, width, input: true } : { name, width });
const comp = (id, type, params, connect) => ({ id, type, params, connect });

/** Where each component stands (cm, y up, the symbol's centre). */
export const PLACES = Object.freeze({
  // the W bus in the middle
  w_bus: [8.6, 0],
  // fetch units above it
  one4: [0.6, 5.8], pc_inc: [3.0, 5.8], pc: [3.0, 3.4], pc_w: [6.0, 1.8],
  bus_lo: [6.0, 4.4], mar: [8.8, 4.4], ram: [11.8, 4.4],
  ir: [15.0, 4.4], ir_op: [18.0, 4.4], ir_addr: [15.0, 2.0], ir_w: [12.2, 1.8],
  // arithmetic units below it
  a: [5.2, -2.8], alu: [9.4, -2.8], b: [6.2, -5.4], out: [13.6, -2.8],
  // control at the left
  ring: [-6.5, 4.0], ring_lo: [-9.6, 5.2], ring_hi: [-9.6, 6.6], ring_next: [-6.5, 6.6], run_g: [-9.6, 2.6],
  control: [-3.0, -1.0], t4: [-6.5, -6.0], unknown: [-3.0, -6.4], bad: [0.0, -7.0],
});

export function sap1Design() {
  const nets = [
    net('clk', 1, true), net('reset', 1, true),
    net('bus', 8), net('conflict', 1), net('bus_lo', 4),
    net('PC', 4), net('pc_next', 4), net('one4', 4), net('pc_bus', 8),
    net('MAR', 4), net('ram_out', 8),
    net('IR', 8), net('op', 4), net('ir_lo', 4), net('ir_bus', 8),
    net('A', 8), net('B', 8), net('OUT', 8), net('alu_y', 8), net('alu_zero', 1), net('alu_lt', 1), net('alu_ltu', 1),
    net('T', 6), net('T_next', 6), net('T_hi', 1), net('T_lo', 5), net('run', 1), net('T4', 1), net('nknown', 1), net('error', 1),
    ...CON.map((s) => net(s, 1)), net('HLT', 1), net('known', 1),
  ];
  const reg = (id, width, d, en, q, extra = {}) => comp(id, 'register', { width, enable: true, resetValue: 0, ...extra }, { d, en, q });
  const components = [
    // the W bus (D1): AND-OR with the conflict flag
    comp('w_bus', 'bus', { width: 8, inputs: 5 }, { d0: 'pc_bus', e0: 'Ep', d1: 'A', e1: 'Ea', d2: 'ram_out', e2: 'CE', d3: 'alu_y', e3: 'Eu', d4: 'ir_bus', e4: 'Ei', y: 'bus', conflict: 'conflict' }),
    comp('bus_lo', 'slice', { inWidth: 8, lsb: 0, width: 4 }, { in: 'bus', out: 'bus_lo' }),
    // program counter: counts on Cp, drives the bus on Ep
    reg('pc', 4, 'pc_next', 'Cp', 'PC'),
    comp('one4', 'constant', { width: 4, value: 1 }, { y: 'one4' }),
    comp('pc_inc', 'adder', { width: 4 }, { a: 'PC', b: 'one4', y: 'pc_next' }),
    comp('pc_w', 'extend', { inWidth: 4, outWidth: 8 }, { in: 'PC', out: 'pc_bus' }),
    // memory address register and the memory
    reg('mar', 4, 'bus_lo', 'Lm', 'MAR'),
    comp('ram', 'instruction_memory', { words: 16, width: 8, addrWidth: 4, wordAddressed: true }, { addr: 'MAR', rdata: 'ram_out' }),
    // instruction register: the opcode to the control, the address field to the bus (Ei)
    reg('ir', 8, 'bus', 'Li', 'IR'),
    comp('ir_op', 'slice', { inWidth: 8, lsb: 4, width: 4 }, { in: 'IR', out: 'op' }),
    comp('ir_addr', 'slice', { inWidth: 8, lsb: 0, width: 4 }, { in: 'IR', out: 'ir_lo' }),
    comp('ir_w', 'extend', { inWidth: 4, outWidth: 8 }, { in: 'ir_lo', out: 'ir_bus' }),
    // accumulator, B register, adder-subtracter, output register
    reg('a', 8, 'bus', 'La', 'A'),
    reg('b', 8, 'bus', 'Lb', 'B'),
    reg('out', 8, 'bus', 'Lo', 'OUT'),
    comp('alu', 'alu', { width: 8, ctrlWidth: 1, table: 'alu_ops' }, { a: 'A', b: 'B', ctrl: 'Su', y: 'alu_y', zero: 'alu_zero', lt: 'alu_lt', ltu: 'alu_ltu' }),
    // ring counter T1..T6, one-hot, rotated left each clock while the clock runs (NOT HLT)
    reg('ring', 6, 'T_next', 'run', 'T', { resetValue: 1 }),
    comp('ring_hi', 'slice', { inWidth: 6, lsb: 5, width: 1 }, { in: 'T', out: 'T_hi' }),
    comp('ring_lo', 'slice', { inWidth: 6, lsb: 0, width: 5 }, { in: 'T', out: 'T_lo' }),
    comp('ring_next', 'concat', { widths: [1, 5] }, { in0: 'T_hi', in1: 'T_lo', out: 'T_next' }),
    comp('run_g', 'gate', { op: 'not', inputs: 1 }, { in0: 'HLT', y: 'run' }),
    // the control matrix (editable)
    comp('control', 'table_decoder', {
      form: 'pattern-rows', table: 'control', inputs: [{ name: 'T', width: 6 }, { name: 'op', width: 4 }],
      outputs: [...CON.map((s) => ({ name: s, width: 1 })), { name: 'HLT', width: 1 }, { name: 'known', width: 1 }],
    }, { T: 'T', op: 'op', ...Object.fromEntries([...CON, 'HLT', 'known'].map((s) => [s, s])) }),
    // an opcode that is no instruction, in T4
    comp('t4', 'slice', { inWidth: 6, lsb: 3, width: 1 }, { in: 'T', out: 'T4' }),
    comp('unknown', 'gate', { op: 'not', inputs: 1 }, { in0: 'known', y: 'nknown' }),
    comp('bad', 'gate', { op: 'and', inputs: 2 }, { in0: 'T4', in1: 'nknown', y: 'error' }),
  ];
  const placed = Object.fromEntries(components.map((c) => {
    const at = PLACES[c.id];
    if (!at) throw new Error(`no place for ${c.id}`);
    return [c.id, { at: [...at] }];
  }));
  return {
    _copyright: 'Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0. Rights class: content (Apache-2.0). SAP-1 as a design of library components, written for the application by tools/make-design-sap1.mjs; its behaviour is the SAP-1 bus model\'s (src/arch/sap-1/bus-model.js), its arrangement the application\'s own (C4).',
    format: DESIGN_FORMAT,
    name: 'SAP-1',
    kind: 'SAP-1 from library components: a one-hot ring counter of six timing states, the control matrix as one editable table, the W bus as AND-OR logic with a conflict flag',
    profile: 'sap1',
    hardware: {
      name: 'sap1',
      clock: 'clk',
      reset: 'reset',
      isa: ['ADD', 'HLT', 'LDA', 'OUT', 'SUB'],
      nets,
      components,
      tables: {
        control: controlTable(),
        alu_ops: [{ ALUCtrl: '0', op: 'add' }, { ALUCtrl: '1', op: 'sub' }],
      },
    },
    layout: { placed },
  };
}

export const FILES = { 'sap1.json': () => sap1Design() };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  let differ = 0;
  for (const [name, make] of Object.entries(FILES)) {
    const text = serialiseDesign(make());
    const path = join(ROOT, 'content', 'sap-1', 'designs', name);
    if (check) {
      let old = '';
      try { old = readFileSync(path, 'utf8'); } catch { /* missing */ }
      if (old !== text) { console.log(`DIFFERS content/sap-1/designs/${name}`); differ++; }
    } else { writeFileSync(path, text); console.log(`written content/sap-1/designs/${name} (${text.length} bytes)`); }
  }
  process.exitCode = differ ? 1 : 0;
}
