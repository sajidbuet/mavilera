// hdl-ds3-library.test.mjs -- DS-3 step 0 (HDL Design Studio roadmap §9.4): the library additions for the multicycle and the
// pipelined processor, each lowered alone and run by the netlist evaluator against expectations that do not come from the
// library: the synchronous clear of a register (priority: reset, clear, enable, d; the rule of src/uarch/pipe.js, where a flush
// beats a stall on IF/ID), the write-first register file (the read of src/uarch/pipe.js: `r === 0 ? 0 : RegWrite_wb && rd_wb === r
// ? result_wb : x[r]`), the unified code-and-data memory (a model of byte, halfword and word writes), the finite-state-machine
// tables (the controller of src/uarch/multi.js, `buildController`, on every state code and every opcode, with and without the
// JALR state of content/data/ch07-jalr.json), the RV32M unit (the instruction-level simulator's own mul, mulh, mulhsu, mulhu, div,
// divu, rem, remu through src/core/iss.js, and an exact BigInt reference), and the validation of the new table forms. The
// comparisons with the emitted SystemVerilog are in hdl-emit-yosys.test.mjs and hdl-emit-icarus-tiny.test.mjs (they take the same
// one-component designs, from hdl-emit-helpers.mjs). Simulation only: nothing here is evidence about hardware or the book's RTL.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { validateDesign } from '../src/hdl/design.js';
import { validate, CELL_TYPES, SEQUENTIAL_TYPES } from '../src/hdl/netlist.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { assemble } from '../src/asm/assembler.js';
import { WordMemory } from '../src/core/memory.js';
import { Hart } from '../src/core/iss.js';
import { buildController } from '../src/uarch/multi.js';
import { buildDecoders } from '../src/uarch/single.js';
import { MC_STATES } from '../src/uarch/signals.js';
import { ch07Images, TABLES, T7, T7_JALR, fsmTables, fsmOutputsParams, fsmNextParams, tinyDesign, xorshift, M_POOL } from './hdl-emit-helpers.mjs';

/** One component alone, lowered and run by the evaluator. `set` pokes inputs (and settles), `edge` makes a clock edge. */
function alone(type, params, tables = {}, label = type) {
  const { design } = tinyDesign(type, params, label, tables);
  assert.deepEqual(validateDesign(design, LIBRARY).filter((p) => p.severity === 'error'), [], `${type} alone is a valid design`);
  const netlist = lower(design, LIBRARY);
  assert.deepEqual(validate(netlist), [], `${type} alone lowers to a valid netlist`);
  const allowed = new Set([...CELL_TYPES, ...SEQUENTIAL_TYPES]);
  const mod = Object.values(netlist.modules)[0];
  for (const c of Object.values(mod.cells)) assert.ok(allowed.has(c.type), `${type}: cell type ${c.type}`);
  const ev = new Evaluator(netlist);
  const set = (o) => { for (const [k, v] of Object.entries(o)) ev.poke(k === 'reset' ? 'reset' : `i_${k}`, v); ev.settle(); };
  const edge = () => ev.clock();
  const read = (n) => ev.read(`o_${n}`);
  return { ev, set, edge, read, design, netlist, cells: mod.cells };
}

// ---- register: synchronous clear ----------------------------------------------------------------------------------------

test('register with a clear: reset, then clear, then enable, then d, for every combination (hand rule; the flush of pipe.js beats a stall)', () => {
  const a = alone('register', { width: 8, resetValue: 0x5a, enable: true, clear: true, clearValue: 0x3c });
  for (const prior of [0x11, 0xee]) {
    for (let combo = 0; combo < 8; combo++) {
      const reset = combo & 1; const clear = (combo >> 1) & 1; const en = (combo >> 2) & 1;
      a.set({ reset: 1, clear: 0, en: 0, d: 0 }); a.edge(); // known state, then q = prior
      a.set({ reset: 0, clear: 0, en: 1, d: prior }); a.edge();
      assert.equal(a.read('q'), prior);
      a.set({ reset, clear, en, d: 0x77 });
      a.edge();
      const want = reset ? 0x5a : clear ? 0x3c : en ? 0x77 : prior;
      assert.equal(a.read('q'), want, `reset ${reset} clear ${clear} en ${en} (q was ${prior.toString(16)})`);
    }
  }
});

test('register with a clear and no enable, a clear value of 0 by default, no reset: the clear still loads', () => {
  let a = alone('register', { width: 4, resetValue: 3, clear: true });
  a.set({ reset: 0, clear: 0, d: 9 }); a.edge(); assert.equal(a.read('q'), 9);
  a.set({ clear: 1, d: 9 }); a.edge(); assert.equal(a.read('q'), 0, 'the clear value is 0 unless given');
  a.set({ reset: 1, clear: 1, d: 9 }); a.edge(); assert.equal(a.read('q'), 3, 'reset beats clear');
  a = alone('register', { width: 4, resetValue: 3, reset: false, enable: true, clear: true, clearValue: 0xf });
  a.set({ reset: 1, clear: 0, en: 1, d: 6 }); a.edge(); assert.equal(a.read('q'), 6, 'a register with reset false ignores the design reset');
  a.set({ clear: 1, en: 0 }); a.edge(); assert.equal(a.read('q'), 0xf, 'clear beats the enable');
});

