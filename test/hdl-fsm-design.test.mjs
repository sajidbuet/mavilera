// hdl-fsm-design.test.mjs -- the controller of the multicycle designs as the workspace edits and the view draws it (HDL Design Studio DS-3 step 4):
// the kit's tables for the Moore output table and the next-state table (transitions, classes, default state), the choice field and its refusals,
// the rename of a state, the validation (unknown state, a state no row leaves or reaches, duplicate and conflicting rows, widths, the class
// agreement with the main decoder, FETCH and its code), the problems placed at the cell they are about, the titles and notes of the pipelined
// designs' forwarding and hazard tables, the state diagram's plan (src/ui/fsm.js planDesignDiagram: the unedited design needs every arc of the
// book's diagram and no other; an edit hides, adds or moves what it should) and the adapter running an edited design (the states it goes
// through follow the next-state table, the outputs follow the Moore table). It shows what the kit and the adapter do with the tables of this
// repository; it says nothing about the book's RTL and is not the verification record of spec §15. The drawing itself is checked in a
// browser by tools/hdl-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { fsmSpec, fsmProblems, nextState } from '../src/arch/riscv/design-fsm.js';
import { designFrom } from '../src/arch/riscv/design-multi.js';
import { assembleForDesign } from '../src/arch/riscv/design-check.js';
import { planDesignDiagram } from '../src/ui/fsm.js';
import { withJalr } from '../src/uarch/ch07-jalr.js';
import { problemCell } from '../src/ui/design-table-editor.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { // the kit reads the application's files with fetch: here, from the repository
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const GEOM = json('content', 'geometry', 'ch07.json');
const T7 = json('content', 'data', 'ch07-tables.json');
const JALR = json('content', 'data', 'ch07-jalr.json');
const BOOK_GEOM = withJalr(GEOM, T7, JALR).geom; // the diagram with the JALR state, as the view draws it outside the release
const T = RISCV_STRINGS.design;

const kitOf = (id) => createKit(BASE, id);
const set = (kit, d, table, item, field, value) => kit.edit(d, { type: 'set', table, item, field, value });
const table = (kit, d, id) => kit.tables(d).find((t) => t.id === id);
const codes = (ps) => ps.map((p) => `${p.severity} ${p.code}`);
const row = (d, from, to) => d.hardware.tables.fsm_next.transitions.findIndex((r) => r.from === from && r.to === to);
const col = (d, state) => d.hardware.tables.fsm_outputs.columns.findIndex((c) => c.state === state);

for (const id of ['riscv-multi', 'riscv-multi-m']) {
  test(`${id}: the controller tables are editable, typed, with titles and notes; the shipped design has no problem at all`, async () => {
    const kit = await kitOf(id);
    const d = await kit.shipped();
    assert.deepEqual(kit.validate(d), [], 'no error and no warning');
    const outputs = table(kit, d, 'fsm_outputs');
    assert.equal(outputs.orientation, 'columns');
    assert.equal(outputs.items.length, 14);
    assert.deepEqual(outputs.fields.slice(0, 3).map((f) => [f.key, f.kind, f.width]), [['state', 'text', undefined], ['code', 'number', 4], ['PCWrite', 'bits', 1]]);
    assert.ok(outputs.fields.slice(2).every((f) => f.kind === 'bits' && f.allowX), 'the outputs accept x');
    assert.deepEqual(outputs.items[0].cells.state, 'FETCH');
    assert.equal(outputs.items[0].cells.code, '0');
    const next = table(kit, d, 'fsm_next');
    assert.deepEqual(next.fields.map((f) => [f.key, f.kind]), [['from', 'choice'], ['on', 'text'], ['to', 'choice']]);
    assert.deepEqual(next.fields[0].choices, d.hardware.tables.fsm_outputs.columns.map((c) => c.state), 'the choices are the states of the Moore table, in its order');
    assert.deepEqual(next.items[0].cells, { from: 'FETCH', on: 'always', to: 'DECODE' });
    assert.deepEqual(next.items[1].cells, { from: 'DECODE', on: 'lw, sw', to: 'ADDR' });
    assert.equal(next.items[9].cells.on, 'other');
    const classes = table(kit, d, 'fsm_next.classes');
    assert.deepEqual(classes.fields.map((f) => [f.key, f.kind, f.width]), [['class', 'text', undefined], ['op', 'number', 7]]);
    assert.deepEqual(classes.items[2].cells, { class: 'lw', op: '3' });
    const dflt = table(kit, d, 'fsm_next.default');
    assert.deepEqual([dflt.items.length, dflt.items[0].cells, dflt.canAdd, dflt.canRemove, dflt.canMove], [1, { default: 'FETCH' }, false, false, false]);
    for (const t of [outputs, next, classes, dflt]) {
      assert.equal(t.title, T.tables[t.id].title);
      assert.ok(t.note && t.note === T.tables[t.id].note, `${t.id}: a note`);
      assert.notEqual(t.title, t.id, 'a title, not the raw id');
    }
    assert.deepEqual([outputs.canAdd, next.canAdd, classes.canMove], [true, true, true]);
  });
}

