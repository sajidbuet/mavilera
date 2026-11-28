// hdl-library.test.mjs -- each component of src/hdl/library.js lowered alone (one component, its ports joined to nets of
// the same name) and run by src/hdl/evaluator.js against expectations worked out by hand from the component's definition
// and the chapter's tables, not from the model (HDL Design Studio roadmap §9.2 step 2). The lock-step with the model is in
// hdl-lower-single.test.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LIBRARY } from '../src/hdl/library.js';
import { NetlistBuilder } from '../src/hdl/builder.js';
import { lower } from '../src/hdl/lower.js';
import { validateDesign, DESIGN_FORMAT } from '../src/hdl/design.js';
import { validate, CELL_TYPES, SEQUENTIAL_TYPES } from '../src/hdl/netlist.js';
import { Evaluator } from '../src/hdl/evaluator.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TABLES = JSON.parse(readFileSync(join(ROOT, 'content', 'data', 'ch06-tables.json'), 'utf8'));

/** One component alone: every port is a net of its own name; inputs are module inputs; clk and reset are added. */
function alone(type, params, tables = TABLES, tolerated = []) {
  const ports = LIBRARY[type].ports(params);
  const nets = [{ name: 'clk', width: 1, input: true }, { name: 'reset', width: 1, input: true }];
  const connect = {};
  for (const p of ports) { nets.push({ name: p.name, width: p.width, ...(p.dir === 'in' ? { input: true } : {}) }); connect[p.name] = p.name; }
  const design = { format: DESIGN_FORMAT, name: 'alone', hardware: { clock: 'clk', reset: 'reset', tables, nets, components: [{ id: 'u', type, params, connect }] }, teaching: { signals: {} }, layout: { blocks: {} } };
  assert.deepEqual(validateDesign(design, LIBRARY).filter((p) => !tolerated.includes(p.code)), [], `${type} alone is a valid design`);
  const netlist = lower(design, LIBRARY);
  assert.deepEqual(validate(netlist), [], `${type} alone lowers to a valid netlist`);
  const allowed = new Set([...CELL_TYPES, ...SEQUENTIAL_TYPES]);
  for (const c of Object.values(netlist.modules.alone.cells)) assert.ok(allowed.has(c.type), `${type}: cell type ${c.type}`);
  const ev = new Evaluator(netlist);
  const set = (o) => { for (const [k, v] of Object.entries(o)) ev.poke(k, v); ev.settle(); };
  return { ev, set, netlist, cells: Object.keys(netlist.modules.alone.cells).length };
}
const got = (ev, ...names) => names.map((n) => ev.read(n));

test('constant: the value is cut to the width; slice, concatenation and extension add no cell', () => {
  let a = alone('constant', { width: 32, value: 0xfffffffe });
  assert.equal(a.ev.read('y'), 0xfffffffe);
  assert.equal(a.cells, 0);
  a = alone('constant', { width: 4, value: -1 });
  assert.equal(a.ev.read('y'), 15);
  a = alone('slice', { inWidth: 16, lsb: 4, width: 8 });
  a.set({ in: 0xabcd });
  assert.equal(a.ev.read('out'), 0xbc);
  assert.equal(a.cells, 0);
  a = alone('concat', { widths: [4, 8, 4] });
  a.set({ in0: 0xa, in1: 0xbc, in2: 0xd });
  assert.equal(a.ev.read('out'), 0xdbca, 'in0 is the least significant part');
  assert.equal(a.cells, 0);
  a = alone('extend', { inWidth: 8, outWidth: 16, signed: true });
  a.set({ in: 0x80 }); assert.equal(a.ev.read('out'), 0xff80);
  a.set({ in: 0x7f }); assert.equal(a.ev.read('out'), 0x007f);
  assert.equal(a.cells, 0);
  a = alone('extend', { inWidth: 8, outWidth: 16, signed: false });
  a.set({ in: 0x80 }); assert.equal(a.ev.read('out'), 0x0080);
});

test('adder wraps at its width', () => {
  let a = alone('adder', { width: 32 });
  a.set({ a: 0xffffffff, b: 1 }); assert.equal(a.ev.read('y'), 0);
  a.set({ a: 3, b: 4 }); assert.equal(a.ev.read('y'), 7);
  a = alone('adder', { width: 8 });
  a.set({ a: 200, b: 100 }); assert.equal(a.ev.read('y'), 44);
});

