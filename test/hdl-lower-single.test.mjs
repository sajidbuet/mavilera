// hdl-lower-single.test.mjs -- the Chapter 6 design (content/designs/riscv-single.json), lowered by src/hdl/lower.js and
// run by src/hdl/evaluator.js, in per-cycle lock-step with the single-cycle model (src/uarch/single.js) on every signal of
// SINGLE_SIGNALS, from reset release to the cycle the model stops (HDL Design Studio roadmap §9.2 step 2). The model is the
// reference; nothing is re-lowered per program: a program is written into the netlist's memories `imem` and `dm`.
// Programs: every shipped example and template that assembles under profile ch06 (except the `ext` variant), and, where
// the book repository is present, the programs of code/chapter06/programs (except `ext`). It shows that the lowered
// design agrees with SingleCycle on those programs; it is not the verification record of spec §15 and says nothing about
// RTL. Also checked: the netlist is accepted by validate() without warnings, memory names, reset behaviour, determinism.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assemble } from '../src/asm/assembler.js';
import { SingleCycle } from '../src/uarch/single.js';
import { SINGLE_SIGNALS } from '../src/uarch/signals.js';
import { WordMemory } from '../src/core/memory.js';
import { Evaluator } from '../src/hdl/evaluator.js';
import { validate, CELL_TYPES, SEQUENTIAL_TYPES } from '../src/hdl/netlist.js';
import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { validateDesign, migrateDesign } from '../src/hdl/design.js';
import { PROFILES } from '../src/core/profiles.js';
import { OPCODE } from '../src/isa/encoding.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BOOK = process.env.MES_BOOK ?? join(ROOT, '..', 'book-MES');
const PROGS = join(BOOK, 'code', 'chapter06', 'programs');
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const TABLES = json('content', 'data', 'ch06-tables.json');
const DESIGN = migrateDesign(json('content', 'designs', 'riscv-single.json'), TABLES, { isa: PROFILES.ch06.isa }); // form 2
const NETLIST = lower(DESIGN, LIBRARY);
const CAP = 20000;

function loadProgram(ev, prog) {
  for (const [name, exec] of [['imem', true], ['dm', false]]) {
    const mem = ev.memories.get(name);
    const wm = new WordMemory(mem.size);
    for (const seg of prog.segments) if (Boolean(seg.executable) === exec) wm.loadBytes(seg.address, seg.bytes);
    for (let i = 0; i < mem.size; i++) mem.set(i, wm.words[i]);
  }
}

/** Runs the model and the netlist side by side; returns {cycles, compared, end}. */
function lockstep(prog) {
  const model = new SingleCycle(TABLES, {});
  model.load(prog);
  const ev = new Evaluator(NETLIST);
  loadProgram(ev, prog);
  ev.poke('reset', 1); ev.poke('clk', 0); ev.settle(); ev.clock(); ev.clock(); ev.poke('reset', 0); ev.settle();
  let cycles = 0; let compared = 0; let end = 'cap';
  for (; cycles < CAP; cycles++) {
    const ev0 = model.evaluate();
    const got = ev0.signals;
    seen.main.add(ev0.rows.main); seen.alu.add(ev0.rows.alu); seen.imm.add(got.ImmSel); if (ev0.rows.branch >= 0) seen.branch.add(ev0.rows.branch);
    for (const s of SINGLE_SIGNALS) {
      compared++;
      assert.equal(ev.read(s.name), got[s.name] >>> 0, `cycle ${cycles} (pc ${got.pc.toString(16)}): ${s.name}`);
    }
    const r = model.step();
    if (r !== 'step') { end = r; cycles++; break; }
    ev.clock();
  }
  return { cycles, compared, end, ev, model };
}

const seen = { main: new Set(), alu: new Set(), imm: new Set(), branch: new Set() }; // decoder rows reached by the programs
const totals = { programs: 0, cycles: 0, compared: 0, ended: 0, capped: [] };
const record = (name, r) => { totals.programs++; totals.cycles += r.cycles; totals.compared += r.compared; if (r.end === 'cap') totals.capped.push(name); else totals.ended++; };

// ---- the netlist itself --------------------------------------------------------------------------------------------

test('the design is valid and lowers to a netlist that validate() accepts without a warning', (t) => {
  const g = json('content', 'geometry', 'ch06.json');
  assert.deepEqual(validateDesign(DESIGN, LIBRARY, { signals: SINGLE_SIGNALS, blocks: g.elements.map((e) => e.id), opcodes: Object.values(OPCODE) }), []);
  assert.deepEqual(validate(NETLIST), []);
  const cells = Object.values(NETLIST.modules.riscv_single.cells);
  const allowed = new Set([...CELL_TYPES, ...SEQUENTIAL_TYPES]);
  for (const c of cells) assert.ok(allowed.has(c.type), `cell type ${c.type}`);
  const by = {};
  for (const c of cells) by[c.type] = (by[c.type] ?? 0) + 1;
  const ev = new Evaluator(NETLIST);
  assert.deepEqual(ev.warnings, []);
  t.diagnostic(`${cells.length} cells (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')}); ${ev.info.flipFlopCells} flip-flop cell(s), ${ev.info.flipFlopBits} flip-flop bit(s); memories ${ev.info.memories.map((m) => `${m.name}[${m.size}x${m.width}]`).join(' ')}`);
});