test('register: a clear adds exactly one multiplexer; the port list gains `clear` only when asked', () => {
  const plain = alone('register', { width: 8 }); const withClear = alone('register', { width: 8, clear: true });
  assert.equal(Object.keys(withClear.cells).length, Object.keys(plain.cells).length + 1);
  assert.deepEqual(LIBRARY.register.ports({ width: 8, enable: true }).map((p) => p.name), ['d', 'en', 'q']);
  assert.deepEqual(LIBRARY.register.ports({ width: 8, enable: true, clear: true }).map((p) => p.name), ['d', 'en', 'clear', 'q']);
});

// ---- register file: write-first -------------------------------------------------------------------------------------------

test('write-first register file: a read of the register written in the same cycle gives wd; x0 reads 0; not written, the old value', () => {
  const a = alone('register_file', { words: 32, width: 32, writeFirst: true });
  a.set({ ra1: 5, ra2: 6, wa: 5, wd: 0xabcd, we: 1 });
  assert.equal(a.read('rd1'), 0xabcd, 'ra1 = wa, we = 1: the new value, before the edge');
  assert.equal(a.read('rd2'), 0, 'another register: its old value');
  a.set({ ra1: 6, ra2: 5, we: 0 });
  assert.equal(a.read('rd2'), 0, 'we = 0: no bypass');
  a.set({ ra1: 5, ra2: 5, we: 1 }); a.edge();
  a.set({ ra1: 5, ra2: 5, wa: 5, wd: 0x1111, we: 1 });
  assert.deepEqual([a.read('rd1'), a.read('rd2')], [0x1111, 0x1111], 'both ports bypass');
  a.edge();
  a.set({ ra1: 5, ra2: 0, wa: 0, wd: 0xdead, we: 1 });
  assert.deepEqual([a.read('rd1'), a.read('rd2')], [0x1111, 0], 'a write to x0 is neither stored nor bypassed; x0 reads 0');
  a.set({ ra1: 0, ra2: 0, wa: 0, wd: 0xdead, we: 1 });
  assert.deepEqual([a.read('rd1'), a.read('rd2')], [0, 0]);
});

test('write-first register file against the read rule of pipe.js on 6,000 random steps (many collisions)', () => {
  for (const [words, width] of [[32, 32], [8, 16]]) {
    const a = alone('register_file', { words, width, writeFirst: true });
    const mask = width === 32 ? 0xffffffff : 2 ** width - 1;
    const x = new Array(words).fill(0);
    const rnd = xorshift(0xc0ffee + words);
    for (let k = 0; k < 3000; k++) {
      const ra1 = rnd() % 4; const ra2 = rnd() % 4; const wa = rnd() % 4; const wd = (rnd() & mask) >>> 0; const we = rnd() % 3 ? 1 : 0;
      a.set({ ra1, ra2, wa, wd, we });
      const read = (r) => (r === 0 ? 0 : we && wa === r ? wd : x[r]); // pipe.js: r === 0 ? 0 : RegWrite_wb && rd_wb === r ? result_wb : this.x[r]
      assert.equal(a.read('rd1'), read(ra1), `step ${k}: rd1 (ra1 ${ra1}, wa ${wa}, we ${we})`);
      assert.equal(a.read('rd2'), read(ra2), `step ${k}: rd2`);
      a.edge();
      if (we && wa !== 0) x[wa] = wd;
    }
  }
});

test('register file without the option stays read-first; the option adds one multiplexer per read port and the write path to the read ports', () => {
  const rf = (writeFirst) => alone('register_file', { words: 8, width: 16, ...(writeFirst ? { writeFirst } : {}) });
  const plain = rf(false); const wf = rf(true);
  plain.set({ ra1: 3, wa: 3, wd: 0x1234, we: 1 });
  assert.equal(plain.read('rd1'), 0, 'read-first: the old contents until the edge');
  assert.equal(Object.keys(wf.cells).length - Object.keys(plain.cells).length, 2 + 2 + 2, 'two $eq, two $and and two $mux');
  assert.deepEqual(LIBRARY.register_file.paths({ words: 8, width: 16 }), [['ra1', 'rd1'], ['ra2', 'rd2']]);
  const paths = LIBRARY.register_file.paths({ words: 8, width: 16, writeFirst: true }).map((p) => p.join('>'));
  for (const w of ['wa', 'wd', 'we']) for (const r of ['rd1', 'rd2']) assert.ok(paths.includes(`${w}>${r}`), `${w}>${r}`);
});

test('a loop through a write-first register file is a combinational loop in the design check (read-first it is not)', () => {
  const mk = (writeFirst) => {
    const nets = [{ name: 'clk', width: 1, input: true }, { name: 'reset', width: 1, input: true }, { name: 'ra', width: 3, input: true }, { name: 'we', width: 1, input: true }, { name: 'd', width: 16 }];
    const rf = { id: 'rf', type: 'register_file', params: { words: 8, width: 16, ...(writeFirst ? { writeFirst: true } : {}) }, connect: { ra1: 'ra', ra2: 'ra', wa: 'ra', wd: 'd', we: 'we', rd1: 'd', rd2: 'u' } };
    return { format: 'mavilera-design/2', hardware: { clock: 'clk', reset: 'reset', tables: {}, nets: [...nets, { name: 'u', width: 16 }], components: [rf] } };
  };
  const loops = (d) => validateDesign(d, LIBRARY).filter((p) => p.code === 'combinational-loop').length;
  assert.equal(loops(mk(false)), 0);
  assert.ok(loops(mk(true)) > 0);
});

