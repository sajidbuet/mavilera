// design-table-editor.test.mjs -- the table editor's non-browser side (Design Studio DS-2 step 4; WS-F-156 tier 1; contract v16 DRAFT):
// the RISC-V kit's description of the editable tables (DesignKit.tables), its pure operations (edit: set, add, remove, move, isa)
// and what the design check says of the results; the workspace model's undo and redo (bounded, every way a design is taken is a
// step), the problem-to-cell mapping, the round trips (save then open; a link's overlay) and the size rule (the workspace's modules
// are shipped only for an architecture whose descriptor declares `designs`). The grid, its keyboard and the screen-reader pattern
// are checked in a browser by tools/hdl-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { ARCHITECTURES } from '../src/arch/registry.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { DesignWorkspace, UNDO_LIMIT, workingKey } from '../src/shell/design-workspace.js';
import { problemCell } from '../src/ui/design-table-editor.js';
import { STRINGS } from '../src/ui/strings.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { RV32I_ISA } from '../src/core/profiles.js';
import { archFiles, registry, DESIGN_WORKSPACE_MODULES } from '../tools/site-files.mjs';
import { buildOffline } from '../tools/offline.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { // the kit reads the application's files with fetch: here, from the repository
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};
const ENTRY = { ...riscv.designs.files[0], load: () => createKit(BASE) };
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), m }; };
const open = (storage = memory()) => DesignWorkspace.create(ENTRY, { storage, fileKind: riscv.designs.fileKind });
const codes = (ps) => ps.map((p) => `${p.severity} ${p.code}`);
const table = (kit, d, id) => kit.tables(d).find((t) => t.id === id);

test('kit.tables: the main decoder (columns = instruction classes), the ALU decoder and the branch condition (rows), with typed fields', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  const ts = kit.tables(d);
  assert.deepEqual(ts.map((t) => [t.id, t.orientation, t.items.length]), [['main_decoder', 'columns', 9], ['alu_decoder', 'rows', 14], ['branch_cond', 'rows', 6]]);
  for (const t of ts) {
    assert.deepEqual([t.canAdd, t.canRemove, t.canMove], [true, true, true]);
    assert.equal(t.title, RISCV_STRINGS.design.tables[t.id].title);
    assert.ok(t.note);
    for (const it of t.items) assert.deepEqual(Object.keys(it.cells).sort(), t.fields.map((f) => f.key).sort(), 'every field has a cell');
  }
  const main = table(kit, d, 'main_decoder');
  assert.deepEqual(main.fields.map((f) => f.key), ['class', 'op', 'RegWrite', 'ImmSel', 'ALUSrc', 'MemWrite', 'ResultSel', 'Branch', 'Jump', 'ALUOp', 'TargetSrc']);
  assert.deepEqual(main.fields.slice(0, 2).map((f) => [f.kind, f.width]), [['text', undefined], ['number', 7]]);
  assert.deepEqual(main.fields.slice(2).map((f) => [f.kind, f.width, f.allowX]), [['bits', 1, true], ['bits', 3, true], ['bits', 1, true], ['bits', 1, true], ['bits', 2, true], ['bits', 1, true], ['bits', 1, true], ['bits', 2, true], ['bits', 1, true]]);
  assert.deepEqual(main.items[0].cells, { class: 'R', op: '51', RegWrite: '1', ImmSel: 'xxx', ALUSrc: '0', MemWrite: '0', ResultSel: '00', Branch: '0', Jump: '0', ALUOp: '10', TargetSrc: 'x' });
  assert.equal(main.items[0].label, 'R');
  const alu = table(kit, d, 'alu_decoder');
  assert.deepEqual(alu.fields.map((f) => [f.key, f.kind, f.width]), [['ALUOp', 'bits', 2], ['is_rtype', 'bits', 1], ['funct3', 'bits', 3], ['instr30', 'bits', 1], ['ALUCtrl', 'bits', 4], ['used_by', 'text', undefined]]);
  assert.deepEqual(alu.items[4].cells, { ALUOp: '10', is_rtype: '1', funct3: '000', instr30: '1', ALUCtrl: '1000', used_by: 'sub' });
  const br = table(kit, d, 'branch_cond');
  assert.deepEqual(br.fields.map((f) => [f.key, f.kind, f.width, f.allowX]), [['funct3', 'bits', 3, false], ['BranchTaken', 'text', undefined, undefined], ['instr', 'text', undefined, undefined]]);
  assert.deepEqual(br.items[1].cells, { funct3: '001', BranchTaken: '~zero', instr: 'bne' });
  assert.ok(br.fields[1].note, 'the expression says what it may be');
  assert.deepEqual(kit.tables({}), [], 'a design without tables has none to edit');
  assert.deepEqual(kit.tables({ hardware: { components: [{ type: 'table_decoder', params: { table: 'nope' } }], tables: {} } }), []);
});