test('the pipelined designs\' forwarding and hazard tables have titles, notes and a note on fwd_sel; no editable table shows a raw id as its title', async () => {
  for (const id of ['riscv-pipe', 'riscv-pipe-m']) {
    const kit = await kitOf(id);
    const d = await kit.shipped();
    for (const t of kit.tables(d)) {
      assert.notEqual(t.title, t.id, `${id}: ${t.id} has a title`);
      assert.ok(t.note, `${id}: ${t.id} has a note`);
    }
    assert.equal(table(kit, d, 'forwarding').title, 'Forwarding');
    assert.equal(table(kit, d, 'hazard').title, 'Hazard unit');
    assert.ok(table(kit, d, 'forwarding').fields.find((f) => f.key === 'fwd_sel').note);
  }
});

test('edits of the controller tables: a cell of each kind, the choice refused outside the states, "on" in its three forms, the fixed default table, add, remove and move', async () => {
  const kit = await kitOf('riscv-multi');
  const d = await kit.shipped();
  const before = kit.serialise(d);
  // an output cell (bits, x allowed), a state code (a number), a state name (text)
  let e = set(kit, d, 'fsm_outputs', col(d, 'EXECWB'), 'RegWrite', '0');
  assert.equal(e.hardware.tables.fsm_outputs.columns[col(d, 'EXECWB')].values.RegWrite, '0');
  assert.throws(() => set(kit, d, 'fsm_outputs', 0, 'PCWrite', '11'), /needs 1 bit/);
  assert.throws(() => set(kit, d, 'fsm_outputs', 0, 'ALUOp', '2x'), /only 0, 1 and x/);
  e = set(kit, d, 'fsm_outputs', col(d, 'LUI'), 'code', '0xd');
  assert.equal(e.hardware.tables.fsm_outputs.columns[col(d, 'LUI')].code, 13);
  assert.throws(() => set(kit, d, 'fsm_outputs', 0, 'code', '16'), /fit in 4 bits/);
  // the choice: a state of the table, nothing else
  const k = row(d, 'DECODE', 'EXEC_R');
  e = set(kit, d, 'fsm_next', k, 'to', 'EXEC_I');
  assert.equal(e.hardware.tables.fsm_next.transitions[k].to, 'EXEC_I');
  assert.throws(() => set(kit, d, 'fsm_next', k, 'to', 'NOPE'), /To: must be one of FETCH, DECODE/);
  assert.throws(() => set(kit, d, 'fsm_next', k, 'from', ''), /From: must be one of/);
  // "on": always (null), other, or class names; an empty cell takes no class
  assert.equal(set(kit, d, 'fsm_next', k, 'on', 'always').hardware.tables.fsm_next.transitions[k].on, null);
  assert.equal(set(kit, d, 'fsm_next', k, 'on', ' other ').hardware.tables.fsm_next.transitions[k].on, 'other');
  assert.deepEqual(set(kit, d, 'fsm_next', k, 'on', 'R,  I-ALU').hardware.tables.fsm_next.transitions[k].on, ['R', 'I-ALU']);
  assert.deepEqual(set(kit, d, 'fsm_next', k, 'on', '').hardware.tables.fsm_next.transitions[k].on, []);
  // the classes and the default state
  assert.equal(set(kit, d, 'fsm_next.classes', 0, 'op', '0x33').hardware.tables.fsm_next.classes[0].op, 51);
  assert.equal(set(kit, d, 'fsm_next.default', 0, 'default', 'DECODE').hardware.tables.fsm_next.default, 'DECODE');
  assert.throws(() => set(kit, d, 'fsm_next.default', 0, 'default', 'X'), /Default state: must be one of/);
  for (const op of [{ type: 'add' }, { type: 'remove', item: 0 }, { type: 'move', item: 0, to: 0 }]) {
    assert.throws(() => kit.edit(d, { ...op, table: 'fsm_next.default' }), /has one entry, which cannot be added, removed or moved/);
  }
  // add: a state gets a free code and a free name and does nothing; a transition names the first state and takes no class; a class is like a decoder column's
  e = kit.edit(d, { type: 'add', table: 'fsm_outputs' });
  const s = e.hardware.tables.fsm_outputs.columns[14];
  assert.deepEqual([s.state, s.code, s.values.PCWrite, s.values.ALUOp], ['S14', 14, 'x', 'xx']);
  e = kit.edit(d, { type: 'add', table: 'fsm_next', at: 2 });
  assert.deepEqual(e.hardware.tables.fsm_next.transitions[2], { from: 'FETCH', on: [], to: 'FETCH' });
  assert.equal(kit.edit(d, { type: 'move', table: 'fsm_next', item: 1, to: 3 }).hardware.tables.fsm_next.transitions[3].on.join(), 'lw,sw');
  assert.equal(kit.edit(d, { type: 'remove', table: 'fsm_next', item: 0 }).hardware.tables.fsm_next.transitions.length, 23);
  assert.equal(kit.serialise(d), before, 'the input is never changed');
});