// ---- unified memory ------------------------------------------------------------------------------------------------------

test('unified memory: byte, halfword and word writes by the strobe, whole-word reads, no write without we; hand cases', () => {
  const a = alone('unified_memory', { addrWidth: 10, width: 32, words: 16, byteEnable: true });
  const mem = a.ev.memories.get('c');
  mem.set(3, 0x11223344);
  a.set({ addr: 12, we: 0, be: 0xf, wdata: 0xffffffff }); a.edge();
  assert.equal(a.read('rdata'), 0x11223344, 'we = 0: nothing written; read by the word address 12 >> 2 = 3');
  a.set({ addr: 13, we: 1, be: 0b0010, wdata: 0xaabbccdd }); a.edge();
  assert.equal(a.read('rdata'), 0x1122cc44, 'a byte store: only lane 1 (a byte offset is ignored by the memory)');
  a.set({ be: 0b1100, wdata: 0x99887766 }); a.edge();
  assert.equal(a.read('rdata'), 0x9988cc44, 'a halfword store: the upper two lanes');
  a.set({ be: 0b1111, wdata: 0x01020304 }); a.edge();
  assert.equal(a.read('rdata'), 0x01020304, 'a word store');
  a.set({ be: 0b0000, wdata: 0xffffffff }); a.edge();
  assert.equal(a.read('rdata'), 0x01020304, 'an all-zero strobe writes nothing');
  assert.equal(mem.get(3), 0x01020304);
});

test('unified memory against a model (byte lanes, wrap of the word address) on 4,000 random steps; without the strobe a write is a whole word', () => {
  for (const [width, be] of [[32, true], [16, true], [32, false]]) {
    const words = 16;
    const a = alone('unified_memory', { addrWidth: 10, width, words, byteEnable: be });
    const mem = a.ev.memories.get('c');
    const rnd = xorshift(0xfeed + width + (be ? 1 : 0));
    const mask = width === 32 ? 0xffffffff : 2 ** width - 1;
    const model = Array.from({ length: words }, () => (rnd() & mask) >>> 0);
    model.forEach((w, i) => mem.set(i, w));
    const lanes = width / 8;
    for (let k = 0; k < 2000; k++) {
      const addr = rnd() & 0x3ff; const we = rnd() % 4 ? 1 : 0; const wdata = (rnd() & mask) >>> 0; const strobe = rnd() % (2 ** lanes);
      a.set({ addr, we, wdata, ...(be ? { be: strobe } : {}) });
      const idx = (addr >>> 2) % words;
      assert.equal(a.read('rdata'), model[idx], `step ${k}: read at ${addr}`);
      a.edge();
      if (we) {
        let w = model[idx];
        for (let l = 0; l < lanes; l++) if (!be || (strobe >> l) & 1) w = ((w & ~(0xff << (8 * l))) | (wdata & (0xff << (8 * l)))) >>> 0;
        model[idx] = w;
      }
    }
    for (let i = 0; i < words; i++) assert.equal(mem.get(i), model[i], `word ${i} at the end`);
  }
});

test('unified memory: byte, halfword and word stores equal WordMemory (src/core/memory.js, the model memory) on 3,000 random stores of the strobe form sb, sh, sw', () => {
  const a = alone('unified_memory', { addrWidth: 10, width: 32, words: 16, byteEnable: true });
  const mem = a.ev.memories.get('c');
  const model = new WordMemory(16);
  const rnd = xorshift(0x5eed1234);
  for (let i = 0; i < 16; i++) { const w = rnd(); model.words[i] = w; mem.set(i, w); }
  for (let k = 0; k < 3000; k++) {
    const size = [1, 2, 4][rnd() % 3];
    const addr = (rnd() & 0x3ff) & ~(size - 1); // a store is aligned to its size
    const value = rnd() >>> 0; const sh = 8 * (addr & 3);
    const bytes = size === 4 ? 0xf : ((1 << size) - 1) << (addr & 3);
    const lane = size === 4 ? value : ((value & (size === 1 ? 0xff : 0xffff)) << sh) >>> 0; // the datum in its lanes, as the design's store logic would place it
    a.set({ addr, we: 1, be: bytes, wdata: lane });
    a.edge();
    model.write(addr, size, size === 4 ? value : value & (size === 1 ? 0xff : 0xffff));
    for (const w of [addr >>> 2, rnd() % 16]) assert.equal(mem.get(w & 15), model.words[w & 15], `step ${k}: word ${w & 15} after a ${['', 'sb', 'sh', '', 'sw'][size]} at ${addr}`);
  }
  for (let i = 0; i < 16; i++) { a.set({ addr: 4 * i, we: 0, be: 0, wdata: 0 }); assert.equal(a.read('rdata'), model.read(4 * i, 4), `read of word ${i}`); }
});