test('multiplexers: 2, 4 and 5 inputs; a select past the last input picks the last', () => {
  let a = alone('mux', { width: 8, inputs: 2 });
  a.set({ in0: 11, in1: 22, sel: 0 }); assert.equal(a.ev.read('y'), 11);
  a.set({ sel: 1 }); assert.equal(a.ev.read('y'), 22);
  assert.equal(a.cells, 1);
  a = alone('mux', { width: 8, inputs: 4 });
  a.set({ in0: 10, in1: 20, in2: 30, in3: 40 });
  for (const [s, v] of [[0, 10], [1, 20], [2, 30], [3, 40]]) { a.set({ sel: s }); assert.equal(a.ev.read('y'), v, `sel ${s}`); }
  assert.equal(a.cells, 3);
  a = alone('mux', { width: 8, inputs: 5 });
  a.set({ in0: 1, in1: 2, in2: 3, in3: 4, in4: 5 });
  for (let s = 0; s < 8; s++) { a.set({ sel: s }); assert.equal(a.ev.read('y'), Math.min(s, 4) + 1, `sel ${s}`); }
  a = alone('mux', { width: 4, inputs: 3 });
  a.set({ in0: 1, in1: 2, in2: 3 });
  for (let s = 0; s < 4; s++) { a.set({ sel: s }); assert.equal(a.ev.read('y'), Math.min(s, 2) + 1, `3-input mux, sel ${s}`); }
});

test('multiplexers of 3, 5, 6 and 7 inputs: every select value, a value past the last input picks the last (the 6-input defect of step 3)', () => {
  for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
    const a = alone('mux', { width: 8, inputs: n });
    a.set(Object.fromEntries(Array.from({ length: n }, (_, k) => [`in${k}`, 10 + k])));
    const selBits = Math.ceil(Math.log2(n));
    for (let s = 0; s < 2 ** selBits; s++) { a.set({ sel: s }); assert.equal(a.ev.read('y'), 10 + Math.min(s, n - 1), `${n}-input mux, sel ${s}`); }
  }
});

test('gates over several operands (xnor, nand and nor invert the whole reduction), and not', () => {
  // by hand for 1110, 1011, 1100: and = 1000, or = 1111, xor = (1110 ^ 1011) ^ 1100 = 0101 ^ 1100 = 1001
  const hand = { and: 0b1000, or: 0b1111, xor: 0b1001, xnor: 0b0110, nand: 0b0111, nor: 0b0000 };
  for (const [op, want] of Object.entries(hand)) {
    const a = alone('gate', { op, inputs: 3, width: 4 });
    a.set({ in0: 0b1110, in1: 0b1011, in2: 0b1100 });
    assert.equal(a.ev.read('y'), want, op);
  }
  const n = alone('gate', { op: 'not', inputs: 1, width: 4 });
  n.set({ in0: 0b0101 }); assert.equal(n.ev.read('y'), 0b1010);
  const b = alone('gate', { op: 'and', inputs: 2 });
  b.set({ in0: 1, in1: 1 }); assert.equal(b.ev.read('y'), 1);
  b.set({ in1: 0 }); assert.equal(b.ev.read('y'), 0);
});

test('comparator: signed eq/ne/lt/ge, unsigned ltu/geu (0xff is -1 signed, 255 unsigned)', () => {
  const want = { eq: [0, 0], ne: [1, 1], lt: [1, 0], ltu: [0, 1], ge: [0, 1], geu: [1, 0] };
  for (const [op, [ab, ba]] of Object.entries(want)) {
    const a = alone('comparator', { width: 8, op });
    a.set({ a: 0xff, b: 1 }); assert.equal(a.ev.read('y'), ab, `${op}(0xff, 1)`);
    a.set({ a: 1, b: 0xff }); assert.equal(a.ev.read('y'), ba, `${op}(1, 0xff)`);
  }
  const e = alone('comparator', { width: 8, op: 'eq' });
  e.set({ a: 5, b: 5 }); assert.equal(e.ev.read('y'), 1);
});