test('renaming a state renames it in the next-state table (transitions and default), as one edit; an edit that leaves the table needs no other', async () => {
  const kit = await kitOf('riscv-multi');
  const d = await kit.shipped();
  const e = set(kit, d, 'fsm_outputs', col(d, 'EXEC_R'), 'state', 'EXEC_RTYPE');
  const t = e.hardware.tables.fsm_next;
  assert.ok(t.transitions.some((r) => r.from === 'EXEC_RTYPE' && r.to === 'EXECWB'));
  assert.ok(t.transitions.some((r) => r.from === 'DECODE' && r.to === 'EXEC_RTYPE'));
  assert.ok(!t.transitions.some((r) => r.from === 'EXEC_R' || r.to === 'EXEC_R'));
  assert.deepEqual(kit.validate(e), []);
  const f = set(kit, d, 'fsm_outputs', col(d, 'FETCH'), 'state', 'START');
  assert.equal(f.hardware.tables.fsm_next.default, 'START');
  assert.equal(f.hardware.tables.fsm_next.transitions[0].from, 'START');
  // the renamed design runs while it still has FETCH and DECODE; without them it does not
  assert.deepEqual(codes(kit.validate(f)), ['error fsm-no-state']);
  assert.throws(() => designFrom(f), /needs a state named FETCH/);
  assert.ok(designFrom(e).netlist);
});