test('kit.edit set: a cell of each kind changes a copy and nothing else; the input is never mutated', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  const before = kit.serialise(d);
  const a = kit.edit(d, { type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: '1001' });
  assert.equal(kit.serialise(d), before, 'the input is untouched');
  assert.notEqual(a, d);
  assert.equal(a.hardware.tables.alu_decoder[4].ALUCtrl, '1001');
  assert.equal(a.hardware.tables.alu_decoder[3].ALUCtrl, d.hardware.tables.alu_decoder[3].ALUCtrl);
  // a signal of a column is in the column's values; the opcode is a number (decimal, 0x or 0b), the class text
  let m = kit.edit(d, { type: 'set', table: 'main_decoder', item: 0, field: 'RegWrite', value: '0' });
  assert.equal(m.hardware.tables.main_decoder.columns[0].values.RegWrite, '0');
  m = kit.edit(m, { type: 'set', table: 'main_decoder', item: 0, field: 'op', value: '0x33' });
  assert.equal(m.hardware.tables.main_decoder.columns[0].op, 51);
  m = kit.edit(m, { type: 'set', table: 'main_decoder', item: 0, field: 'op', value: '0b0110011' });
  assert.equal(m.hardware.tables.main_decoder.columns[0].op, 51);
  m = kit.edit(m, { type: 'set', table: 'main_decoder', item: 0, field: 'op', value: ' 99 ' });
  assert.equal(m.hardware.tables.main_decoder.columns[0].op, 99);
  m = kit.edit(m, { type: 'set', table: 'main_decoder', item: 0, field: 'class', value: ' register ' });
  assert.equal(m.hardware.tables.main_decoder.columns[0].class, 'register');
  const b = kit.edit(d, { type: 'set', table: 'branch_cond', item: 0, field: 'BranchTaken', value: '~ltu' });
  assert.equal(b.hardware.tables.branch_cond[0].BranchTaken, '~ltu');
  assert.deepEqual(kit.edit(d, { type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: '1000' }), d, 'the same value is the same design');
  assert.equal(kit.serialise(d), before);
});