test('every net of the design is a named net of the netlist, with the design width; the memories are named imem, rf and dm', () => {
  const ev = new Evaluator(NETLIST);
  const have = new Map(ev.signals().map((s) => [s.name, s.width]));
  for (const n of DESIGN.hardware.nets) assert.equal(have.get(n.name), n.width, n.name);
  for (const s of SINGLE_SIGNALS) assert.equal(have.get(s.name), s.width, s.name);
  assert.deepEqual([...ev.memories.keys()].sort(), ['dm', 'imem', 'rf']);
  assert.equal(ev.clockSignal, 'clk');
});

test('the lowered netlist is byte-identical on every run, and does not depend on the order of keys in the design file', () => {
  const a = JSON.stringify(lower(DESIGN, LIBRARY));
  assert.equal(JSON.stringify(lower(JSON.parse(JSON.stringify(DESIGN)), LIBRARY)), a);
  const shuffle = (v) => (Array.isArray(v) ? v.map(shuffle) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).reverse().map((k) => [k, shuffle(v[k])])) : v);
  assert.equal(JSON.stringify(lower(shuffle(DESIGN), LIBRARY)), a);
});

test('reset holds the processor: two clock edges with reset high leave the pc and every register at 0, then the program starts', () => {
  const prog = assemble([{ name: 'r.s', text: 'addi x5, x5, 7\nsw x5, 0(x0)\nloop: jal x0, loop\n' }], { profile: 'ch06' });
  const ev = new Evaluator(NETLIST);
  loadProgram(ev, prog);
  ev.poke('reset', 1); ev.settle(); ev.clock(); ev.clock();
  assert.equal(ev.read('pc'), 0);
  assert.equal(ev.memories.get('rf').get(5), 0, 'the first instruction did not execute during reset');
  ev.poke('reset', 0); ev.settle();
  assert.equal(ev.read('instr'), 0x00728293);
  ev.clock();
  assert.equal(ev.memories.get('rf').get(5), 7);
  assert.equal(ev.read('pc'), 4);
  ev.clock();
  assert.equal(ev.memories.get('dm').get(0), 7);
  assert.equal(ev.memories.get('rf').get(0), 0, 'x0 stays 0');
});

// ---- lock-step on the shipped examples and templates -----------------------------------------------------------------

const sources = [];
for (const [dir, key] of [['examples', 'examples'], ['templates', 'templates']]) {
  for (const e of json('content', dir, 'index.json')[key]) {
    if ((e.lang ?? 'asm') !== 'asm' || e.subset === 'ext') continue;
    const text = readFileSync(join(ROOT, 'content', dir, e.file), 'utf8');
    const prog = assemble([{ name: e.file, text }], { profile: 'ch06' });
    if (prog.ok && prog.profileErrors.length === 0) sources.push({ label: `${dir}/${e.file}`, prog, chapter6: dir === 'examples' && e.profile === 'ch06' });
  }
}

test('the shipped examples and templates that assemble under ch06 are found', (t) => {
  assert.ok(sources.filter((s) => s.chapter6).length >= 5, 'the ch06 examples');
  t.diagnostic(`${sources.length} shipped programs assemble under ch06 (ext excluded): ${sources.filter((s) => s.label.startsWith('examples')).length} examples, ${sources.filter((s) => s.label.startsWith('templates')).length} templates`);
});

for (const s of sources) {
  test(`lock-step: ${s.label}, every SINGLE_SIGNALS signal of every cycle equals the model's`, (t) => {
    const r = lockstep(s.prog);
    record(s.label, r);
    if (s.chapter6) assert.notEqual(r.end, 'cap', 'a chapter 6 example reaches its end');
    t.diagnostic(`${r.cycles} cycles, ${r.compared} values, model ended: ${r.end}`);
  });
}

// ---- lock-step on the book's programs -------------------------------------------------------------------------------