test('validation: an unknown state, a state with no row, an unreachable state, duplicate and conflicting rows, widths, FETCH and its code: each with its reason, at the cell', async () => {
  const kit = await kitOf('riscv-multi');
  const d = await kit.shipped();
  // a state removed while rows name it: an error at each row, at the cell (the table of transitions)
  const removed = kit.edit(d, { type: 'remove', table: 'fsm_outputs', item: col(d, 'MEMWR') });
  const unk = kit.validate(removed).filter((p) => p.code === 'table-unknown-state');
  assert.deepEqual(unk.map((p) => [p.table, p.field]), [['fsm_next', 'to'], ['fsm_next', 'from']]);
  assert.ok(unk.every((p) => /names the state "MEMWR" in (from|to), which fsm_outputs does not have/.test(p.message)));
  for (const p of unk) assert.deepEqual(problemCell(p, kit.tables(removed)), { table: 'fsm_next', item: p.row, field: p.field });
  assert.throws(() => designFrom(removed), /Component "fsm_next"/, 'it does not lower');
  // the default state removed: the problem is on the default table's only row
  const noDefault = kit.edit(d, { type: 'remove', table: 'fsm_outputs', item: col(d, 'FETCH') });
  const pd = kit.validate(noDefault).find((p) => p.field === 'default');
  assert.deepEqual([pd.table, pd.row], ['fsm_next.default', 0]);
  assert.deepEqual(problemCell(pd, kit.tables(noDefault)), { table: 'fsm_next.default', item: 0, field: 'default' });
  // a transition removed: the state it led to is unreachable
  const cut = kit.edit(d, { type: 'remove', table: 'fsm_next', item: row(d, 'DECODE', 'BRANCH') });
  const un = kit.validate(cut).filter((p) => p.code === 'state-unreachable');
  assert.deepEqual(un.map((p) => [p.severity, p.table, p.column, p.field]), [['warning', 'fsm_outputs', col(d, 'BRANCH'), 'state']]);
  assert.match(un[0].message, /No instruction reaches the state BRANCH from FETCH/);
  // a state with no row at all, reached by a class: the next state is the default state
  const noRow = kit.edit(d, { type: 'remove', table: 'fsm_next', item: row(d, 'EXEC_I', 'EXECWB') });
  const nn = kit.validate(noRow).filter((p) => p.code === 'no-next-state');
  assert.equal(nn.length, 1);
  assert.deepEqual([nn[0].severity, nn[0].table, nn[0].column, nn[0].field], ['warning', 'fsm_outputs', col(d, 'EXEC_I'), 'state']);
  assert.match(nn[0].message, /The state EXEC_I has no transition row, so the next state is the default state FETCH \(reached with: I-ALU\)/);
  // a state with rows that miss a class that reaches it: the warning is at its first row
  const part = kit.edit(d, { type: 'remove', table: 'fsm_next', item: row(d, 'JAL', 'FETCH') });
  const pn = kit.validate(part).filter((p) => p.code === 'no-next-state');
  assert.deepEqual(pn.map((p) => [p.table, p.row]), [['fsm_next', row(d, 'JAL', 'EXECWB')]]);
  assert.match(pn[0].message, /The state JAL has no transition row for jalr, so the next state for it is the default state FETCH/);
  // an opcode that no row of DECODE takes goes to the default state: reported (the "other" row is gone)
  const noOther = kit.edit(d, { type: 'remove', table: 'fsm_next', item: row(d, 'DECODE', 'FETCH') });
  assert.match(kit.validate(noOther).find((p) => p.code === 'no-next-state').message, /DECODE has no transition row for an opcode of no class/);
  // duplicate and conflicting rows: DECODE takes lw twice, to different states (an error) or to the same one (a warning)
  const twice = set(kit, d, 'fsm_next', row(d, 'DECODE', 'EXEC_R'), 'on', 'R, lw');
  const c = kit.validate(twice).filter((p) => p.code === 'conflicting-rows');
  assert.deepEqual(c.map((p) => [p.severity, p.table, p.row]), [['error', 'fsm_next', row(d, 'DECODE', 'EXEC_R')]]);
  assert.match(c[0].message, /also takes the class lw, which row 1 takes first \(to ADDR\)/);
  const same = set(kit, d, 'fsm_next', row(d, 'DECODE', 'EXEC_R'), 'to', 'ADDR');
  const dup = kit.validate(set(kit, same, 'fsm_next', row(d, 'DECODE', 'EXEC_R'), 'on', 'lw'));
  assert.deepEqual(dup.filter((p) => p.code === 'redundant-row').map((p) => p.severity), ['warning']);
  // widths: a code outside the 4 bits stored by an edit of the file (a cell edit refuses it); a duplicate code and a duplicate state name
  const wide = structuredClone(d);
  wide.hardware.tables.fsm_outputs.columns[3].code = 16;
  assert.ok(kit.validate(wide).some((p) => p.code === 'table-width' && p.field === 'code' && p.column === 3));
  const dupCode = set(kit, d, 'fsm_outputs', 4, 'code', '3');
  const pc = kit.validate(dupCode).find((p) => p.code === 'table-duplicate-code');
  assert.deepEqual([pc.table, pc.column, pc.field], ['fsm_outputs', 4, 'code']);
  const dupName = set(kit, d, 'fsm_outputs', 4, 'state', 'MEMRD');
  assert.ok(kit.validate(dupName).some((p) => p.code === 'table-duplicate-state' && p.column === 4));
  // FETCH must be the reset state: code 0
  const f1 = set(kit, d, 'fsm_outputs', col(d, 'FETCH'), 'code', '15');
  assert.ok(codes(kit.validate(f1)).includes('error fsm-fetch-code'));
  assert.throws(() => designFrom(f1), /FETCH has the state code 15; it must be 0/);
  const swap = set(kit, set(kit, d, 'fsm_outputs', col(d, 'FETCH'), 'code', '14'), 'fsm_outputs', col(d, 'AUIPC'), 'code', '0');
  assert.ok(codes(kit.validate(swap)).includes('error fsm-fetch-code'));
});