test('register: clocked, synchronous reset to resetValue, optional enable (reset wins over the enable)', () => {
  let a = alone('register', { width: 8, resetValue: 0xa5 });
  assert.deepEqual(LIBRARY.register.ports({ width: 8 }).map((p) => p.name), ['d', 'q']);
  a.set({ reset: 0, d: 3 });
  assert.equal(a.ev.read('q'), 0, 'a flip-flop starts at 0');
  a.ev.clock(); assert.equal(a.ev.read('q'), 3);
  a.set({ reset: 1, d: 9 }); assert.equal(a.ev.read('q'), 3, 'the reset is synchronous: nothing happens before the edge');
  a.ev.clock(); assert.equal(a.ev.read('q'), 0xa5);
  a.set({ reset: 0 }); a.ev.clock(); assert.equal(a.ev.read('q'), 9);
  a = alone('register', { width: 8, enable: true });
  a.set({ reset: 0, d: 7, en: 0 }); a.ev.clock(); assert.equal(a.ev.read('q'), 0);
  a.set({ en: 1 }); a.ev.clock(); assert.equal(a.ev.read('q'), 7);
  a.set({ d: 1, en: 0 }); a.ev.clock(); assert.equal(a.ev.read('q'), 7);
  a.set({ d: 1, en: 1, reset: 1 }); a.ev.clock(); assert.equal(a.ev.read('q'), 0, 'reset wins');
});

test('ALU: the operation of each ALUCtrl code from the alu_ops table, 0 for a code of no row, flags of the operands', () => {
  const a = alone('alu', { width: 32, ctrlWidth: 4, table: 'alu_ops' });
  const run = (ctrl, x, y) => { a.set({ a: x, b: y, ctrl }); return a.ev.read('y'); };
  assert.equal(run(0b0000, 5, 7), 12, 'add');
  assert.equal(run(0b0000, 0xffffffff, 1), 0, 'add wraps');
  assert.equal(run(0b1000, 5, 7), 0xfffffffe, 'sub');
  assert.equal(run(0b0001, 1, 0x21), 2, 'sll uses the low 5 bits of b: 0x21 -> 1');
  assert.equal(run(0b0010, 0xffffffff, 1), 1, 'slt: -1 < 1');
  assert.equal(run(0b0011, 0xffffffff, 1), 0, 'sltu: 4294967295 < 1 is false');
  assert.equal(run(0b0011, 1, 0xffffffff), 1, 'sltu');
  assert.equal(run(0b0100, 0xf0f0f0f0, 0x0ff00ff0), 0xff00ff00, 'xor');
  assert.equal(run(0b0101, 0x80000000, 4), 0x08000000, 'srl');
  assert.equal(run(0b0101, 0x80000000, 36), 0x08000000, 'srl: shift amount is b[4:0]');
  assert.equal(run(0b1101, 0x80000000, 4), 0xf8000000, 'sra');
  assert.equal(run(0b1101, 0x7fffffff, 4), 0x07ffffff, 'sra of a positive value');
  assert.equal(run(0b0110, 0xf0f0f0f0, 0x0ff00ff0), 0xfff0fff0, 'or');
  assert.equal(run(0b0111, 0xf0f0f0f0, 0x0ff00ff0), 0x00f000f0, 'and');
  assert.equal(run(0b1111, 123, 0xdeadbeef), 0xdeadbeef, 'pass gives b');
  assert.equal(run(0b1001, 5, 7), 0, 'a code of no row gives 0');
  assert.equal(run(0b0101, 0, 0), 0);
  assert.deepEqual(got(a.ev, 'zero'), [1], 'zero = (y == 0)');
  run(0b0000, 5, 7); assert.deepEqual(got(a.ev, 'zero'), [0]);
  a.set({ a: 0xffffffff, b: 1, ctrl: 0b1001 });
  assert.deepEqual(got(a.ev, 'y', 'zero', 'lt', 'ltu'), [0, 1, 1, 0], 'lt and ltu are of the operands whatever the code');
  a.set({ a: 1, b: 0xffffffff });
  assert.deepEqual(got(a.ev, 'lt', 'ltu'), [0, 1]);
});