test('unified memory: code and data in one array: every shipped example and template that assembles for the chapter 7 profile is loaded as WordMemory loads it, and read back word by word', () => {
  const images = ch07Images();
  assert.ok(images.length >= 10 && images.some((p) => p.code && p.data), 'programs with code and data are among them');
  const a = alone('unified_memory', { addrWidth: 10, width: 32, words: 256, byteEnable: false });
  const mem = a.ev.memories.get('c');
  assert.equal(mem.size, 256);
  for (const p of images) {
    p.words.forEach((w, i) => mem.set(i, w));
    for (let i = 0; i < 256; i++) { a.set({ addr: 4 * i, we: 0, wdata: 0 }); assert.equal(a.read('rdata'), p.words[i], `${p.label}: word ${i}`); }
  }
});
// ---- the finite-state-machine tables ---------------------------------------------------------------------------------------

const DEC = buildDecoders(TABLES);
const toBits = (s) => parseInt(s.replace(/x/g, '0'), 2);

for (const [label, t7, jalr] of [['the shipped ch07 tables (no JALR)', T7, false], ['the ch07 tables with the JALR state merged (src/uarch/ch07-jalr.js)', T7_JALR, true]]) {
  const skip = t7 ? false : 'content/data/ch07-jalr.json is not present (a release)';
  test(`next-state table equals buildController(...).next on every state code (0-15) and every opcode (0-127): ${label}`, { skip }, (t) => {
    const tables = fsmTables(t7, { jalr });
    const a = alone('table_decoder', fsmNextParams(), tables, 'fsm_next');
    const ctl = buildController(t7, { jalr });
    let n = 0;
    for (let code = 0; code < 16; code++) {
      for (let op = 0; op < 128; op++) {
        a.set({ state: code, op });
        const state = MC_STATES[code]; // undefined for the unused codes 14 and 15
        const want = ctl.next(state, DEC.main(op).cls);
        assert.equal(MC_STATES[a.read('next')], want, `state ${code} (${state}), opcode ${op} (class ${DEC.main(op).cls}): the table gives ${MC_STATES[a.read('next')]}, buildController ${want}`);
        n++;
      }
    }
    t.diagnostic(`${n} (state, opcode) pairs, ${jalr ? 'with' : 'without'} JALR`);
  });

  test(`next-state table equals buildController(...).next on every (state, class) pair of the tables: ${label}`, { skip }, () => {
    const tables = fsmTables(t7, { jalr });
    const a = alone('table_decoder', fsmNextParams(), tables, 'fsm_next');
    const ctl = buildController(t7, { jalr });
    for (const state of ctl.states) {
      for (const c of [...TABLES.main_decoder.columns, { class: null, op: 0x7f }]) { // and an opcode of no class
        a.set({ state: MC_STATES.indexOf(state), op: c.op });
        assert.equal(MC_STATES[a.read('next')], ctl.next(state, c.class), `${state} on ${c.class}`);
      }
    }
  });

  test(`Moore output table equals buildController(...).outputs on every state, a don't-care is 0, an unused state code gives 0: ${label}`, { skip }, () => {
    const tables = fsmTables(t7, { jalr });
    const a = alone('table_decoder', fsmOutputsParams(t7), tables, 'fsm_outputs');
    const ctl = buildController(t7, { jalr });
    const names = t7.state_outputs.signals;
    for (let code = 0; code < 16; code++) {
      a.set({ state: code });
      const state = MC_STATES[code];
      const want = ctl.outputs(state)?.values ?? Object.fromEntries(names.map((s) => [s, 0]));
      for (const s of names) assert.equal(a.read(s), want[s], `state ${code} (${state}), ${s}`);
    }
    // also straight from the book's strings, not through the model: DECODE has AddrSel x (0) and ResultSel xx (0)
    a.set({ state: MC_STATES.indexOf('DECODE') });
    assert.equal(a.read('AddrSel'), 0); assert.equal(a.read('ResultSel'), 0); assert.equal(a.read('ALUSrcA'), 0b01); assert.equal(a.read('ALUSrcB'), 0b10);
  });
}

test('the tables of both forms are data of the design: another transition gives another next state (nothing is read from the model)', () => {
  const tables = fsmTables(T7);
  tables.fsm_next.transitions.find((r) => r.from === 'EXECWB').to = 'DECODE';
  const a = alone('table_decoder', fsmNextParams(), tables, 'fsm_next');
  a.set({ state: MC_STATES.indexOf('EXECWB'), op: 51 });
  assert.equal(MC_STATES[a.read('next')], 'DECODE');
  tables.fsm_next.default = 'MEMWR';
  const b = alone('table_decoder', fsmNextParams(), tables, 'fsm_next');
  b.set({ state: 15, op: 0 });
  assert.equal(MC_STATES[b.read('next')], 'MEMWR', 'the default state, for a state of no row');
});

// ---- RV32M unit ----------------------------------------------------------------------------------------------------------

const M_NAMES = ['mul', 'mulh', 'mulhsu', 'mulhu', 'div', 'divu', 'rem', 'remu'];