test('the class agreement with the main decoder is reported at the class, in the table of classes (not at a transition row of the same number)', async () => {
  const kit = await kitOf('riscv-multi');
  const d = await kit.shipped();
  const e = set(kit, d, 'main_decoder', 0, 'op', '0x33'); // the R column keeps its opcode: no problem
  assert.deepEqual(kit.validate(e), []);
  const bad = set(kit, d, 'fsm_next.classes', 3, 'op', '43'); // class "sw" with another opcode than the decoder's
  const ps = kit.validate(bad).filter((p) => p.code.startsWith('class-'));
  assert.deepEqual(codes(ps).slice(0, 1), ['error class-opcode-mismatch']);
  assert.deepEqual(problemCell(ps[0], kit.tables(bad)), { table: 'fsm_next.classes', item: 3, field: 'class' });
  const renamed = set(kit, d, 'fsm_next.classes', 3, 'class', 'store');
  const rn = kit.validate(renamed);
  assert.ok(rn.some((p) => p.code === 'class-name-mismatch' && p.table === 'fsm_next.classes' && p.row === 3));
  assert.ok(rn.some((p) => p.code === 'table-unknown-class' && p.table === 'fsm_next' && p.field === 'on'), 'the transitions that name "sw" are at their own cells');
  // a decoder column that no class names is at the decoder column
  const extra = kit.edit(d, { type: 'remove', table: 'fsm_next.classes', item: 8 });
  const w = kit.validate(extra).find((p) => p.code === 'class-missing-in-next-state');
  assert.deepEqual([w.severity, w.table, w.column], ['warning', 'main_decoder', 8]);
});

test('the rule of the next-state table: the first row of the state that takes the class, then "other", then the default state', async () => {
  const kit = await kitOf('riscv-multi');
  const d = await kit.shipped();
  const next = d.hardware.tables.fsm_next;
  assert.deepEqual(nextState(next, 'DECODE', 'lw'), { to: 'ADDR', row: 1 });
  assert.deepEqual(nextState(next, 'DECODE', ''), { to: 'FETCH', row: row(d, 'DECODE', 'FETCH') });
  assert.deepEqual(nextState(next, 'FETCH', 'sw'), { to: 'DECODE', row: 0 });
  assert.deepEqual(nextState(next, 'ADDR', 'R'), { to: 'FETCH', row: -1 }, 'a class no row of ADDR takes: the default state');
  assert.deepEqual(nextState(next, 'JAL', 'jalr'), { to: 'FETCH', row: row(d, 'JAL', 'FETCH') });
});

test('fsmSpec: the shipped design\'s controller is the book\'s: the states, the transitions and the Moore table of the teaching tables with JALR', async () => {
  for (const id of ['riscv-multi', 'riscv-multi-m']) {
    const kit = await kitOf(id);
    const spec = fsmSpec(await kit.shipped());
    const teach = withJalr(GEOM, T7, JALR).t7;
    assert.deepEqual(spec.states.map((s) => s.id).sort(), teach.state_outputs.columns.map((c) => c.state).sort(), 'the same states (the design numbers JALR before LUI)');
    assert.equal(spec.reset, 'FETCH');
    assert.deepEqual(spec.table.signals, teach.state_outputs.signals);
    for (const c of spec.table.columns) assert.deepEqual(c.values, teach.state_outputs.columns.find((x) => x.state === c.state).values, c.state);
    const pairs = (list) => [...new Set(list.map((a) => `${a.from}>${a.to}`))].sort();
    assert.deepEqual(pairs(spec.arcs), pairs(teach.transitions), 'one arc for each pair of states of the transitions');
    assert.equal(spec.arcs.find((a) => a.from === 'DECODE' && a.to === 'ADDR').label, 'lw, sw');
    assert.equal(spec.arcs.find((a) => a.from === 'DECODE' && a.to === 'FETCH').label, 'other');
    assert.equal(spec.arcs.find((a) => a.from === 'FETCH' && a.to === 'DECODE').label, '', 'an unconditional transition has no label');
  }
  assert.equal(fsmSpec({}), null);
  assert.deepEqual(fsmProblems({}), []);
});