test('immediate generator: the five formats from hand-encoded instructions; a code of no row gives 0', () => {
  const a = alone('immediate_generator', { table: 'imm_sel', selWidth: 3 });
  const imm = (sel, instr) => { a.set({ sel, instr }); return a.ev.read('imm'); };
  assert.equal(imm(0, 0xfff10093), 0xffffffff, 'I: addi x1, x2, -1');
  assert.equal(imm(0, 0x00510093), 5, 'I: addi x1, x2, 5');
  assert.equal(imm(1, 0x00512423), 8, 'S: sw x5, 8(x2)');
  assert.equal(imm(1, 0xfe512e23), 0xfffffffc, 'S: sw x5, -4(x2)');
  assert.equal(imm(2, 0x00000463), 8, 'B: beq x0, x0, 8');
  assert.equal(imm(2, 0xfe000ee3), 0xfffffffc, 'B: beq x0, x0, -4');
  assert.equal(imm(3, 0x123450b7), 0x12345000, 'U: lui x1, 0x12345');
  assert.equal(imm(4, 0x0080006f), 8, 'J: jal x0, 8');
  assert.equal(imm(4, 0xffdff06f), 0xfffffffc, 'J: jal x0, -4');
  for (const sel of [5, 6, 7]) assert.equal(imm(sel, 0xffffffff), 0, `code ${sel}`);
});

test('table decoder, form opcode-columns: the main decoder (a don\'t-care is 0, an unknown opcode gives all 0)', () => {
  const outputs = ['RegWrite', 'ImmSel', 'ALUSrc', 'MemWrite', 'ResultSel', 'Branch', 'Jump', 'ALUOp', 'TargetSrc'].map((name) => ({ name, width: { ImmSel: 3, ResultSel: 2, ALUOp: 2 }[name] ?? 1 }));
  const a = alone('table_decoder', { table: 'main_decoder', form: 'opcode-columns', inputs: [{ name: 'op', width: 7 }], outputs });
  const dec = (op) => { a.set({ op }); return Object.fromEntries(outputs.map((o) => [o.name, a.ev.read(o.name)])); };
  assert.deepEqual(dec(0x33), { RegWrite: 1, ImmSel: 0, ALUSrc: 0, MemWrite: 0, ResultSel: 0, Branch: 0, Jump: 0, ALUOp: 2, TargetSrc: 0 }, 'R: ImmSel xxx -> 0');
  assert.deepEqual(dec(0x23), { RegWrite: 0, ImmSel: 1, ALUSrc: 1, MemWrite: 1, ResultSel: 0, Branch: 0, Jump: 0, ALUOp: 0, TargetSrc: 0 }, 'sw: ResultSel xx -> 0');
  assert.deepEqual(dec(0x03), { RegWrite: 1, ImmSel: 0, ALUSrc: 1, MemWrite: 0, ResultSel: 1, Branch: 0, Jump: 0, ALUOp: 0, TargetSrc: 0 }, 'lw');
  assert.deepEqual(dec(0x6f), { RegWrite: 1, ImmSel: 4, ALUSrc: 0, MemWrite: 0, ResultSel: 2, Branch: 0, Jump: 1, ALUOp: 0, TargetSrc: 0 }, 'jal: ALUSrc x, Branch x, ALUOp xx -> 0');
  assert.deepEqual(dec(0x67), { RegWrite: 1, ImmSel: 0, ALUSrc: 0, MemWrite: 0, ResultSel: 2, Branch: 0, Jump: 1, ALUOp: 0, TargetSrc: 1 }, 'jalr');
  assert.deepEqual(dec(0x37), { RegWrite: 1, ImmSel: 3, ALUSrc: 1, MemWrite: 0, ResultSel: 0, Branch: 0, Jump: 0, ALUOp: 3, TargetSrc: 0 }, 'lui');
  assert.deepEqual(dec(0x17), { RegWrite: 1, ImmSel: 3, ALUSrc: 0, MemWrite: 0, ResultSel: 3, Branch: 0, Jump: 0, ALUOp: 0, TargetSrc: 0 }, 'auipc');
  assert.deepEqual(dec(0x63), { RegWrite: 0, ImmSel: 2, ALUSrc: 0, MemWrite: 0, ResultSel: 0, Branch: 1, Jump: 0, ALUOp: 1, TargetSrc: 0 }, 'branch');
  assert.deepEqual(dec(0x7f), { RegWrite: 0, ImmSel: 0, ALUSrc: 0, MemWrite: 0, ResultSel: 0, Branch: 0, Jump: 0, ALUOp: 0, TargetSrc: 0 }, 'unknown opcode');
  assert.deepEqual(dec(0x73), dec(0x7f), 'ecall decodes to all zeros');
});