test('kit.edit refusals: unknown table, item or field, a bit string with other characters or another width, x where the field has none, a number that is not whole or does not fit, a text of two lines, an unknown change', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  const E = RISCV_STRINGS.design.edit;
  const set = (table, item, field, value) => () => kit.edit(d, { type: 'set', table, item, field, value });
  assert.throws(set('nope', 0, 'a', '0'), { message: E.noTable('nope') });
  assert.throws(set('signals', 0, 'a', '0'), { message: E.noTable('signals') }, 'a table that is not a decoder\'s is not editable');
  assert.throws(set('alu_decoder', 14, 'ALUCtrl', '0000'), { message: E.noItem('alu_decoder', '14') });
  assert.throws(set('alu_decoder', -1, 'ALUCtrl', '0000'), /no item -1/);
  assert.throws(set('alu_decoder', 1.5, 'ALUCtrl', '0000'), /no item 1.5/);
  assert.throws(set('alu_decoder', '1', 'ALUCtrl', '0000'), /no item 1/);
  assert.throws(set('alu_decoder', 0, 'nope', '0000'), { message: E.noField('alu_decoder', 'nope') });
  assert.throws(set('alu_decoder', 0, 'ALUCtrl', '00200'), { message: E.bitsChars('ALUCtrl', true) });
  assert.throws(set('alu_decoder', 0, 'ALUCtrl', '000'), { message: E.bitsWidth('ALUCtrl', 4, 3) });
  assert.throws(set('alu_decoder', 0, 'ALUCtrl', '00000'), { message: E.bitsWidth('ALUCtrl', 4, 5) });
  assert.throws(set('alu_decoder', 0, 'ALUCtrl', 'XXXX'), { message: E.bitsChars('ALUCtrl', true) }, 'capital X is not x');
  assert.throws(set('alu_decoder', 0, 'ALUCtrl', 5), { message: E.notText });
  assert.throws(set('branch_cond', 0, 'funct3', '00x'), { message: E.bitsChars('funct3', false) }, 'the select value has no x');
  assert.throws(set('main_decoder', 0, 'op', 'abc'), { message: E.number('Opcode') });
  assert.throws(set('main_decoder', 0, 'op', '-1'), /whole number/);
  assert.throws(set('main_decoder', 0, 'op', '1.5'), /whole number/);
  assert.throws(set('main_decoder', 0, 'op', ''), /whole number/);
  assert.throws(set('main_decoder', 0, 'op', '128'), { message: E.numberRange('Opcode', 7) });
  assert.throws(set('main_decoder', 0, 'op', '0x80'), /fit in 7 bits/);
  assert.throws(set('main_decoder', 0, 'class', 'a\nb'), /one line/);
  assert.throws(() => kit.edit(d, { type: 'frob', table: 'alu_decoder' }), { message: E.op('frob') });
  assert.throws(() => kit.edit(d, null), /Unknown change/);
  assert.throws(() => kit.edit({}, { type: 'add', table: 'alu_decoder' }), /no editable table/);
  assert.equal(kit.serialise(d), kit.serialise(await kit.shipped()), 'nothing was changed by the refusals');
});

test('kit.edit add / remove / move: a new row or column is all x (a column: opcode 0, no class), at the end or at a position; remove and move keep the rest; the last item cannot be removed', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  const before = kit.serialise(d);
  const rows = (x, id) => x.hardware.tables[id];
  let a = kit.edit(d, { type: 'add', table: 'alu_decoder' });
  assert.equal(rows(a, 'alu_decoder').length, 15);
  assert.deepEqual(rows(a, 'alu_decoder')[14], { ALUOp: 'xx', is_rtype: 'x', funct3: 'xxx', instr30: 'x', ALUCtrl: 'xxxx', used_by: '' });
  a = kit.edit(d, { type: 'add', table: 'alu_decoder', at: 0 });
  assert.equal(rows(a, 'alu_decoder')[0].ALUCtrl, 'xxxx');
  assert.equal(rows(a, 'alu_decoder')[1].used_by, 'lw, sw: add');
  assert.deepEqual(rows(kit.edit(d, { type: 'add', table: 'branch_cond' }), 'branch_cond')[6], { funct3: '000', BranchTaken: '', instr: '' }, 'no x in a select: zeros');
  const col = kit.edit(d, { type: 'add', table: 'main_decoder', at: 3 }).hardware.tables.main_decoder.columns[3];
  assert.deepEqual(col, { class: '', op: 0, values: { RegWrite: 'x', ImmSel: 'xxx', ALUSrc: 'x', MemWrite: 'x', ResultSel: 'xx', Branch: 'x', Jump: 'x', ALUOp: 'xx', TargetSrc: 'x' } });
  for (const at of [-1, 15, 1.5, '2']) assert.throws(() => kit.edit(d, { type: 'add', table: 'alu_decoder', at }), /outside the table/);
  // remove
  const r = kit.edit(d, { type: 'remove', table: 'alu_decoder', item: 4 });
  assert.deepEqual(rows(r, 'alu_decoder').map((x) => x.used_by), rows(d, 'alu_decoder').map((x) => x.used_by).filter((u) => u !== 'sub'));
  assert.throws(() => kit.edit(d, { type: 'remove', table: 'alu_decoder', item: 14 }), /no item 14/);
  let one = d;
  for (let i = 0; i < 5; i++) one = kit.edit(one, { type: 'remove', table: 'branch_cond', item: 0 });
  assert.equal(rows(one, 'branch_cond').length, 1);
  assert.throws(() => kit.edit(one, { type: 'remove', table: 'branch_cond', item: 0 }), /at least one entry/);
  // move
  const names = (x) => rows(x, 'alu_decoder').map((y) => y.used_by);
  const mv = kit.edit(d, { type: 'move', table: 'alu_decoder', item: 4, to: 0 });
  assert.deepEqual(names(mv), ['sub', ...names(d).filter((u) => u !== 'sub')]);
  assert.deepEqual(names(kit.edit(mv, { type: 'move', table: 'alu_decoder', item: 0, to: 4 })), names(d), 'and back');
  assert.deepEqual(names(kit.edit(d, { type: 'move', table: 'alu_decoder', item: 2, to: 2 })), names(d));
  assert.throws(() => kit.edit(d, { type: 'move', table: 'alu_decoder', item: 0, to: 14 }), /no item 14/);
  assert.throws(() => kit.edit(d, { type: 'move', table: 'alu_decoder', item: 14, to: 0 }), /no item 14/);
  const cm = kit.edit(d, { type: 'move', table: 'main_decoder', item: 8, to: 0 }).hardware.tables.main_decoder.columns;
  assert.equal(cm[0].class, d.hardware.tables.main_decoder.columns[8].class);
  assert.equal(kit.serialise(d), before, 'the input is never mutated');
});

