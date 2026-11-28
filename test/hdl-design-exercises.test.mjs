// hdl-design-exercises.test.mjs -- the design exercises of Design Studio DS-3 step 5 (WS-F-156; the specification's hazard-laboratory stages, WS-F-054 and
// WS-V-022, as exercises): three of the pipelined processor (forward-mem, forward-wb, load-use), one of the multicycle processor (add-lui-state) and one
// of the multicycle processor with M (route-m), beside the single-cycle add-sra (test/design-exercise.test.mjs). For every exercise: the file reads and
// the index lists it with the design file it opens; the starting design is valid and FAILS "Check design" (every program that exposes the missing part fails,
// the others may pass); the shipped design, which is the reference solution, PASSES; the fix made with the table editor's own operations (DesignWorkspace.edit)
// passes; and the mistakes a student is likely to make are found. The checks compare a design with the instruction-level simulator on these programs; they say
// nothing about other programs or about hardware. The browser side is checked by tools/hdl-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';

import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { DesignWorkspace } from '../src/shell/design-workspace.js';
import { parseExercise } from '../src/core/exercise.js';
import { assembleForDesign } from '../src/arch/riscv/design-check.js';
import { buildFiles, EXERCISES } from '../tools/make-design-exercise.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => {
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));
const FILES = Object.fromEntries(riscv.designs.files.map((f) => [f.id, f]));
const INDEX = read('content/designs/exercises/index.json');
const ALL_IDS = EXERCISES.map((e) => e.id);
// the table exercises; DS-4's add-jalr-path is a datapath exercise, carried as operations (test/hdl-ds4-exercise.test.mjs)
const IDS = EXERCISES.filter((e) => !e.ops && !e.sources).map((e) => e.id);
// DS-5 step 5: rtl-load-use starts with a component's RTL (`sources`); compiled and checked with Yosys in test/hdl-sources.test.mjs, its form here
const RTL_IDS = EXERCISES.filter((e) => e.sources).map((e) => e.id);
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const check = (design, ex) => riscv.exercises.checkDesign(design, ex);
const ok = (r) => assert.deepEqual(r, { ok: true });
const names = (r) => r.programs.map((p) => `${p.pass ? 'agrees' : 'differs'}: ${p.name}`).join('\n');

/** A workspace that holds the exercise's starting design, as opening the exercise makes it. */
async function opened(id) {
  const raw = read(`content/designs/exercises/${id}.json`);
  const ex = parseExercise(clone(raw));
  const ws = await DesignWorkspace.create({ ...FILES[ex.design.base], load: () => createKit(BASE, ex.design.base) }, { storage: memory(), fileKind: riscv.designs.fileKind });
  const r = ws.fromOverlay(ex.design);
  assert.equal(r.ok, true, JSON.stringify(r));
  ws.adopt(r.design, { run: true });
  return { ws, ex, raw };
}
const edits = (ws, list) => { for (const op of list) ok(ws.edit(op)); };
const setRow = (ws, table, item, cells) => Object.entries(cells).map(([field, value]) => ({ type: 'set', table, item, field, value }));

/** The rows a student adds, as editor operations. */
const FIX = {
  'forward-mem': (ws, cells = {}) => {
    const n = ws.design.hardware.tables.forwarding.length;
    edits(ws, [{ type: 'add', table: 'forwarding' }, ...setRow(ws, 'forwarding', n, { mem_hit: '1', wb_hit: 'x', fwd_sel: '10', ...cells })]);
  },
  'forward-wb': (ws, cells = {}, at) => {
    const n = ws.design.hardware.tables.forwarding.length;
    edits(ws, [{ type: 'add', table: 'forwarding', ...(at === undefined ? {} : { at }) }, ...setRow(ws, 'forwarding', at ?? n, { mem_hit: '0', wb_hit: '1', fwd_sel: '01', ...cells })]);
  },
  'load-use': (ws, cells = {}) => {
    const n = ws.design.hardware.tables.hazard.length;
    edits(ws, [{ type: 'add', table: 'hazard' }, ...setRow(ws, 'hazard', n, { load_use: '1', redirect: 'x', stall_if: '1', stall_id: '1', flush_id: '0', flush_ex: '1', ...cells })]);
  },
  'add-lui-state': (ws, { out = {}, into = true, outof = true, code = '12' } = {}) => {
    const n = ws.design.hardware.tables.fsm_outputs.columns.length;
    const m = ws.design.hardware.tables.fsm_next.transitions.length;
    edits(ws, [{ type: 'add', table: 'fsm_outputs' }, ...setRow(ws, 'fsm_outputs', n, { state: 'LUI', code, ALUOp: '11', ALUSrcB: '10', ...out })]);
    if (into) edits(ws, [{ type: 'add', table: 'fsm_next', at: 1 }, ...setRow(ws, 'fsm_next', 1, { from: 'DECODE', on: 'lui', to: 'LUI' })]);
    if (outof) edits(ws, [{ type: 'add', table: 'fsm_next' }, ...setRow(ws, 'fsm_next', m + (into ? 1 : 0), { from: 'LUI', on: 'always', to: 'EXECWB' })]);
  },
  'route-m': (ws, cells = {}, at) => {
    const n = ws.design.hardware.tables.alu_decoder.length;
    edits(ws, [{ type: 'add', table: 'alu_decoder', ...(at === undefined ? {} : { at }) },
      ...setRow(ws, 'alu_decoder', at ?? n, { ALUOp: '10', is_rtype: '1', funct3: 'xxx', instr30: 'x', mext: '1', ALUCtrl: '1110', used_by: 'M instructions', ...cells })]);
  },
};

