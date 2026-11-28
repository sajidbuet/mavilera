// hdl-emit-helpers.mjs -- shared by test/hdl-emit-*.test.mjs (HDL Design Studio roadmap §9.2 step 3): the Chapter 6 design and
// tables, the programs that test/hdl-lower-single.test.mjs uses (shipped examples and templates that assemble under ch06, ext
// excluded, and the book's Chapter 6 programs when the book repository is present), the model's cycle count of a program, a
// word image of a program for the instruction and data memory, one-component designs for every component type, and the search
// for native tools (Yosys, Icarus Verilog). It holds no test. Nothing from the book's RTL is read here.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { assemble } from '../src/asm/assembler.js';
import { SingleCycle } from '../src/uarch/single.js';
import { WordMemory } from '../src/core/memory.js';
import { LIBRARY } from '../src/hdl/library.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { migrateDesign, DESIGN_FORMAT } from '../src/hdl/design.js';
import { PROFILES } from '../src/core/profiles.js';
import { OPCODE } from '../src/isa/encoding.js';
import { STATE_CODE } from '../src/uarch/multi.js';
import { withJalr } from '../src/uarch/ch07-jalr.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const BOOK = process.env.MES_BOOK ?? join(ROOT, '..', 'book-MES');
export const PROGS = join(BOOK, 'code', 'chapter06', 'programs');
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
export const TABLES = json('content', 'data', 'ch06-tables.json');
/** The shipped design file, form 1 (it names its tables file), and its form-2 migration (the tables inline, the isa of ch06). */
export const RAW_DESIGN = json('content', 'designs', 'riscv-single.json');
export const DESIGN = migrateDesign(RAW_DESIGN, TABLES, { isa: PROFILES.ch06.isa });
export const RV_OPCODES = Object.values(OPCODE);
/** A form-2 copy of a design with other tables (a test's own, or an edited copy of the book's). */
export const withTables = (design, tables) => { const d = JSON.parse(JSON.stringify(design)); d.hardware.tables = tables; return d; };
export const CAP = 20000; // the cap of test/hdl-lower-single.test.mjs

/** Programs as test/hdl-lower-single.test.mjs finds them: [{label, prog, chapter6}] */
export function programs() {
  const out = [];
  for (const dir of ['examples', 'templates']) {
    for (const e of json('content', dir, 'index.json')[dir]) {
      if ((e.lang ?? 'asm') !== 'asm' || e.subset === 'ext') continue;
      const text = readFileSync(join(ROOT, 'content', dir, e.file), 'utf8');
      const prog = assemble([{ name: e.file, text }], { profile: 'ch06' });
      if (prog.ok && prog.profileErrors.length === 0) out.push({ label: `${dir}/${e.file}`, prog, chapter6: dir === 'examples' && e.profile === 'ch06' });
    }
  }
  if (existsSync(PROGS)) {
    for (const name of readdirSync(PROGS).filter((p) => p !== 'ext' && existsSync(join(PROGS, p, 'prog.s')))) {
      const file = join(PROGS, name, 'prog.s');
      out.push({ label: `book:chapter06/${name}`, prog: assemble([{ name: file, text: readFileSync(file, 'utf8') }], { profile: 'ch06' }), chapter6: true });
    }
  }
  return out;
}

/** The number of cycles the model runs (reset release to its stop, the stopping cycle included; at most CAP) and how it ended. */
export function modelRun(prog) {
  const model = new SingleCycle(TABLES, {});
  model.load(prog);
  let cycles = 0; let end = 'cap';
  for (; cycles < CAP; cycles++) {
    model.evaluate();
    const r = model.step();
    if (r !== 'step') { end = r; cycles++; break; }
  }
  return { cycles, end };
}