test('kit.edit isa: sorted and unique; a mnemonic the design does not know is refused; one the design already declares may stay; an empty list is accepted (validate says no-isa)', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  const choices = kit.isaChoices();
  assert.deepEqual(choices, [...choices].sort());
  assert.deepEqual(new Set(choices), RV32I_ISA, 'the RV32I base instructions');
  assert.ok(!choices.includes('mul'), 'no multiplier: a table edit cannot add one');
  assert.notEqual(kit.isaChoices(), kit.isaChoices(), 'a fresh list');
  const a = kit.edit(d, { type: 'isa', isa: ['xor', 'add', 'xor', 'addi'] });
  assert.deepEqual(a.hardware.isa, ['add', 'addi', 'xor']);
  assert.deepEqual(d.hardware.isa, [...d.hardware.isa].sort(), 'the input is untouched');
  assert.ok(d.hardware.isa.length > 3);
  assert.throws(() => kit.edit(d, { type: 'isa', isa: ['add', 'mul'] }), { message: RISCV_STRINGS.design.edit.isaUnknown('mul') });
  assert.throws(() => kit.edit(d, { type: 'isa', isa: ['add', 7] }), /not an instruction/);
  assert.throws(() => kit.edit(d, { type: 'isa', isa: 'add' }), { message: RISCV_STRINGS.design.edit.isaList });
  const odd = kit.edit(d, { type: 'isa', isa: [...d.hardware.isa] });
  odd.hardware.isa = [...odd.hardware.isa, 'bxx'].sort();
  assert.deepEqual(kit.edit(odd, { type: 'isa', isa: ['add', 'bxx'] }).hardware.isa, ['add', 'bxx'], 'a mnemonic already declared stays declarable');
  assert.throws(() => kit.edit(d, { type: 'isa', isa: ['add', 'bxx'] }), /not an instruction/);
  const none = kit.edit(d, { type: 'isa', isa: [] });
  assert.deepEqual(codes(kit.validate(none)), ['error no-isa']);
  assert.equal(kit.validate(none)[0].field, 'isa');
  assert.deepEqual(kit.validate(a).filter((p) => p.severity === 'error'), [], 'a shorter instruction set is a valid design');
});