test('table decoder, form pattern-rows: the ALU decoder', () => {
  const inputs = [{ name: 'ALUOp', width: 2 }, { name: 'is_rtype', width: 1 }, { name: 'funct3', width: 3 }, { name: 'instr30', width: 1 }];
  const a = alone('table_decoder', { table: 'alu_decoder', form: 'pattern-rows', inputs, outputs: [{ name: 'ALUCtrl', width: 4 }] });
  const dec = (ALUOp, is_rtype, funct3, instr30) => { a.set({ ALUOp, is_rtype, funct3, instr30 }); return a.ev.read('ALUCtrl'); };
  assert.equal(dec(0, 1, 5, 1), 0b0000, 'lw, sw: add whatever the other inputs');
  assert.equal(dec(1, 0, 3, 0), 0b1000, 'branches: subtract');
  assert.equal(dec(2, 0, 0, 1), 0b0000, 'addi: instr30 ignored when is_rtype is 0');
  assert.equal(dec(2, 1, 0, 0), 0b0000, 'add');
  assert.equal(dec(2, 1, 0, 1), 0b1000, 'sub');
  assert.equal(dec(2, 0, 5, 1), 0b1101, 'srai');
  assert.equal(dec(2, 1, 5, 0), 0b0101, 'srl');
  assert.equal(dec(2, 0, 1, 0), 0b0001, 'slli');
  assert.equal(dec(2, 1, 7, 0), 0b0111, 'and');
  assert.equal(dec(3, 1, 3, 1), 0b1111, 'lui: pass');
  assert.equal(dec(2, 0, 4, 0), 0b0100, 'xori row');
});

test('table decoder, form flag-rows: the branch condition (a funct3 of no row gives 0)', () => {
  const inputs = [{ name: 'funct3', width: 3 }, { name: 'zero', width: 1 }, { name: 'lt', width: 1 }, { name: 'ltu', width: 1 }];
  const a = alone('table_decoder', { table: 'branch_cond', form: 'flag-rows', select: 'funct3', inputs, outputs: [{ name: 'BranchTaken', width: 1 }] });
  const dec = (funct3, zero, lt, ltu) => { a.set({ funct3, zero, lt, ltu }); return a.ev.read('BranchTaken'); };
  assert.equal(dec(0, 1, 0, 0), 1, 'beq, zero');
  assert.equal(dec(0, 0, 1, 1), 0, 'beq, not zero');
  assert.equal(dec(1, 0, 0, 0), 1, 'bne');
  assert.equal(dec(1, 1, 0, 0), 0, 'bne');
  assert.equal(dec(4, 0, 1, 0), 1, 'blt');
  assert.equal(dec(5, 0, 1, 0), 0, 'bge, lt');
  assert.equal(dec(5, 0, 0, 1), 1, 'bge, not lt (ltu ignored)');
  assert.equal(dec(6, 0, 0, 1), 1, 'bltu');
  assert.equal(dec(7, 0, 0, 1), 0, 'bgeu');
  assert.equal(dec(7, 0, 1, 0), 1, 'bgeu');
  assert.equal(dec(2, 1, 1, 1), 0, 'funct3 010 is no row');
  assert.equal(dec(3, 1, 1, 1), 0, 'funct3 011 is no row');
});

test('table decoder: with overlapping rows of the same outputs the first match wins (a redundant-row warning); a default of 0; rows that give 0 need no cell', () => {
  const tables = { t: [
    { a: '1x', b: 'xx', y: '11', z: '1' },
    { a: 'x1', b: '0x', y: '11', z: '1' },
    { a: '00', b: 'xx', y: '01', z: '0' },
  ] };
  const inputs = [{ name: 'a', width: 2 }, { name: 'b', width: 2 }];
  const a = alone('table_decoder', { table: 't', form: 'pattern-rows', inputs, outputs: [{ name: 'y', width: 2 }, { name: 'z', width: 1 }] }, tables, ['redundant-row']);
  const dec = (x, b) => { a.set({ a: x, b }); return [a.ev.read('y'), a.ev.read('z')]; };
  assert.deepEqual(dec(0b10, 0b00), [3, 1], 'row 0');
  assert.deepEqual(dec(0b11, 0b00), [3, 1], 'rows 0 and 1 match: row 0 wins');
  assert.deepEqual(dec(0b01, 0b10), [0, 0], 'row 1 does not match (b starts with 1); no row does');
  assert.deepEqual(dec(0b01, 0b01), [3, 1], 'row 1');
  assert.deepEqual(dec(0b00, 0b11), [1, 0], 'row 2'); 
  const off = alone('table_decoder', { table: 't', form: 'pattern-rows', inputs, outputs: [{ name: 'y', width: 2 }] }, { t: [{ a: '11', b: 'xx', y: '00' }] });
  off.set({ a: 3 }); assert.equal(off.ev.read('y'), 0);
  assert.equal(off.cells, 0, 'a table whose every value is the default needs no logic');
});