/** The instruction-level simulator's result of `mnemonic x3, x1, x2` (profile iss) for each pair, one hart per mnemonic. */
function issResults(pairs) {
  const out = [];
  for (const [op, mn] of M_NAMES.entries()) {
    const prog = assemble([{ name: 'm.s', text: `${mn} x3, x1, x2\nhalt: jal x0, halt\n` }], { profile: 'iss' });
    assert.ok(prog.ok && prog.profileErrors.length === 0, mn);
    const h = new Hart(prog, { profile: 'iss' });
    for (const [a, b] of pairs) { h.x[1] = a; h.x[2] = b; h.pc = prog.entry; h.stepFast(); out.push({ op, a, b, y: h.x[3] >>> 0 }); }
  }
  return out;
}

test('RV32M unit (32 bits) equals the instruction-level simulator for every pair of corner operands and 3,000 random pairs, all eight operations', () => {
  const a = alone('muldiv', { width: 32 });
  const rnd = xorshift(0xabcdef01);
  const pairs = [];
  for (const x of M_POOL) for (const y of M_POOL) pairs.push([x, y]);
  for (let k = 0; k < 3000; k++) pairs.push([rnd(), rnd() >>> (rnd() % 32)]);
  const bad = [];
  for (const { op, a: x, b: y, y: want } of issResults(pairs)) {
    a.set({ a: x, b: y, op });
    if (a.read('y') !== want) bad.push(`${M_NAMES[op]}(${x.toString(16)}, ${y.toString(16)}): unit ${a.read('y').toString(16)}, simulator ${want.toString(16)}`);
  }
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} differ`);
});

test('RV32M unit: the results of the specification by hand (division by zero, signed overflow, the corners)', () => {
  const a = alone('muldiv', { width: 32 });
  const run = (mn, x, y) => { a.set({ a: x, b: y, op: M_NAMES.indexOf(mn) }); return a.read('y'); };
  const MIN = 0x80000000; const ONES = 0xffffffff;
  assert.equal(run('div', 5, 0), ONES, 'x / 0 = -1'); assert.equal(run('divu', 5, 0), ONES, 'x /u 0 = 2^32 - 1');
  assert.equal(run('rem', 5, 0), 5, 'x % 0 = x'); assert.equal(run('remu', 0xfffffff0, 0), 0xfffffff0);
  assert.equal(run('div', 0, 0), ONES); assert.equal(run('rem', 0, 0), 0);
  assert.equal(run('div', MIN, ONES), MIN, '-2^31 / -1 = -2^31'); assert.equal(run('rem', MIN, ONES), 0, '-2^31 % -1 = 0');
  assert.equal(run('divu', MIN, ONES), 0, 'the same bits unsigned: 2^31 / (2^32 - 1) = 0'); assert.equal(run('remu', MIN, ONES), MIN);
  assert.equal(run('div', 0xfffffff9, 2), 0xfffffffd, '-7 / 2 = -3 (rounds towards zero)'); assert.equal(run('rem', 0xfffffff9, 2), 0xffffffff, '-7 % 2 = -1 (sign of the dividend)');
  assert.equal(run('rem', 7, 0xfffffffe), 1, '7 % -2 = 1');
  assert.equal(run('mul', ONES, ONES), 1, '(-1)(-1) low word'); assert.equal(run('mulh', ONES, ONES), 0, 'high word of 1');
  assert.equal(run('mulh', MIN, MIN), 0x40000000, '(-2^31)^2 = 2^62'); assert.equal(run('mulhu', ONES, ONES), 0xfffffffe, '(2^32-1)^2 high word');
  assert.equal(run('mulhsu', ONES, ONES), ONES, '(-1)(2^32-1) = -(2^32-1), high word -1'); assert.equal(run('mulhsu', MIN, ONES), MIN, '(-2^31)(2^32-1) = -2^63 + 2^31, high word -2^31');
  assert.equal(run('mul', 0x10000, 0x10000), 0, 'the low word wraps'); assert.equal(run('mulhu', 0x10000, 0x10000), 1);
});

test('RV32M unit: every operand pair of a 4-bit unit against an exact BigInt reference (all eight operations, the corners included)', () => {
  const w = 4;
  const a = alone('muldiv', { width: w });
  const sg = (v) => BigInt(v >= 8 ? v - 16 : v);
  const cut = (v) => Number(BigInt.asUintN(w, v));
  for (let op = 0; op < 8; op++) for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) {
    const X = BigInt(x); const Y = BigInt(y);
    let want;
    switch (op) {
      case 0: want = cut(X * Y); break;
      case 1: want = cut((sg(x) * sg(y)) >> 4n); break;
      case 2: want = cut((sg(x) * Y) >> 4n); break;
      case 3: want = cut((X * Y) >> 4n); break;
      case 4: want = y === 0 ? 15 : x === 8 && y === 15 ? 8 : cut(sg(x) / sg(y)); break;
      case 5: want = y === 0 ? 15 : cut(X / Y); break;
      case 6: want = y === 0 ? x : x === 8 && y === 15 ? 0 : cut(sg(x) % sg(y)); break;
      default: want = y === 0 ? x : cut(X % Y);
    }
    a.set({ a: x, b: y, op });
    assert.equal(a.read('y'), want, `${M_NAMES[op]}(${x}, ${y})`);
  }
});

test('RV32M unit lowers to $mul, $div and $mod cells and multiplexers only; division by zero and overflow are picked by multiplexers', () => {
  const a = alone('muldiv', { width: 32 });
  const types = new Map();
  for (const c of Object.values(a.cells)) types.set(c.type, (types.get(c.type) ?? 0) + 1);
  assert.equal(types.get('$mul'), 1, 'one 64-bit multiplier'); assert.equal(types.get('$div'), 2); assert.equal(types.get('$mod'), 2);
  assert.ok(!types.has('$divfloor') && !types.has('$modfloor') && !types.has('$dff') && !types.has('$mem_v2'));
  const mul = Object.values(a.cells).find((c) => c.type === '$mul');
  assert.deepEqual([mul.parameters.A_WIDTH, mul.parameters.B_WIDTH, mul.parameters.Y_WIDTH, mul.parameters.A_SIGNED, mul.parameters.B_SIGNED], [64, 64, 64, 0, 0]);
  assert.deepEqual(LIBRARY.muldiv.ports({ width: 32 }).map((p) => `${p.name}:${p.width}`), ['a:32', 'b:32', 'op:3', 'y:32']);
  assert.ok(LIBRARY.muldiv.check({ width: 1 }).length > 0 && LIBRARY.muldiv.check({ width: 32 }).length === 0);
});

// ---- the multiplier (DS-3b step 6b-2): the four multiplying operations of the RV32M unit, 2-bit op, no division ----------------------------------------

test('multiplier (32 bits) equals the instruction-level simulator for every pair of corner operands and 3,000 random pairs, mul, mulh, mulhsu and mulhu', () => {
  const a = alone('multiplier', { width: 32 });
  const rnd = xorshift(0xfeed1234);
  const pairs = [];
  for (const x of M_POOL) for (const y of M_POOL) pairs.push([x, y]);
  for (let k = 0; k < 3000; k++) pairs.push([rnd(), rnd() >>> (rnd() % 32)]);
  const bad = [];
  for (const { op, a: x, b: y, y: want } of issResults(pairs).filter((r) => r.op < 4)) {
    a.set({ a: x, b: y, op });
    if (a.read('y') !== want) bad.push(`${M_NAMES[op]}(${x.toString(16)}, ${y.toString(16)}): unit ${a.read('y').toString(16)}, simulator ${want.toString(16)}`);
  }
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} differ`);
  // and the same as the combined unit's multiplying operations
  const m = alone('muldiv', { width: 32 });
  for (const [x, y] of pairs.slice(0, 600)) for (let op = 0; op < 4; op++) { a.set({ a: x, b: y, op }); m.set({ a: x, b: y, op }); assert.equal(a.read('y'), m.read('y'), `${M_NAMES[op]}(${x.toString(16)}, ${y.toString(16)})`); }
});