/** The words of the instruction and the data memory (`words` each) for a program, as test/hdl-lower-single.test.mjs loads them. */
export function memoryImage(prog, words = 256) {
  const image = {};
  for (const [name, exec] of [['imem', true], ['dm', false]]) {
    const wm = new WordMemory(words);
    for (const seg of prog.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
    image[name] = Array.from({ length: words }, (_, i) => wm.words[i] >>> 0);
  }
  return image;
}

/**
 * Lock-step of a Yosys `write_json` netlist of the emitted Chapter 6 design (top `top`) against the lowered netlist
 * (`lowered`) on one program: memories loaded alike, reset, then every net of the design compared in every cycle the model
 * runs. Throws at the first difference; returns the number of cycles compared. (DS-5: shared by test/hdl-yosys-wasm.test.mjs
 * and tools/yosys-wasm/browser-gate.mjs.)
 */
export function lockstepCh06(yosysJson, top, prog, lowered) {
  const memoryOf = (ev, re) => {
    const hits = [...ev.memories.entries()].filter(([name]) => re.test(name));
    if (hits.length !== 1) throw new Error(`exactly one memory should match ${re}: ${hits.length}`);
    return hits[0][1];
  };
  const nets = DESIGN.hardware.nets.map((n) => n.name);
  const { cycles } = modelRun(prog);
  const evY = new Evaluator(yosysJson, top); const evL = new Evaluator(lowered);
  const image = memoryImage(prog);
  for (const [y, l, words] of [[memoryOf(evY, /imem/), evL.memories.get('imem'), image.imem], [memoryOf(evY, /dm/), evL.memories.get('dm'), image.dm]]) {
    for (let i = 0; i < words.length; i++) { y.set(i, words[i]); l.set(i, words[i]); }
  }
  for (const ev of [evY, evL]) { ev.poke('reset', 1); ev.poke('clk', 0); ev.settle(); ev.clock(); ev.clock(); ev.poke('reset', 0); ev.settle(); }
  for (let c = 0; c < cycles; c++) {
    for (const n of nets) if (evY.read(n) !== evL.read(n)) throw new Error(`cycle ${c}: net ${n}: ${evY.read(n)} vs ${evL.read(n)}`);
    evY.clock(); evL.clock();
  }
  return cycles;
}

/** A tool on PATH, else in the OSS CAD Suite under %LOCALAPPDATA%; {exe, env} or null. */
export function findTool(name) {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const works = (exe, e) => { try { return spawnSync(exe, ['-V'], { env: e, encoding: 'utf8' }).status === 0; } catch { return false; } };
  if (works(name, env)) return { exe: name, env };
  const suite = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs', 'oss-cad-suite') : null;
  const exe = suite ? join(suite, 'bin', `${name}.exe`) : null;
  if (exe && existsSync(exe)) {
    const e = { ...env, [pathKey]: [join(suite, 'bin'), join(suite, 'lib'), env[pathKey] ?? ''].join(delimiter) };
    if (works(exe, e)) return { exe, env: e };
  }
  return null;
}

/**
 * A design of one component of `type` with `params`: every input port a module input net `i_<port>`, every output port a net
 * `o_<port>`, plus the design clock `clk` and reset `reset`. The component id is `c`.
 */
export function tinyDesign(type, params, label = type, extraTables = {}, vectors = null) {
  const def = LIBRARY[type];
  const ports = def.ports(params);
  const nets = [{ name: 'clk', width: 1, input: true }, { name: 'reset', width: 1, input: true }];
  const connect = {};
  for (const p of ports) {
    nets.push({ name: `${p.dir === 'in' ? 'i' : 'o'}_${p.name}`, width: p.width, ...(p.dir === 'in' ? { input: true } : {}) });
    connect[p.name] = `${p.dir === 'in' ? 'i' : 'o'}_${p.name}`;
  }
  const source = { ...TABLES, ...extraTables };
  return {
    label,
    ...(vectors ? { vectors } : {}),
    design: { format: DESIGN_FORMAT, hardware: { name: `tiny_${label.replace(/[^A-Za-z0-9]/g, '_')}`, clock: 'clk', reset: 'reset', tables: Object.fromEntries((def.tables?.(params) ?? []).map((k) => [k, source[k]])), nets, components: [{ id: 'c', type, params, connect }] } },
  };
}

// ---- DS-3 step 0: the multicycle processor's tables as inline design tables, and the M-unit operands -------------------------

export const T7 = json('content', 'data', 'ch07-tables.json');
/** The shipped ch07 tables with the JALR state merged back (src/uarch/ch07-jalr.js); null where ch07-jalr.json is absent (a release). */
export const T7_JALR = existsSync(join(ROOT, 'content', 'data', 'ch07-jalr.json')) ? withJalr(null, T7, json('content', 'data', 'ch07-jalr.json')).t7 : null;

/**
 * The Moore output table and the next-state table of the multicycle controller as design tables {fsm_outputs, fsm_next}, from the
 * chapter 7 tables `t7` (with or without the JALR state, as buildController's `jalr` option): one column per state, with its
 * code (the index of MC_STATES, the model's `state` signal), the signal values as written (a don't-care x), and the transitions as
 * written, filtered as buildController filters them; the classes are the (class, opcode) pairs of the Chapter 6 main decoder.
 */
export function fsmTables(t7, { jalr = false } = {}) {
  const cols = t7.state_outputs.columns.filter((c) => jalr || !c.answer);
  const names = new Set(cols.map((c) => c.state));
  const rules = t7.transitions.filter((r) => names.has(r.from) && names.has(r.to) && (jalr || !r.source.startsWith('exr:mc-jalr')));
  return {
    fsm_outputs: { columns: cols.map((c) => ({ state: c.state, code: STATE_CODE[c.state], values: { ...c.values } })) },
    fsm_next: {
      classes: TABLES.main_decoder.columns.map((c) => ({ class: c.class, op: c.op })),
      transitions: rules.map((r) => ({ from: r.from, to: r.to, on: r.on })),
      default: 'FETCH',
    },
  };
}
export const FSM_OUTPUT_PORTS = (t7 = T7) => t7.state_outputs.signals.map((name) => ({ name, width: t7.state_outputs.columns[0].values[name].length }));
export const fsmOutputsParams = (t7 = T7) => ({ form: 'state-columns', table: 'fsm_outputs', inputs: [{ name: 'state', width: 4 }], outputs: FSM_OUTPUT_PORTS(t7) });
export const fsmNextParams = () => ({ form: 'next-state', table: 'fsm_next', states: 'fsm_outputs', inputs: [{ name: 'state', width: 4 }, { name: 'op', width: 7 }], outputs: [{ name: 'next', width: 4 }] });

/** Input vectors for a register file: the three register numbers drawn from 0..3 so that a read of the register being written (and of x0) is frequent. */
export function rfVectors(rnd, width, n = 600) {
  const mask = width >= 32 ? 0xffffffff : 2 ** width - 1;
  return Array.from({ length: n }, () => ({ i_ra1: rnd() % 4, i_ra2: rnd() % 4, i_wa: rnd() % 4, i_wd: (rnd() & mask) >>> 0, i_we: rnd() % 3 === 0 ? 0 : 1 }));
}

/**
 * The shipped examples and templates that assemble for the chapter 7 profile (code and data in one memory), each as the 256-word
 * image that the multicycle model's memory holds after load (WordMemory, every segment): [{label, words, code, data}] where `data`
 * says whether there is a data segment.
 */
export function ch07Images() {
  const out = [];
  for (const dir of ['examples', 'templates']) {
    for (const e of json('content', dir, 'index.json')[dir]) {
      if ((e.lang ?? 'asm') !== 'asm') continue;
      const prog = assemble([{ name: e.file, text: readFileSync(join(ROOT, 'content', dir, e.file), 'utf8') }], { profile: 'ch07' });
      if (!prog.ok || prog.profileErrors.length) continue;
      const wm = new WordMemory(256);
      for (const seg of prog.segments) wm.loadBytes(seg.address, seg.bytes);
      out.push({ label: `${dir}/${e.file}`, words: Array.from(wm.words), code: prog.segments.some((s) => s.executable), data: prog.segments.some((s) => !s.executable) });
    }
  }
  return out;
}
/** Operands that make the M unit's corner cases: 0, 1, -1, the extremes, small values and two bit patterns, for width 32. */
export const M_POOL = [0, 1, 2, 3, 7, 0x7fffffff, 0x80000000, 0x80000001, 0xffffffff, 0xfffffffe, 0x55555555, 0xaaaaaaaa, 0x12345678, 0xdeadbeef, 0x0000ffff, 0xffff0000];
/** Input vectors for a one-component M unit: every pair of the pool with every operation, then `random` random ones. */
export function mVectors(rnd, random = 400) {
  const v = [];
  for (const a of M_POOL) for (const b of M_POOL) for (let op = 0; op < 8; op++) v.push({ i_a: a, i_b: b, i_op: op });
  for (let k = 0; k < random; k++) v.push({ i_a: rnd(), i_b: rnd() >>> (rnd() % 32), i_op: rnd() % 8 });
  return v;
}

/** Input vectors for a one-component multiplier (DS-3b step 6b-2): every pair of the pool with each of the four operations, then `random` random ones. */
export function multiplierVectors(rnd, random = 300) {
  const v = [];
  for (const a of M_POOL) for (const b of M_POOL) for (let op = 0; op < 4; op++) v.push({ i_a: a, i_b: b, i_op: op });
  for (let k = 0; k < random; k++) v.push({ i_a: rnd(), i_b: rnd() >>> (rnd() % 32), i_op: rnd() % 4 });
  return v;
}

/**
 * DS-3b step 1: data words for the byte-lane components (store_align, load_extend): the sign boundaries of a byte, a halfword and
 * a word, all zeros, all ones, a pattern whose four bytes differ, bytes with the top bit set, and 8 random words.
 */
export const LANE_POOL = (() => {
  const rnd = xorshift(0x3b3b3b3b);
  return [0, 1, 0x7f, 0x80, 0xff, 0x7fff, 0x8000, 0xffff, 0x7fffffff, 0x80000000, 0xffffffff, 0x12345678, 0x87654321, 0xdeadbeef, 0x80808080, 0x00ff00ff,
    ...Array.from({ length: 8 }, () => rnd())];
})();
/** Every datum x offset x size x enable of store_align, as input vectors for the one-component design. */
export const storeAlignVectors = () => LANE_POOL.flatMap((d) => [0, 1, 2, 3].flatMap((o) => [0, 1, 2, 3].flatMap((s) => [0, 1].map((e) => ({ i_data: d, i_offset: o, i_size: s, i_en: e })))));
/** Every word x offset x funct3 (all eight codes) of load_extend. */
export const loadExtendVectors = () => LANE_POOL.flatMap((w) => [0, 1, 2, 3].flatMap((o) => [0, 1, 2, 3, 4, 5, 6, 7].map((f) => ({ i_rdata: w, i_offset: o, i_funct3: f }))));
/** Every offset x size x enable of align_check. */
export const alignCheckVectors = () => [0, 1, 2, 3].flatMap((o) => [0, 1, 2, 3].flatMap((s) => [0, 1].map((e) => ({ i_offset: o, i_size: s, i_en: e }))));

/**
 * DS-3b step 6b: input vectors for the one-component sequential divider of `width` bits: start high in three steps of four, the
 * operands changed in one step of four (so a start while busy often carries other operands), a corner operand in one step of three.
 */
export function dividerVectors(rnd, width = 32, n = 600) {
  const mask = width >= 32 ? 0xffffffff : 2 ** width - 1;
  const half = 2 ** (width - 1);
  const pool = [0, 1, 2, 3, mask, mask - 1, half, half - 1, half + 1].map((v) => v >>> 0);
  let cur = { i_op: 0, i_a: 0, i_b: 1 };
  const v = [];
  for (let k = 0; k < n; k++) {
    if (k % 4 === 0 || rnd() % 4 === 0) {
      const pick = (r) => (rnd() % 3 === 0 ? pool[rnd() % pool.length] : (r & mask) >>> 0);
      cur = { i_op: rnd() % 4, i_a: pick(rnd()), i_b: pick(rnd() >>> (rnd() % width)) };
    }
    v.push({ i_start: rnd() % 4 === 0 ? 0 : 1, ...cur });
  }
  return v;
}

const comp = (id) => DESIGN.hardware.components.find((c) => c.id === id).params;

/** One tiny design per component type, with the variants that change the emitted module (and a few widths). */
export function tinyDesigns() {
  const t = [];
  t.push(tinyDesign('register', { width: 8, resetValue: 5 }, 'register'));
  t.push(tinyDesign('register', { width: 8, resetValue: 0xa5, enable: true }, 'register_en'));
  t.push(tinyDesign('register', { width: 4, resetValue: 3, reset: false }, 'register_noreset'));
  t.push(tinyDesign('adder', { width: 8 }, 'adder'));
  for (const n of [2, 3, 4, 5, 6, 7, 8]) t.push(tinyDesign('mux', { inputs: n, width: 6 }, `mux${n}`));
  t.push(tinyDesign('constant', { width: 12, value: -3 }, 'constant'));
  t.push(tinyDesign('slice', { inWidth: 16, lsb: 5, width: 7 }, 'slice'));
  t.push(tinyDesign('concat', { widths: [3, 1, 5] }, 'concat'));
  t.push(tinyDesign('extend', { inWidth: 5, outWidth: 12, signed: true }, 'extend_signed'));
  t.push(tinyDesign('extend', { inWidth: 5, outWidth: 12 }, 'extend_unsigned'));
  for (const op of ['and', 'or', 'xor', 'xnor', 'nand', 'nor']) t.push(tinyDesign('gate', { op, inputs: 3, width: 4 }, `gate_${op}`));
  t.push(tinyDesign('gate', { op: 'and', inputs: 2 }, 'gate_and_bit'));
  t.push(tinyDesign('gate', { op: 'not', inputs: 1, width: 4 }, 'gate_not'));
  for (const op of ['eq', 'ne', 'lt', 'ltu', 'ge', 'geu']) t.push(tinyDesign('comparator', { op, width: 8 }, `comparator_${op}`));
  t.push(tinyDesign('alu', comp('alu'), 'alu32'));
  t.push(tinyDesign('alu', { ...comp('alu'), width: 8 }, 'alu8'));
  t.push(tinyDesign('immediate_generator', comp('imm'), 'immediate_generator'));
  t.push(tinyDesign('table_decoder', comp('main_decoder'), 'main_decoder'));
  t.push(tinyDesign('table_decoder', comp('alu_decoder'), 'alu_decoder'));
  t.push(tinyDesign('table_decoder', comp('branch_cond'), 'branch_cond'));
  t.push(tinyDesign('register_file', comp('rf'), 'register_file'));
  t.push(tinyDesign('register_file', { words: 8, width: 16 }, 'register_file_8x16'));
  t.push(tinyDesign('instruction_memory', { addrWidth: 10, width: 16, words: 16 }, 'instruction_memory'));
  t.push(tinyDesign('data_memory', { addrWidth: 10, width: 16, words: 16 }, 'data_memory'));
  // DS-3 step 0
  t.push(tinyDesign('register', { width: 8, resetValue: 5, clear: true }, 'register_clr'));
  t.push(tinyDesign('register', { width: 8, resetValue: 0xa5, enable: true, clear: true, clearValue: 0x3c }, 'register_en_clr'));
  t.push(tinyDesign('register', { width: 4, resetValue: 3, reset: false, enable: true, clear: true }, 'register_noreset_en_clr'));
  t.push(tinyDesign('register_file', { ...comp('rf'), writeFirst: true }, 'register_file_wf', {}, rfVectors(xorshift(0x1234567), 32)));
  t.push(tinyDesign('register_file', { words: 8, width: 16, writeFirst: true }, 'register_file_wf_8x16', {}, rfVectors(xorshift(0x7654321), 16)));
  t.push(tinyDesign('unified_memory', { addrWidth: 10, width: 32, words: 16 }, 'unified_memory'));
  t.push(tinyDesign('unified_memory', { addrWidth: 10, width: 32, words: 16, byteEnable: true }, 'unified_memory_be'));
  t.push(tinyDesign('unified_memory', { addrWidth: 10, width: 16, words: 16, byteEnable: true }, 'unified_memory_be16'));
  const fsm = fsmTables(T7); const fsmJalr = T7_JALR ? fsmTables(T7_JALR, { jalr: true }) : null;
  const states = Array.from({ length: 16 }, (_, s) => ({ i_state: s })); // every state code, the unused ones included
  const stateOps = states.flatMap((v) => Array.from({ length: 128 }, (_, op) => ({ ...v, i_op: op }))); // and every opcode
  t.push(tinyDesign('table_decoder', fsmOutputsParams(), 'fsm_outputs', fsm, states));
  t.push(tinyDesign('table_decoder', fsmNextParams(), 'fsm_next', fsm, stateOps));
  if (fsmJalr) {
    t.push(tinyDesign('table_decoder', fsmOutputsParams(T7_JALR), 'fsm_outputs_jalr', fsmJalr, states));
    t.push(tinyDesign('table_decoder', fsmNextParams(), 'fsm_next_jalr', fsmJalr, stateOps));
  }
  t.push(tinyDesign('muldiv', { width: 32 }, 'muldiv32', {}, mVectors(xorshift(0x2545f491))));
  t.push(tinyDesign('muldiv', { width: 8 }, 'muldiv8'));
  // DS-3b step 1
  t.push(tinyDesign('data_memory', { addrWidth: 10, width: 32, words: 16, byteEnable: true }, 'data_memory_be'));
  t.push(tinyDesign('data_memory', { addrWidth: 10, width: 16, words: 16, byteEnable: true }, 'data_memory_be16'));
  t.push(tinyDesign('store_align', {}, 'store_align', {}, storeAlignVectors()));
  t.push(tinyDesign('load_extend', {}, 'load_extend', {}, loadExtendVectors()));
  t.push(tinyDesign('align_check', {}, 'align_check', {}, alignCheckVectors()));
  // DS-3b step 6b
  t.push(tinyDesign('divider', { width: 32 }, 'divider32', {}, dividerVectors(xorshift(0x6b6b6b6b), 32, 700)));
  t.push(tinyDesign('divider', { width: 8 }, 'divider8', {}, dividerVectors(xorshift(0x1d1d1d1d), 8, 400)));
  // DS-3b step 6b-2
  t.push(tinyDesign('multiplier', { width: 32 }, 'multiplier32', {}, multiplierVectors(xorshift(0x3c3c3c3c))));
  t.push(tinyDesign('multiplier', { width: 8 }, 'multiplier8'));
  // DS-4 step 4: the shared bus (every enable combination of three drivers, then random), the word-addressed memory of SAP-1
  t.push(tinyDesign('bus', { width: 8, inputs: 3 }, 'bus3', {}, Array.from({ length: 64 }, (_, k) => ({ i_d0: (k * 37) & 0xff, i_d1: (k * 91 + 5) & 0xff, i_d2: (k * 13 + 200) & 0xff, i_e0: k & 1, i_e1: (k >> 1) & 1, i_e2: (k >> 2) & 1 }))));
  t.push(tinyDesign('bus', { width: 8, inputs: 5 }, 'bus5'));
  t.push(tinyDesign('bus', { width: 4, inputs: 1 }, 'bus1'));
  t.push(tinyDesign('instruction_memory', { addrWidth: 4, width: 8, words: 16, wordAddressed: true }, 'instruction_memory_w'));
  return t;
}

export function xorshift(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; }; }