// ---- the files --------------------------------------------------------------------------------------------------------------------------

test('every exercise file is a design exercise of version 1 for a design file of the module, with short original check programs, and the index lists it with the design it opens', () => {
  assert.deepEqual(INDEX.exercises.map((e) => e.id), ['add-sra', ...ALL_IDS]);
  for (const e of INDEX.exercises) {
    const raw = read(`content/designs/exercises/${e.file}`);
    const ex = parseExercise(clone(raw));
    assert.equal(raw.arch, 'riscv');
    assert.equal(ex.title, e.title);
    assert.ok(INDEX.groups[e.group], `${e.id}: the group is named in the index`);
    assert.equal(e.base, ex.design.base, `${e.id}: the index names the design file the exercise opens`);
    assert.ok(FILES[ex.design.base], `${e.id}: the base is a design file of the descriptor`);
    assert.ok(raw._copyright.startsWith('Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.'), e.id);
    assert.ok(ex.task.length > 300 && /Check design/.test(ex.task), `${e.id}: a task that names Check design`);
    assert.ok(ex.checks.length >= 2 && ex.checks.length <= 5, `${e.id}: ${ex.checks.length} programs`);
    for (const c of ex.checks) assert.ok(c.name && /halt:\s+jal\s+x0, halt/.test(c.source), `${e.id}: ${c.name} stops at the halt word`);
    assert.deepEqual(ex.tests, []);
  }
  // an overlay, never a copy of a design: only the tables that differ, and none of the structure
  for (const id of IDS) {
    const raw = read(`content/designs/exercises/${id}.json`);
    assert.deepEqual(Object.keys(raw.design).sort(), ['base', 'tables'], `${id}: a base and tables, no instruction set and no components`);
    assert.ok(JSON.stringify(raw.design).length < 4_000, `${id}: the overlay is small (${JSON.stringify(raw.design).length} bytes)`);
  }
});

test('the shipped files are what tools/make-design-exercise.mjs writes from the shipped designs (they cannot drift from them)', async () => {
  const built = await buildFiles();
  assert.deepEqual(Object.keys(built).sort(), [...INDEX.exercises.map((e) => e.file), 'index.json'].sort());
  for (const [name, obj] of Object.entries(built)) assert.deepEqual(read(`content/designs/exercises/${name}`), obj, name);
});

test('the pipelined and multicycle exercises are those the author chose: hazard stages of the pipelined processor, a missing state, an M routing row', () => {
  assert.deepEqual(EXERCISES.filter((e) => !e.ops && !e.sources).map((e) => [e.id, e.base]), [['forward-mem', 'riscv-pipe'], ['forward-wb', 'riscv-pipe'], ['load-use', 'riscv-pipe'], ['add-lui-state', 'riscv-multi'], ['route-m', 'riscv-multi-m']]);
  // DS-5 step 5 (decision E4): the RTL exercise of the pipelined processor
  assert.deepEqual(RTL_IDS, ['rtl-load-use']);
});