test('multiplier: every operand pair of a 4-bit unit against an exact BigInt reference (the four operations)', () => {
  const w = 4;
  const a = alone('multiplier', { width: w });
  const sg = (v) => BigInt(v >= 8 ? v - 16 : v);
  const cut = (v) => Number(BigInt.asUintN(w, v));
  for (let op = 0; op < 4; op++) for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) {
    const want = [cut(BigInt(x) * BigInt(y)), cut((sg(x) * sg(y)) >> 4n), cut((sg(x) * BigInt(y)) >> 4n), cut((BigInt(x) * BigInt(y)) >> 4n)][op];
    a.set({ a: x, b: y, op });
    assert.equal(a.read('y'), want, `${M_NAMES[op]}(${x}, ${y})`);
  }
});

test('multiplier lowers to one $mul and multiplexers only (no $div, no $mod, no flip-flop), has the ports a, b, op (2 bits) and y, and refuses a width below 2', () => {
  const a = alone('multiplier', { width: 32 });
  const types = new Map();
  for (const c of Object.values(a.cells)) types.set(c.type, (types.get(c.type) ?? 0) + 1);
  assert.equal(types.get('$mul'), 1);
  assert.ok(!types.has('$div') && !types.has('$mod') && !types.has('$divfloor') && !types.has('$modfloor') && !types.has('$dff') && !types.has('$mem_v2'));
  assert.deepEqual(LIBRARY.multiplier.ports({ width: 32 }).map((p) => `${p.name}:${p.width}`), ['a:32', 'b:32', 'op:2', 'y:32']);
  assert.ok(LIBRARY.multiplier.check({ width: 1 }).length > 0 && LIBRARY.multiplier.check({ width: 32 }).length === 0);
});

// ---- validation of the new table forms -----------------------------------------------------------------------------------------

const edited = (fn) => { const tables = fsmTables(T7); fn(tables); return tables; };
const problems = (tables, which) => {
  const { design } = tinyDesign('table_decoder', which === 'out' ? fsmOutputsParams() : fsmNextParams(), 'v', tables);
  return validateDesign(design, LIBRARY);
};
const codes = (ps) => ps.map((p) => p.code).sort();
const at = (ps, code) => ps.filter((p) => p.code === code);