test('add then validate: what an all-x or all-zero new row or column is told by the design check (the problem is at its item)', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  const probs = (id) => kit.validate(kit.edit(d, { type: 'add', table: id })).filter((p) => p.table === id);
  // ALU decoder: an all-x row matches every input: it conflicts with each row that gives another ALUCtrl (error) and repeats the others (warning)
  const alu = probs('alu_decoder');
  assert.ok(alu.every((p) => p.row === 14 && Number.isInteger(p.otherRow)));
  assert.deepEqual([...new Set(alu.filter((p) => p.code === 'conflicting-rows').map((p) => p.otherRow))].sort((x, y) => x - y), [1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.deepEqual(alu.filter((p) => p.code === 'redundant-row').map((p) => [p.severity, p.otherRow]), [['warning', 0], ['warning', 2], ['warning', 3]]);
  // main decoder: opcode 0 is not a 32-bit opcode, at the new column's opcode cell
  assert.deepEqual(probs('main_decoder').map((p) => [p.code, p.column, p.field]), [['table-not-rv32-opcode', 9, 'op']]);
  // branch condition: funct3 0 repeats beq's, and the empty expression is not a flag
  assert.deepEqual(probs('branch_cond').map((p) => [p.code, p.row, p.field]).sort(), [['table-bad-expression', 6, 'BranchTaken'], ['table-duplicate-select', 6, 'funct3']]);
});

test('a conflicting ALU-decoder row: making the addi row match R-type rows too gives conflicting-rows at the later row (with the row it conflicts with), and a redundant-row warning where the outputs agree', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  assert.deepEqual(kit.validate(d), [], 'the standard design has no problem');
  const e = kit.edit(d, { type: 'set', table: 'alu_decoder', item: 2, field: 'is_rtype', value: 'x' });
  const p = kit.validate(e).filter((x) => x.table === 'alu_decoder');
  assert.deepEqual(p.map((x) => [x.severity, x.code, x.row, x.otherRow]), [['warning', 'redundant-row', 3, 2], ['error', 'conflicting-rows', 4, 2]]);
  assert.deepEqual(problemCell(p[1], kit.tables(e)), { table: 'alu_decoder', item: 4, field: null });
  // and fixing it by another edit clears the problem
  assert.deepEqual(kit.validate(kit.edit(e, { type: 'set', table: 'alu_decoder', item: 2, field: 'is_rtype', value: '0' })), []);
});

test('problemCell: a problem names the item (row of a table of rows, column of a table of columns) and the field, or no cell', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  const ts = kit.tables(d);
  assert.deepEqual(problemCell({ table: 'alu_decoder', row: 3, field: 'ALUCtrl' }, ts), { table: 'alu_decoder', item: 3, field: 'ALUCtrl' });
  assert.deepEqual(problemCell({ table: 'main_decoder', column: 2, field: 'op' }, ts), { table: 'main_decoder', item: 2, field: 'op' });
  assert.deepEqual(problemCell({ table: 'main_decoder', column: 2 }, ts), { table: 'main_decoder', item: 2, field: null });
  assert.equal(problemCell({ table: 'main_decoder', row: 2 }, ts), null, 'a row is not a column of the main decoder');
  assert.equal(problemCell({ table: 'alu_decoder', column: 2 }, ts), null);
  assert.deepEqual(problemCell({ table: 'alu_decoder', row: 3, field: 'nope' }, ts), { table: 'alu_decoder', item: 3, field: null }, 'an unknown field marks the item');
  assert.equal(problemCell({ table: 'alu_decoder', row: 14, field: 'ALUCtrl' }, ts), null, 'beyond the table');
  assert.equal(problemCell({ table: 'alu_decoder' }, ts), null);
  assert.equal(problemCell({ table: 'nope', row: 0 }, ts), null);
  assert.equal(problemCell({ component: 'alu', code: 'unconnected-output' }, ts), null);
  assert.equal(problemCell(null, ts), null);
  // every table problem of a design with edits in each table lands on an item of the editor
  let e = kit.edit(d, { type: 'add', table: 'main_decoder' });
  e = kit.edit(e, { type: 'add', table: 'alu_decoder' });
  e = kit.edit(e, { type: 'add', table: 'branch_cond' });
  const probs = kit.validate(e).filter((p) => p.table !== undefined);
  assert.ok(probs.length > 5);
  for (const p of probs) assert.ok(problemCell(p, kit.tables(e)), `${p.code} row ${p.row} column ${p.column}`);
});