test('rtl-load-use: a base and the RTL of g_lu_any only; it opens in the workspace with the pending error only (not compiled) and is not checkable until compiled; the RTL compares rs1 only and names no answer', async () => {
  for (const id of RTL_IDS) {
    const raw = read(`content/designs/exercises/${id}.json`);
    assert.deepEqual(Object.keys(raw.design).sort(), ['base', 'sources']);
    assert.deepEqual(Object.keys(raw.design.sources), ['g_lu_any']);
    const text = raw.design.sources.g_lu_any.text;
    assert.match(text, /^ {2}assign y = in0;$/m);
    assert.doesNotMatch(text, /\bor\b|\|/, 'the text does not name the operation');
    const { ws, ex } = await opened(id);
    assert.deepEqual(ws.errors.map((p) => [p.code, p.pending]), [['source-not-compiled', true]]);
    const r = await check(ws.design, ex);
    assert.equal(r.checkable, false);
    const kit = await createKit(BASE, ex.design.base);
    assert.equal(kit.overlay(ws.design, await kit.shipped()), null, 'a link cannot carry it');
  }
});

test('no exercise text contains the solution: no row of a table is written out, and no file of the book\'s instructor material is the source of anything here', () => {
  for (const id of IDS) {
    const text = JSON.stringify(read(`content/designs/exercises/${id}.json`).task);
    assert.doesNotMatch(text, /\bfwd_sel (is|=) ?(01|10)\b|mem_hit (is|=) ?[01]\b|"?stall_if"? ?= ?1/i, `${id}: the task does not give the row's values`);
  }
});

// ---- the starting designs and the reference solutions -------------------------------------------------------------------------------------

for (const id of IDS) {
  test(`${id}: the starting design is valid and FAILS Check design; the shipped design (the reference solution) PASSES; the overlay differs from the shipped design in tables only`, async () => {
    const { ws, ex } = await opened(id);
    assert.deepEqual(ws.errors, [], 'no error: the design runs, and is wrong');
    const start = await check(ws.design, ex);
    assert.equal(start.checkable, true);
    assert.equal(start.ok, false, `the unedited start design must fail:\n${names(start)}`);
    assert.ok(start.programs.some((p) => !p.pass && p.mismatch), 'a program reports the first instruction that differs');
    assert.ok(start.programs.length >= 2);
    // the reference solution: the shipped design, without the overlay
    const kit = await createKit(BASE, ex.design.base);
    const shipped = await kit.shipped();
    const ref = await check(shipped, ex);
    assert.equal(ref.checkable, true);
    assert.equal(ref.ok, true, `the shipped design must pass:\n${names(ref)}`);
    assert.deepEqual(ref.programs.map((p) => p.pass), ref.programs.map(() => true));
    assert.ok(ref.compared >= 20);
    // what differs is tables, and the instruction set is untouched
    const overlay = kit.overlay(ws.design, shipped);
    assert.deepEqual(overlay.tables, ex.design.tables);
    assert.equal(overlay.isa, undefined);
    assert.equal(kit.serialise(ws.design.hardware.components), kit.serialise(shipped.hardware.components), 'the components are the shipped ones');
    // every check program assembles for the design's instruction set and halts on the simulator
    for (const c of ex.checks) {
      const p = assembleForDesign(shipped, [{ name: 'c.s', text: c.source }]);
      assert.equal(p.ok && p.profileErrors.length === 0, true, `${id}: ${c.name} assembles: ${JSON.stringify(p.errors ?? p.profileErrors)}`);
    }
  });
}

// ---- the fixes ---------------------------------------------------------------------------------------------------------------------------

test('forward-mem: restoring the forwarding from MEM, by the editor\'s operations only, passes; forwarding from WB alone does not', async () => {
  const wbOnly = await opened('forward-mem');
  FIX['forward-wb'](wbOnly.ws, { mem_hit: 'x' });
  const r0 = await check(wbOnly.ws.design, wbOnly.ex);
  assert.equal(r0.ok, false, `a WB row does not forward what is one instruction ahead:\n${names(r0)}`);
  assert.deepEqual(r0.programs.map((p) => p.pass), [false, false]);

  const { ws, ex } = await opened('forward-mem');
  assert.equal(ws.design.hardware.tables.forwarding.length, 0);
  FIX['forward-mem'](ws);
  assert.deepEqual(ws.problems, [], 'the edited design has no problem');
  const r = await check(ws.design, ex);
  assert.equal(r.ok, true, names(r));
  assert.equal(ws.past.length >= 4, true, 'every edit is an undoable step');
  // a design that has both rows passes as well (the programs ask for the MEM row and do not forbid the other)
  FIX['forward-wb'](ws);
  assert.equal((await check(ws.design, ex)).ok, true);
});