test('register file: 32 x 32, write on the clock edge, x0 reads 0, two read ports, old value read in the cycle of a write', () => {
  const a = alone('register_file', { words: 32, width: 32 });
  const rf = a.ev.memories.get('u');
  assert.ok(rf, 'the memory is named after the component');
  assert.equal(rf.size, 32);
  a.set({ reset: 0, we: 1, wa: 5, wd: 0x1234, ra1: 5, ra2: 0 });
  assert.deepEqual(got(a.ev, 'rd1', 'rd2'), [0, 0], 'nothing is written before the edge');
  a.ev.clock();
  assert.deepEqual(got(a.ev, 'rd1', 'rd2'), [0x1234, 0]);
  a.set({ wa: 0, wd: 0xffff, ra1: 0, ra2: 5 }); a.ev.clock();
  assert.deepEqual(got(a.ev, 'rd1', 'rd2'), [0, 0x1234], 'a write to x0 is ignored');
  a.set({ we: 0, wa: 5, wd: 99 }); a.ev.clock();
  assert.equal(a.ev.read('rd2'), 0x1234, 'no write without we');
  a.set({ we: 1, wa: 31, wd: 0xcafe, ra1: 31, ra2: 5 }); a.ev.clock();
  assert.deepEqual(got(a.ev, 'rd1', 'rd2'), [0xcafe, 0x1234]);
});

test('instruction memory: asynchronous word read, the word chosen by address bits above bit 1, addresses wrap at the size', () => {
  const a = alone('instruction_memory', { words: 256, width: 32, addrWidth: 32 });
  const m = a.ev.memories.get('u');
  m.set(3, 0xdeadbeef); m.set(255, 0x11111111);
  a.set({ addr: 12 }); assert.equal(a.ev.read('rdata'), 0xdeadbeef);
  a.set({ addr: 15 }); assert.equal(a.ev.read('rdata'), 0xdeadbeef, 'byte offset ignored');
  a.set({ addr: 0x40c }); assert.equal(a.ev.read('rdata'), 0xdeadbeef, 'wraps at 1 KiB');
  a.set({ addr: 0x3fc }); assert.equal(a.ev.read('rdata'), 0x11111111);
  a.set({ addr: 0 }); assert.equal(a.ev.read('rdata'), 0);
});

test('data memory: write of the whole word on the clock edge, asynchronous read always', () => {
  const a = alone('data_memory', { words: 256, width: 32, addrWidth: 32 });
  const m = a.ev.memories.get('u');
  a.set({ reset: 0, addr: 8, wdata: 0xabcdef01, we: 1 });
  assert.equal(a.ev.read('rdata'), 0, 'not before the edge');
  a.ev.clock();
  assert.equal(m.get(2), 0xabcdef01);
  assert.equal(a.ev.read('rdata'), 0xabcdef01);
  a.set({ we: 0, wdata: 5 }); a.ev.clock();
  assert.equal(m.get(2), 0xabcdef01, 'no write without we');
  a.set({ addr: 0x408, we: 1, wdata: 0x77 }); a.ev.clock();
  assert.equal(m.get(2), 0x77, 'address 0x408 wraps to word 2');
});

test('builder: one-bit helpers fold constants and share cells', () => {
  const b = new NetlistBuilder();
  const [x] = b.alloc(1);
  assert.equal(b.and1('0', x), '0');
  assert.equal(b.and1('1', x), x);
  assert.equal(b.or1('1', x), '1');
  assert.equal(b.or1('0', x), x);
  assert.equal(b.not1('0'), '1');
  assert.equal(b.not1(x), b.not1(x));
  assert.equal(Object.keys(b.cells).length, 1, 'one $not for two requests');
  assert.equal(b.equals(['1', '0'], ['1', '0']), '1');
  assert.equal(b.equals(['1', '0'], ['1', '1']), '0');
  assert.equal(b.equals([], []), '1');
});