test('model.edit: one undoable step; a refused edit changes nothing and says why; an edited design with errors is kept and shown, not hidden', async () => {
  const storage = memory();
  const ws = await open(storage);
  assert.equal(ws.canEdit, true);
  assert.deepEqual(ws.tables().map((t) => t.id), ['main_decoder', 'alu_decoder', 'branch_cond']);
  assert.equal(ws.isaChoices().length, 41);
  let changes = 0;
  ws.onChange = () => { changes += 1; };
  const bad = ws.edit({ type: 'set', table: 'alu_decoder', item: 0, field: 'ALUCtrl', value: '12' });
  assert.equal(bad.ok, false);
  assert.match(bad.message, /only 0, 1 and x may be written/);
  assert.equal(changes, 0);
  assert.equal(ws.edited, false);
  assert.equal(ws.canUndo, false);
  assert.deepEqual(ws.edit({ type: 'add', table: 'alu_decoder' }), { ok: true });
  assert.equal(changes, 1);
  assert.equal(ws.edited, true);
  assert.ok(ws.errors.length > 0 && ws.errors.every((p) => p.table === 'alu_decoder'), 'the conflicts are the working design\'s problems');
  assert.equal(JSON.parse(storage.m.get(workingKey(ENTRY))).hardware.tables.alu_decoder.length, 15, 'kept in storage with its errors');
  assert.equal(ws.working().edited, true);
  const kept = await open(storage);
  assert.equal(kept.edited, true, 'and restored after a reload');
  assert.ok(kept.errors.length > 0);
  // a kit without the editor: nothing to edit, a refusal, the history still works for files
  const plain = await open();
  const kit = plain.kit;
  plain.kit = { ...kit, tables: undefined, edit: undefined, isaChoices: undefined };
  assert.equal(plain.canEdit, false);
  assert.deepEqual(plain.tables(), []);
  assert.deepEqual(plain.isaChoices(), []);
  assert.equal(plain.edit({ type: 'add', table: 'alu_decoder' }).ok, false);
});

test('undo and redo: every change of the working design is a step (edits, an opened file, a link, a revert, a restore); redo is cleared by a new change; the history is bounded', async () => {
  const ws = await open();
  const base = ws.kit.serialise(ws.design);
  let changes = 0;
  ws.onChange = () => { changes += 1; };
  assert.equal(ws.undo(), false);
  assert.equal(ws.redo(), false);
  assert.equal(changes, 0, 'nothing to undo: no change');
  ws.edit({ type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: '1001' });
  ws.edit({ type: 'set', table: 'branch_cond', item: 0, field: 'BranchTaken', value: 'lt' });
  const two = ws.kit.serialise(ws.design);
  assert.equal(changes, 2);
  assert.equal(ws.undo(), true);
  assert.equal(ws.design.hardware.tables.branch_cond[0].BranchTaken, 'zero');
  assert.equal(ws.edited, true);
  assert.equal(ws.undo(), true);
  assert.equal(ws.kit.serialise(ws.design), base);
  assert.equal(ws.edited, false, 'undone to the standard design: not edited');
  assert.equal(ws.canUndo, false);
  assert.equal(ws.canRedo, true);
  assert.equal(changes, 4);
  assert.equal(ws.redo(), true);
  assert.equal(ws.redo(), true);
  assert.equal(ws.kit.serialise(ws.design), two);
  assert.equal(ws.redo(), false);
  // a new change clears redo
  ws.undo();
  ws.edit({ type: 'isa', isa: ['add', 'addi'] });
  assert.equal(ws.canRedo, false);
  // the same design is not a step
  const before = ws.past.length;
  ws.edit({ type: 'isa', isa: ['add', 'addi'] });
  assert.equal(ws.past.length, before);
  // storage follows undo
  ws.undo();
  ws.undo();
  ws.undo();
  assert.equal(ws.edited, false);
  assert.equal(ws.storage.get(workingKey(ENTRY)), '', 'back at the standard design: nothing kept');
  // an opened file, a link, a revert and a restore are steps too
  const a = ws.kit.edit(ws.base, { type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: '1001' });
  const b = ws.kit.edit(ws.base, { type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: '1010' });
  assert.equal(ws.openText(ws.kit.serialise(a)).ok, true);
  assert.equal(ws.openText(ws.kit.serialise(b)).ok, true);
  assert.equal(ws.undo(), true);
  assert.deepEqual(ws.design, a, 'undo takes back the opened file');
  assert.equal(ws.redo(), true);
  ws.revert();
  assert.equal(ws.edited, false);
  assert.equal(ws.undo(), true);
  assert.deepEqual(ws.design, b, 'undo takes back the revert');
  ws.revert(); // again, so that the edited design b is the previous one to restore
  assert.equal(ws.restorePrevious().ok, true);
  assert.deepEqual(ws.design, b);
  assert.equal(ws.undo(), true);
  assert.equal(ws.edited, false, 'undo takes back the restore');
  assert.equal(ws.redo(), true);
  assert.deepEqual(ws.design, b);
  const link = ws.fromOverlay({ base: ENTRY.id, ...ws.kit.overlay(a, ws.base) });
  assert.equal(ws.adopt(link.design, { run: true }), true);
  assert.deepEqual(ws.design, a);
  assert.equal(ws.undo(), true);
  assert.deepEqual(ws.design, b, 'undo takes back the link');
  // undo and redo pass their options to onChange and never carry `run`
  let opts = null;
  ws.onChange = (o) => { opts = o; };
  ws.undo();
  assert.deepEqual(opts, {});
});