test('forward-mem: a row for the wrong flag or the wrong select code is found, and the first instruction that differs is named', async () => {
  for (const cells of [{ fwd_sel: '01' }, { fwd_sel: '00' }, { mem_hit: '0', wb_hit: '1' }]) {
    const { ws, ex } = await opened('forward-mem');
    FIX['forward-mem'](ws, cells);
    const r = await check(ws.design, ex);
    assert.equal(r.ok, false, JSON.stringify(cells));
    const bad = r.programs.find((p) => !p.pass);
    assert.ok(/then differs at retired instruction \d+ \(counting from 0\): /.test(bad.summary), bad.summary);
  }
});

test('forward-wb: the missing WB row is what fails; with mem_hit 0 the design passes wherever the row is; a row that overlaps the MEM row is refused by the design check; a pair of rows that leaves out "both hit" is found by the program on which result wins', async () => {
  const { ws, ex } = await opened('forward-wb');
  assert.equal(ws.design.hardware.tables.forwarding.length, 1);
  const r0 = await check(ws.design, ex);
  assert.equal(r0.ok, false);
  assert.equal(r0.programs[0].pass, false, 'the program that reads results two instructions later fails');

  FIX['forward-wb'](ws);
  assert.deepEqual(ws.problems, []);
  assert.equal((await check(ws.design, ex)).ok, true);

  const first = await opened('forward-wb');
  FIX['forward-wb'](first.ws, {}, 0); // mem_hit 0 makes the order irrelevant
  assert.equal((await check(first.ws.design, first.ex)).ok, true);

  // mem_hit x overlaps the MEM row with another output: an error of the design, so the design is not run (the table's own check, not the programs, teaches the priority)
  const x = await opened('forward-wb');
  FIX['forward-wb'](x.ws, { mem_hit: 'x' });
  assert.ok(x.ws.errors.some((e) => e.code === 'conflicting-rows'), JSON.stringify(x.ws.errors));
  const rx = await check(x.ws.design, x.ex);
  assert.equal(rx.checkable, false);
  assert.match(rx.reason, /both match some input and give different outputs/);

  // the MEM row written for "WB does not hit" and the WB row for "MEM does not hit": no row for both hits, so the operand is the stale register value
  const gap = await opened('forward-wb');
  edits(gap.ws, setRow(gap.ws, 'forwarding', 0, { wb_hit: '0' }));
  FIX['forward-wb'](gap.ws);
  assert.deepEqual(gap.ws.errors, []);
  const rg = await check(gap.ws.design, gap.ex);
  assert.equal(rg.ok, false);
  assert.equal(rg.programs[0].pass, true, 'two instructions back and one back are right');
  assert.equal(rg.programs[1].pass, false, 'the program on which result wins finds the missing case');

  const wrong = await opened('forward-wb');
  FIX['forward-wb'](wrong.ws, { fwd_sel: '10' }); // the select code of MEM: the operand is the MEM result
  assert.equal((await check(wrong.ws.design, wrong.ex)).ok, false);
});

test('load-use: with the stall row the design passes; a row that holds the PC and IF/ID but puts no bubble in ID/EX, one that puts the bubble but does not hold, and a row that does not match are found', async () => {
  const { ws, ex } = await opened('load-use');
  assert.equal(ws.design.hardware.tables.hazard.length, 1);
  assert.equal((await check(ws.design, ex)).ok, false);
  FIX['load-use'](ws);
  assert.deepEqual(ws.problems, []);
  const r = await check(ws.design, ex);
  assert.equal(r.ok, true, names(r));

  for (const cells of [{ flush_ex: '0' }, { stall_if: '0', stall_id: '0' }, { stall_if: '0' }, { stall_id: '0' }, { load_use: '0', redirect: '0' }]) {
    const m = await opened('load-use');
    FIX['load-use'](m.ws, cells);
    const rm = await check(m.ws.design, m.ex);
    assert.equal(rm.ok, false, JSON.stringify(cells));
  }
});