test('valid tables of both forms (the shipped ones, and with JALR) have no problem', () => {
  assert.deepEqual(problems(fsmTables(T7), 'out'), []);
  assert.deepEqual(problems(fsmTables(T7), 'next'), []);
  if (T7_JALR) { assert.deepEqual(problems(fsmTables(T7_JALR, { jalr: true }), 'next'), []); assert.deepEqual(problems(fsmTables(T7_JALR, { jalr: true }), 'out'), []); }
});

test('Moore table: duplicate state, duplicate code, a code that does not fit the state width, a bad code', () => {
  let ps = problems(edited((t) => { t.fsm_outputs.columns[3].state = 'FETCH'; }), 'out');
  assert.deepEqual(at(ps, 'table-duplicate-state').map((p) => [p.column, p.otherColumn, p.field]), [[3, 0, 'state']]);
  ps = problems(edited((t) => { t.fsm_outputs.columns[3].code = 0; }), 'out');
  assert.deepEqual(at(ps, 'table-duplicate-code').map((p) => [p.column, p.otherColumn, p.field]), [[3, 0, 'code']]);
  ps = problems(edited((t) => { t.fsm_outputs.columns[3].code = 16; }), 'out');
  assert.deepEqual(at(ps, 'table-width').map((p) => [p.column, p.field]), [[3, 'code']]);
  ps = problems(edited((t) => { t.fsm_outputs.columns[3].code = 'three'; }), 'out');
  assert.deepEqual(at(ps, 'table-bad-code').map((p) => [p.column, p.field]), [[3, 'code']]);
  assert.ok(ps.every((p) => p.severity === 'error' && p.table === 'fsm_outputs' && p.component === 'c' && p.message.includes('table fsm_outputs')));
});

test('Moore table: a missing state name, a missing, mis-sized or mis-written output value', () => {
  let ps = problems(edited((t) => { delete t.fsm_outputs.columns[2].state; }), 'out');
  assert.deepEqual(at(ps, 'table-missing-value').map((p) => [p.column, p.field]), [[2, 'state']]);
  ps = problems(edited((t) => { delete t.fsm_outputs.columns[2].values.ALUOp; }), 'out');
  assert.deepEqual(at(ps, 'table-missing-value').map((p) => [p.column, p.field]), [[2, 'ALUOp']]);
  ps = problems(edited((t) => { t.fsm_outputs.columns[2].values.ALUOp = '1'; }), 'out');
  assert.deepEqual(at(ps, 'table-width').map((p) => [p.column, p.field]), [[2, 'ALUOp']]);
  ps = problems(edited((t) => { t.fsm_outputs.columns[2].values.ALUOp = '2x'; }), 'out');
  assert.deepEqual(at(ps, 'table-bad-char').map((p) => [p.column, p.field]), [[2, 'ALUOp']]);
});

test('next-state table: unknown state in from, to and default; unknown class; duplicate class name and opcode; a wrong `on`; a state code too wide for the output', () => {
  const first = (t, from) => t.fsm_next.transitions.findIndex((r) => r.from === from);
  let ps = problems(edited((t) => { t.fsm_next.transitions[first(t, 'ADDR')].from = 'NOWHERE'; }), 'next');
  assert.deepEqual(at(ps, 'table-unknown-state').map((p) => [p.row, p.field]), [[first(fsmTables(T7), 'ADDR'), 'from']]);
  ps = problems(edited((t) => { t.fsm_next.transitions[2].to = 'NOWHERE'; }), 'next');
  assert.deepEqual(at(ps, 'table-unknown-state').map((p) => [p.row, p.field]), [[2, 'to']]);
  ps = problems(edited((t) => { t.fsm_next.default = 'NOWHERE'; }), 'next');
  assert.deepEqual(at(ps, 'table-unknown-state').map((p) => [p.row, p.field]), [[undefined, 'default']]);
  ps = problems(edited((t) => { t.fsm_next.transitions[1].on = ['lw', 'swx']; }), 'next');
  assert.deepEqual(at(ps, 'table-unknown-class').map((p) => [p.row, p.field]), [[1, 'on']]);
  ps = problems(edited((t) => { t.fsm_next.classes[1].class = t.fsm_next.classes[0].class; }), 'next');
  assert.deepEqual(at(ps, 'table-duplicate-class').map((p) => [p.row, p.otherRow]), [[1, 0]]);
  ps = problems(edited((t) => { t.fsm_next.classes[1].op = t.fsm_next.classes[0].op; }), 'next');
  assert.deepEqual(at(ps, 'table-duplicate-opcode').map((p) => [p.row, p.otherRow]), [[1, 0]]);
  ps = problems(edited((t) => { t.fsm_next.classes[1].op = 128; }), 'next');
  assert.deepEqual(at(ps, 'table-width').map((p) => [p.row, p.field]), [[1, 'op']]);
  ps = problems(edited((t) => { t.fsm_next.transitions[2].on = 'sometimes'; }), 'next');
  assert.deepEqual(at(ps, 'table-bad-expression').map((p) => [p.row, p.field]), [[2, 'on']]);
  const last = fsmTables(T7).fsm_outputs.columns.length - 1; // AUIPC, renamed FAR for this test
  ps = problems(edited((t) => { t.fsm_outputs.columns[last].code = 15; t.fsm_outputs.columns[last].state = 'FAR'; t.fsm_next.transitions.push({ from: 'FETCH', to: 'FAR', on: ['lw'] }); }), 'next');
  assert.deepEqual(at(ps, 'table-width'), [], 'code 15 fits 4 bits');
  const wide = problems(edited((t) => { t.fsm_outputs.columns[last].code = 16; t.fsm_outputs.columns[last].state = 'FAR'; t.fsm_next.transitions.push({ from: 'FAR', to: 'FETCH', on: null }); }), 'next');
  assert.equal(at(wide, 'table-width').length, 1, 'the state FAR, code 16, does not fit the 4-bit state input of the next-state decoder');
});