test('the diagram plan: the unedited design needs every arc of the book\'s diagram (with JALR) and no other; without the JALR geometry (the release) the JALR state and its arcs are drawn plainly', async () => {
  const d = await (await kitOf('riscv-multi')).shipped();
  const plan = planDesignDiagram(BOOK_GEOM.fsm, fsmSpec(d));
  assert.deepEqual([plan.extraStates, plan.extraArcs], [[], []]);
  assert.ok(plan.arcs.every((a) => a.show), 'every arc of the book\'s diagram');
  assert.equal(plan.states.size, BOOK_GEOM.fsm.states.length);
  // the labels are the design's classes
  const label = (from, to) => plan.arcs[BOOK_GEOM.fsm.arcs.findIndex((a) => a.from === from && a.to === to)].label;
  assert.equal(label('DECODE', 'EXEC_R'), 'R');
  assert.equal(label('DECODE', 'ADDR'), 'lw, sw');
  // the release has no JALR in its geometry: the state is in the row above and its three transitions are lines
  const rel = planDesignDiagram(GEOM.fsm, fsmSpec(d));
  assert.deepEqual(rel.extraStates.map((s) => s.id), ['JALR']);
  assert.deepEqual(rel.extraArcs.map((a) => `${a.from}>${a.to}`).sort(), ['DECODE>JALR', 'JAL>FETCH', 'JALR>JAL']);
  assert.ok(rel.arcs.every((a) => a.show));
  for (const a of rel.extraArcs) assert.equal(a.points.length, 2);
});

test('the diagram plan follows an edit: a removed transition is hidden, a new one is a line, a new state is in the row above, a removed state and its arcs are gone, a loop is a loop', async () => {
  const kit = await kitOf('riscv-multi');
  const d = await kit.shipped();
  const arcAt = (plan, from, to) => plan.arcs[BOOK_GEOM.fsm.arcs.findIndex((a) => a.from === from && a.to === to)];
  // a transition removed
  const cut = planDesignDiagram(BOOK_GEOM.fsm, fsmSpec(kit.edit(d, { type: 'remove', table: 'fsm_next', item: row(d, 'DECODE', 'BRANCH') })));
  assert.equal(arcAt(cut, 'DECODE', 'BRANCH').show, false);
  assert.equal(arcAt(cut, 'DECODE', 'JAL').show, true);
  // a class moved to another state: the label follows, and a pair the book has no arc for is a line
  const moved = set(kit, d, 'fsm_next', row(d, 'DECODE', 'EXEC_R'), 'to', 'MEMWR');
  const mp = planDesignDiagram(BOOK_GEOM.fsm, fsmSpec(moved));
  assert.equal(arcAt(mp, 'DECODE', 'EXEC_R').show, false);
  assert.deepEqual(mp.extraArcs.map((a) => [a.from, a.to, a.label.text]), [['DECODE', 'MEMWR', 'R']]);
  const [[x0, y0], [x1, y1]] = mp.extraArcs[0].points;
  assert.ok(Math.hypot(x1 - x0, y1 - y0) > 0, 'a line with a length');
  // a state added with a transition to it and a loop on it
  let e = kit.edit(d, { type: 'add', table: 'fsm_outputs' });
  e = kit.edit(e, { type: 'add', table: 'fsm_next' });
  e = set(kit, set(kit, set(kit, e, 'fsm_next', 24, 'from', 'DECODE'), 'fsm_next', 24, 'to', 'S14'), 'fsm_next', 24, 'on', 'other');
  e = kit.edit(e, { type: 'add', table: 'fsm_next' });
  e = set(kit, set(kit, e, 'fsm_next', 25, 'from', 'S14'), 'fsm_next', 25, 'to', 'S14');
  const sp = planDesignDiagram(BOOK_GEOM.fsm, fsmSpec(e));
  assert.deepEqual(sp.extraStates.map((s) => s.id), ['S14']);
  assert.ok(sp.extraStates[0].at[1] > 2, 'in the row above the diagram');
  assert.deepEqual(sp.extraArcs.map((a) => `${a.from}>${a.to}`).sort(), ['DECODE>S14', 'S14>S14']);
  assert.ok(sp.extraArcs.find((a) => a.from === a.to).curve, 'a loop is a curve');
  // a state removed: its circle and every arc of it are hidden (and the design does not lower)
  const gone = planDesignDiagram(BOOK_GEOM.fsm, fsmSpec(kit.edit(d, { type: 'remove', table: 'fsm_outputs', item: col(d, 'LUI') })));
  assert.equal(gone.states.has('LUI'), false);
  assert.equal(arcAt(gone, 'DECODE', 'LUI').show, false);
  assert.equal(arcAt(gone, 'LUI', 'EXECWB').show, false);
});