test('add-lui-state: the state with its two transitions passes, with any free code', async () => {
  const { ws, ex } = await opened('add-lui-state');
  assert.equal(ws.design.hardware.tables.fsm_outputs.columns.some((c) => c.state === 'LUI'), false);
  assert.equal(ws.design.hardware.tables.fsm_next.transitions.some((t) => t.from === 'LUI' || t.to === 'LUI'), false);
  FIX['add-lui-state'](ws);
  assert.deepEqual(ws.errors, []);
  const r = await check(ws.design, ex);
  assert.equal(r.ok, true, names(r));
  assert.equal(ws.design.hardware.tables.fsm_outputs.columns.length, 14, 'the 14 states of the shipped design');

  const other = await opened('add-lui-state');
  FIX['add-lui-state'](other.ws, { code: '14' });
  assert.equal((await check(other.ws.design, other.ex)).ok, true, 'any free code');
});

test('add-lui-state: mistakes in the outputs or the transitions are found', async () => {
  const cases = [
    ['a wrong ALUOp (add)', { out: { ALUOp: '00' } }],
    ['the operand B is a register', { out: { ALUSrcB: '00' } }],
    ['no transition out of the state (it falls to the default state, FETCH, with nothing written)', { outof: false }],
    ['no transition into the state', { into: false }],
  ];
  for (const [what, opts] of cases) {
    const { ws, ex } = await opened('add-lui-state');
    FIX['add-lui-state'](ws, opts);
    const r = await check(ws.design, ex);
    assert.equal(r.ok, false, what);
  }
});

test('route-m: the row that selects the unit passes, wherever the M row is placed among rows that have mext 0; a row that gives another ALUCtrl, or one that ignores mext and comes first, is found', async () => {
  const { ws, ex } = await opened('route-m');
  assert.equal(ws.design.hardware.tables.alu_decoder.length, 14);
  assert.equal((await check(ws.design, ex)).ok, false);
  FIX['route-m'](ws);
  assert.deepEqual(ws.problems, []);
  const r = await check(ws.design, ex);
  assert.equal(r.ok, true, names(r));

  const top = await opened('route-m');
  FIX['route-m'](top.ws, {}, 0);
  assert.equal((await check(top.ws.design, top.ex)).ok, true, 'at the top, with mext 1, it takes only the M instructions');

  for (const cells of [{ ALUCtrl: '0000' }, { ALUCtrl: '1111' }, { mext: 'x' }]) {
    const m = await opened('route-m');
    FIX['route-m'](m.ws, cells, 0); // a row for every R-type instruction at the top takes add and sub too
    assert.equal((await check(m.ws.design, m.ex)).ok, false, JSON.stringify(cells));
  }
});

// ---- what the exercises ask for (each program exposes the part that is missing) -------------------------------------------------------------

test('each pipelined exercise\'s programs expose the part that is missing and not the parts that are there: stage by stage, a design passes exactly the programs its stage allows', async () => {
  const kit = await createKit(BASE, 'riscv-pipe');
  const shipped = await kit.shipped();
  const stage = (fwd, hazard) => { const d = clone(shipped); d.hardware.tables.forwarding = d.hardware.tables.forwarding.filter((_, i) => fwd.includes(i)); d.hardware.tables.hazard = d.hardware.tables.hazard.filter((_, i) => hazard.includes(i)); return d; };
  const none = stage([], [1]);
  const mem = stage([0], [1]);
  const memwb = stage([0, 1], [1]);
  const full = stage([0, 1], [0, 1]);
  const passes = async (d, id) => (await check(d, parseExercise(clone(read(`content/designs/exercises/${id}.json`))))).programs.map((p) => p.pass);
  // forward-mem: the programs need the MEM row and nothing later
  assert.deepEqual(await passes(none, 'forward-mem'), [false, false]);
  for (const d of [mem, memwb, full]) assert.deepEqual(await passes(d, 'forward-mem'), [true, true]);
  // forward-wb: they need the WB row (and its priority), not the stall
  assert.deepEqual(await passes(mem, 'forward-wb'), [false, false]);
  for (const d of [memwb, full]) assert.deepEqual(await passes(d, 'forward-wb'), [true, true]);
  // load-use: they need the stall
  assert.deepEqual(await passes(memwb, 'load-use'), [false, false]);
  assert.deepEqual(await passes(full, 'load-use'), [true, true]);
  // and the row of the stall is what the standard programs of Check design also find missing, after the forwarding (the stages of WS-F-054)
  assert.equal(JSON.stringify(none.hardware.tables.hazard.map((r) => r.load_use)), '["0"]');
});