test('undo history bound: UNDO_LIMIT steps, the oldest dropped; redo is bounded likewise', async () => {
  const ws = await open();
  assert.equal(UNDO_LIMIT, 100);
  const first = ws.kit.serialise(ws.design);
  for (let i = 0; i < UNDO_LIMIT + 5; i++) ws.edit({ type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: i % 2 ? '1000' : '1001' });
  assert.equal(ws.past.length, UNDO_LIMIT);
  let n = 0;
  while (ws.undo()) n += 1;
  assert.equal(n, UNDO_LIMIT);
  assert.equal(ws.future.length, UNDO_LIMIT);
  assert.notEqual(ws.kit.serialise(ws.design), first, 'the first five steps could not be taken back: the design is not the standard one');
  assert.equal(ws.edited, true);
  n = 0;
  while (ws.redo()) n += 1;
  assert.equal(n, UNDO_LIMIT);
  assert.equal(ws.design.hardware.tables.alu_decoder[4].ALUCtrl, '1001' /* the last of the UNDO_LIMIT + 5 edits is an even one */);
});

test('round trip: an edit of each kind, saved to a file and opened in another workspace, is the same design (and saves the same bytes); a design with an error is not accepted from a file', async () => {
  const ws = await open();
  ws.edit({ type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: '1001' });
  ws.edit({ type: 'set', table: 'main_decoder', item: 1, field: 'class', value: 'immediate ALU' });
  ws.edit({ type: 'add', table: 'branch_cond' });
  ws.edit({ type: 'set', table: 'branch_cond', item: 6, field: 'funct3', value: '010' });
  ws.edit({ type: 'set', table: 'branch_cond', item: 6, field: 'BranchTaken', value: '~ltu' });
  ws.edit({ type: 'move', table: 'branch_cond', item: 6, to: 2 });
  ws.edit({ type: 'remove', table: 'main_decoder', item: 8 });
  ws.edit({ type: 'isa', isa: ws.design.hardware.isa.filter((m) => m !== 'sra') });
  assert.deepEqual(ws.errors, [], codes(ws.problems).join());
  const f = ws.saveFile();
  const other = await open();
  assert.equal(other.openText(f.text).ok, true);
  assert.deepEqual(other.design, ws.design);
  assert.equal(other.saveFile().text, f.text);
  // an erroneous design is saved (the student's work) but a file with an error is not opened
  ws.edit({ type: 'add', table: 'alu_decoder' });
  assert.ok(ws.errors.length > 0);
  const third = await open();
  const r = third.openText(ws.saveFile().text);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'invalid');
  assert.ok(r.problems.every((p) => p.table === 'alu_decoder'));
  assert.equal(third.edited, false);
});

test('a link\'s overlay of an edited table rebuilds the same design; an instruction-set edit travels; an edit outside the tables (a name) is not carried', async () => {
  const ws = await open();
  ws.edit({ type: 'set', table: 'alu_decoder', item: 4, field: 'ALUCtrl', value: '1001' });
  ws.edit({ type: 'add', table: 'branch_cond' });
  ws.edit({ type: 'set', table: 'branch_cond', item: 6, field: 'funct3', value: '010' });
  ws.edit({ type: 'set', table: 'branch_cond', item: 6, field: 'BranchTaken', value: 'zero' });
  ws.edit({ type: 'isa', isa: ws.design.hardware.isa.filter((m) => m !== 'sra') });
  const o = ws.overlay();
  assert.deepEqual(Object.keys(o.tables).sort(), ['alu_decoder', 'branch_cond']);
  assert.ok(Array.isArray(o.isa) && !o.isa.includes('sra'));
  const link = JSON.parse(JSON.stringify(o));
  const r = ws.fromOverlay(link);
  assert.equal(r.ok, true);
  assert.deepEqual(r.design, ws.design);
  assert.equal(ws.kit.serialise(r.design), ws.kit.serialise(ws.design));
  ws.setDesign({ ...ws.design, hardware: { ...ws.design.hardware, name: 'renamed' } });
  assert.equal(ws.overlay(), false, 'a name is not in the link: the console says to save the file');
});