const skip = existsSync(PROGS) ? false : 'book repository not found beside this one (set MES_BOOK)';
const NAMES = skip ? [] : readdirSync(PROGS).filter((p) => p !== 'ext' && existsSync(join(PROGS, p, 'prog.s')));
if (skip) test('lock-step: the book\'s Chapter 6 programs', { skip }, () => {});
for (const name of NAMES) {
  test(`lock-step: chapter06/${name} of the book repository`, { skip }, (t) => {
    const file = join(PROGS, name, 'prog.s');
    const r = lockstep(assemble([{ name: file, text: readFileSync(file, 'utf8') }], { profile: 'ch06' }));
    record(`book:${name}`, r);
    assert.equal(r.end, 'halt');
    t.diagnostic(`${r.cycles} cycles, ${r.compared} values`);
  });
}

test('summary of the lock-step runs, and the golden dump of one program from the netlist', (t) => {
  assert.ok(totals.programs >= 5);
  t.diagnostic(`${totals.programs} programs, ${totals.cycles} cycles, ${totals.compared} signal values compared; the model stopped (halt or error) in ${totals.ended}; hit the ${CAP}-cycle cap: ${totals.capped.join(', ') || 'none'}`);
  // architectural state at the end: registers of the netlist equal the model's
  const s = sources.find((x) => x.chapter6 && x.label.endsWith('ch06-full.s'));
  const r = lockstep(s.prog);
  const rf = r.ev.memories.get('rf');
  for (let i = 0; i < 32; i++) assert.equal(rf.get(i), r.model.x[i], `x${i}`);
  const dm = r.ev.memories.get('dm');
  for (let i = 0; i < 64; i++) assert.equal(dm.get(i), r.model.dmem.words[i], `dm[${i}]`);
});

test('decoder rows reached by the lock-step programs (coverage of the oracle, informational)', (t) => {
  const nMain = TABLES.main_decoder.columns.length; const nAlu = TABLES.alu_decoder.length; const nBr = TABLES.branch_cond.length;
  const miss = (set, n) => Array.from({ length: n }, (_, i) => i).filter((i) => !set.has(i));
  t.diagnostic(`main decoder rows ${seen.main.size - (seen.main.has(-1) ? 1 : 0)}/${nMain} (not reached: ${miss(seen.main, nMain).join(',') || 'none'}), ALU decoder rows ${seen.alu.size - (seen.alu.has(-1) ? 1 : 0)}/${nAlu} (not reached: ${miss(seen.alu, nAlu).join(',') || 'none'}), branch rows ${seen.branch.size}/${nBr} (not reached: ${miss(seen.branch, nBr).join(',') || 'none'}), ImmSel values ${[...seen.imm].sort().join(',')}`);
  assert.ok(seen.main.size >= nMain, 'every main decoder row is reached by some program');
});

test('random instruction words at pc 0 with random registers and data memory: every signal equals the model\'s, including the don\'t-care and unused cases', (t) => {
  let seed = 0x2545f491;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0; };
  const ops = [...TABLES.main_decoder.columns.map((c) => c.op), 0x73, 0x0f, 0x7f, 0x2b];
  const ev = new Evaluator(NETLIST);
  const model = new SingleCycle(TABLES, {});
  model.load({ segments: [] });
  const rf = ev.memories.get('rf'); const dm = ev.memories.get('dm'); const imem = ev.memories.get('imem');
  ev.poke('reset', 0);
  let n = 0;
  for (let k = 0; k < 20000; k++) {
    let w = rnd();
    if (k % 2) w = ((w & ~0x7f) | ops[rnd() % ops.length]) >>> 0;
    for (let i = 1; i < 32; i++) { const v = rnd(); rf.set(i, v); model.x[i] = v; }
    for (let i = 0; i < 256; i++) { const v = rnd(); dm.set(i, v); model.dmem.words[i] = v; }
    imem.set(0, w); model.imem.words[0] = w;
    model.pc = 0; model.cache = null;
    ev.settle();
    const got = model.evaluate().signals;
    for (const s of SINGLE_SIGNALS) { n++; assert.equal(ev.read(s.name), got[s.name] >>> 0, `word ${w.toString(16).padStart(8, '0')}: ${s.name}`); }
  }
  t.diagnostic(`20000 words (half with a decoded opcode), ${n} signal values compared`);
});

test('speed of the lowered netlist (informational, no threshold)', (t) => {
  const prog = assemble([{ name: 's.s', text: 'loop: addi x1, x1, 1\nlw x2, 0(x0)\nadd x3, x1, x2\nbne x1, x0, loop\n' }], { profile: 'ch06' });
  const ev = new Evaluator(NETLIST);
  loadProgram(ev, prog);
  ev.poke('reset', 0); ev.settle();
  for (let i = 0; i < 2000; i++) ev.clock();
  const K = 50000;
  const t0 = performance.now();
  for (let i = 0; i < K; i++) ev.clock();
  const dt = (performance.now() - t0) / 1000;
  t.diagnostic(`${Math.round(K / dt)} cycles/s over ${K} cycles (a four-instruction loop with a load and a taken branch)`);
  assert.ok(dt > 0);
});