// ---- the adapter runs the edited design ---------------------------------------------------------------------------------------------------

const ADDI = 'addi x1, x0, 5\naddi x2, x1, 7\nhalt: jal x0, halt\n';
function run(d, text, steps = 400) {
  const f = designFrom(d);
  const p = assembleForDesign(d, [{ name: 'p.s', text }]);
  assert.ok(p.ok, JSON.stringify(p.errors));
  const m = f.create(null, {});
  m.load(p);
  const states = [];
  for (let i = 0; i < steps; i++) { states.push(m.state); if (m.step() !== 'step') break; }
  return { m, states };
}

test('the adapter follows the edited tables: the states an instruction goes through are the next-state table\'s, the registers the Moore table\'s', async () => {
  const kit = await kitOf('riscv-multi');
  const d = await kit.shipped();
  const base = run(d, ADDI);
  assert.deepEqual(base.states.slice(0, 8), ['FETCH', 'DECODE', 'EXEC_I', 'EXECWB', 'FETCH', 'DECODE', 'EXEC_I', 'EXECWB']);
  assert.deepEqual([base.m.x[1], base.m.x[2]], [5, 12]);
  // addi sent to EXEC_R: it goes through EXEC_R, and the ALU takes rs2 where the immediate is, so the result is wrong
  const e = set(kit, d, 'fsm_next', row(d, 'DECODE', 'EXEC_I'), 'to', 'EXEC_R');
  const r = run(e, ADDI);
  assert.deepEqual(r.states.slice(0, 4), ['FETCH', 'DECODE', 'EXEC_R', 'EXECWB']);
  assert.notEqual(r.m.x[2], 12);
  assert.deepEqual(r.m.fsm.arcs.find((a) => a.from === 'DECODE' && a.to === 'EXEC_R').label, 'R, I-ALU');
  // an output cell: EXECWB does not write the register file
  const nw = run(set(kit, d, 'fsm_outputs', col(d, 'EXECWB'), 'RegWrite', '0'), ADDI);
  assert.deepEqual([nw.m.x[1], nw.m.x[2]], [0, 0]);
  // a state renamed runs under its new name
  const rn = run(set(kit, d, 'fsm_outputs', col(d, 'EXEC_I'), 'state', 'IMM'), ADDI);
  assert.deepEqual(rn.states.slice(0, 4), ['FETCH', 'DECODE', 'IMM', 'EXECWB']);
  assert.equal(rn.m.x[2], 12);
  // a state added and wired in runs: DECODE takes I-ALU to a new state that goes to EXEC_I (one more cycle, the same result)
  let g = kit.edit(d, { type: 'add', table: 'fsm_outputs' });
  g = set(kit, g, 'fsm_outputs', 14, 'state', 'PAUSE');
  g = set(kit, g, 'fsm_next', row(d, 'DECODE', 'EXEC_I'), 'to', 'PAUSE');
  g = kit.edit(g, { type: 'add', table: 'fsm_next' });
  g = set(kit, set(kit, set(kit, g, 'fsm_next', 24, 'from', 'PAUSE'), 'fsm_next', 24, 'to', 'EXEC_I'), 'fsm_next', 24, 'on', 'always');
  assert.deepEqual(kit.validate(g), []);
  const pz = run(g, ADDI);
  assert.deepEqual(pz.states.slice(0, 5), ['FETCH', 'DECODE', 'PAUSE', 'EXEC_I', 'EXECWB']);
  assert.deepEqual([pz.m.x[1], pz.m.x[2]], [5, 12]);
  assert.equal(pz.m.cycle > base.m.cycle, true, 'a cycle more for each addi');
});