test('the strings: the editor\'s interface text is the shell\'s (British English, "the standard design", never "the book")', () => {
  const walk = (o, out = []) => { for (const v of Object.values(o)) { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') walk(v, out); } return out; };
  const ED = STRINGS.designWs.editor;
  const texts = [...walk(ED), ED.add('row'), ED.moveBack('row'), ED.moveBack('column'), ED.moveForward('column'), ED.tableCount('T', 1, 'row'), ED.itemName('row', 1, 'add'),
    ED.saved('f', 'row 1', 'x'), ED.added('row', 1), ED.removed('row', 1), ED.moved('row', 1, 2), ED.bitsOnly(true), ED.bitsOnly(false), ED.isaCount(1), ED.isaToggled('add', true)];
  for (const t of texts) assert.ok(!/\bbook\b/i.test(t) && !/\b(color|behavior)\b/.test(t), t);
  assert.equal(ED.moveBack('row'), 'Move row up');
  assert.equal(ED.moveForward('column'), 'Move column right');
  assert.equal(STRINGS.designWs.undo, 'Undo');
});

test('size: the design workspace\'s five modules (DS-4 step 5: and the datapath editor) are shipped only for an architecture whose descriptor declares `designs`; the page imports them only where there are designs', async () => {
  assert.deepEqual([...DESIGN_WORKSPACE_MODULES], ['src/shell/design-workspace.js', 'src/ui/design-workspace.js', 'src/ui/design-table-editor.js', 'src/ui/design-fields.js', 'src/ui/design-graph-editor.js', 'src/ui/design-tabs.js', 'src/ui/design-rtl.js', 'src/ui/design-imported.js']); // DS-5 steps 1 and 4: the RTL tab, imported RTL
  const declared = {};
  for (const a of registry()) {
    if (!a.content) continue;
    const { descriptor } = await ARCHITECTURES[a.id]();
    declared[a.id] = descriptor.designs !== undefined;
    const { files, overrides } = archFiles(a.id);
    for (const m of DESIGN_WORKSPACE_MODULES) {
      assert.equal(files.includes(m), declared[a.id], `${a.id}: ${m}`);
      assert.equal(overrides[m], declared[a.id] ? undefined : null, `${a.id}: ${m} is ${declared[a.id] ? 'shipped as it is' : 'left out'}`);
    }
  }
  assert.deepEqual(Object.keys(declared).filter((k) => declared[k]), ['riscv', 'sap-1'], 'RISC-V and (DS-4) SAP-1 declare designs');
  // the offline page of an architecture without designs holds none of them; its import is only ever run where there are designs
  const { files, overrides } = archFiles('pico2');
  const { html, mainModules } = buildOffline(ROOT, { files, version: '0.0.0-test', overrides });
  assert.ok(mainModules.every((p) => !DESIGN_WORKSPACE_MODULES.includes(p)));
  for (const m of DESIGN_WORKSPACE_MODULES) assert.ok(!html.includes(`__defs["${m}"]`), m);
  assert.ok(!html.includes('DesignTableEditor'));
  const rv = archFiles('riscv');
  const rvPage = buildOffline(ROOT, { files: rv.files, version: '0.0.0-test', overrides: rv.overrides });
  for (const m of DESIGN_WORKSPACE_MODULES) assert.ok(rvPage.html.includes(`__defs["${m}"]`), m);
  const main = readFileSync(join(ROOT, 'src/main.js'), 'utf8');
  assert.ok(main.includes('DESIGN_FILES = (arch.designs?.files ?? [])') && main.includes("import('./ui/design-workspace.js')"));
});