test('next-state table: rows that take the same class from one state conflict (or are redundant), a catch-all after listed rows is not a problem', () => {
  const withRow = (row) => edited((t) => { t.fsm_next.transitions.push(row); });
  const n = fsmTables(T7).fsm_next.transitions.length;
  let ps = problems(withRow({ from: 'DECODE', to: 'EXEC_R', on: ['R'] }), 'next'); // DECODE on R already goes to EXEC_R
  assert.deepEqual(ps.map((p) => [p.code, p.severity, p.row]), [['redundant-row', 'warning', n]]);
  ps = problems(withRow({ from: 'DECODE', to: 'EXEC_I', on: ['R'] }), 'next');
  assert.deepEqual(ps.map((p) => [p.code, p.severity, p.row]), [['conflicting-rows', 'error', n]]);
  assert.equal(ps[0].otherRow, fsmTables(T7).fsm_next.transitions.findIndex((r) => r.from === 'DECODE' && r.on?.[0] === 'R'));
  ps = problems(withRow({ from: 'FETCH', to: 'ADDR', on: ['lw'] }), 'next'); // FETCH always goes to DECODE: a later listed row is shadowed
  assert.deepEqual(ps.map((p) => [p.code, p.row]), [['conflicting-rows', n]]);
  ps = problems(withRow({ from: 'ADDR', to: 'FETCH', on: null }), 'next'); // a catch-all after the listed lw and sw rows of ADDR
  assert.deepEqual(ps, []);
  ps = problems(withRow({ from: 'ADDR', to: 'FETCH', on: 'other' }), 'next'); // ADDR has no catch-all: an "other" row is fine
  assert.deepEqual(ps, []);
  ps = problems(withRow({ from: 'FETCH', to: 'FETCH', on: 'other' }), 'next'); // FETCH has a null row, which takes every opcode first
  assert.deepEqual(ps.map((p) => [p.code, p.severity]), [['conflicting-rows', 'error']]);
  ps = problems(withRow({ from: 'DECODE', to: 'FETCH', on: 'other' }), 'next'); // a second "other" row from DECODE (the same state, FETCH)
  assert.deepEqual(ps.map((p) => [p.code, p.severity]), [['redundant-row', 'warning']]);
});

test('the parameters of the new forms: states must name a state-columns table; two inputs and one output; the tables must have their shape', () => {
  const bad = (params, tables) => {
    const { design } = tinyDesign('table_decoder', params, 'v', tables);
    for (const [k, v] of Object.entries(design.hardware.tables)) if (v === undefined) delete design.hardware.tables[k]; // a key the design does not have
    return validateDesign(design, LIBRARY).filter((p) => p.severity === 'error');
  };
  const t = fsmTables(T7);
  assert.ok(bad({ ...fsmNextParams(), states: 'missing' }, t).some((p) => p.code === 'unknown-table'));
  assert.ok(bad({ ...fsmNextParams(), states: 'fsm_next' }, t).some((p) => p.code === 'bad-param' && /state-columns/.test(p.message)));
  assert.ok(bad({ ...fsmNextParams(), inputs: [{ name: 'state', width: 4 }] }, t).some((p) => p.code === 'bad-param'));
  assert.ok(bad({ ...fsmNextParams(), outputs: [] }, t).some((p) => p.code === 'bad-param'));
  assert.ok(bad(fsmNextParams(), { ...t, fsm_next: { transitions: [] } }).some((p) => p.code === 'bad-param'));
  assert.ok(bad({ ...fsmOutputsParams(), inputs: [{ name: 'state', width: 4 }, { name: 'x', width: 1 }] }, t).some((p) => p.code === 'bad-param'));
  assert.ok(bad({ ...fsmOutputsParams(), form: 'next-state' }, t).some((p) => p.code === 'bad-param'));
  assert.ok(bad({ ...fsmOutputsParams(), form: 'nonsense' }, t).some((p) => p.code === 'bad-param' && /state-columns or next-state/.test(p.message)));
  assert.deepEqual(codes(problems(fsmTables(T7), 'next')), []);
});

test('a table of the new forms with an error is refused by lower, like any other table', () => {
  const { design } = tinyDesign('table_decoder', fsmNextParams(), 'v', edited((t) => { t.fsm_next.default = 'NOWHERE'; }));
  assert.throws(() => lower(design, LIBRARY), /cannot be lowered/);
});
