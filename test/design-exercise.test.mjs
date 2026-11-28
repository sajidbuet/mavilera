// design-exercise.test.mjs -- the design exercise of Design Studio DS-2 step 5 (WS-F-156; contract v16 draft): the exercise file (the
// risc-vista-exercise format with a design and check programs), the lab-subset design it opens (the standard single-cycle design
// without sra and srai), "Check design" (src/arch/riscv/design-check.js checkExerciseDesign, reached by the descriptor's
// exercises.checkDesign) and the DS-2 exit criterion: an RV32I instruction missing from the Chapter 6 subset is added by editing tables
// only, and the run is equal to the instruction-level simulator. The edits are made through DesignKit.edit operations (the table
// editor's own, DesignWorkspace.edit), never by swapping a file. The browser side is checked by tools/hdl-smoke.mjs.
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
import { parseExercise, EXERCISE_FORMAT } from '../src/core/exercise.js';
import { assembleForDesign, REFERENCE_PROFILE } from '../src/arch/riscv/design-check.js';
import { Hart } from '../src/core/iss.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { buildFiles, standardDesign } from '../tools/make-design-exercise.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => {
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const RAW = read('content/designs/exercises/add-sra.json');
const INDEX = read('content/designs/exercises/index.json');
const ENTRY = { ...riscv.designs.files[0], load: () => createKit(BASE) };
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const clone = (v) => JSON.parse(JSON.stringify(v));
const check = (design, ex) => riscv.exercises.checkDesign(design, ex);

/** A workspace that holds the exercise's design, as opening the exercise makes it (adopt, as a link's design is). */
async function opened() {
  const ws = await DesignWorkspace.create(ENTRY, { storage: memory(), fileKind: riscv.designs.fileKind });
  const ex = parseExercise(clone(RAW));
  const r = ws.fromOverlay(ex.design);
  assert.equal(r.ok, true, JSON.stringify(r));
  ws.adopt(r.design, { run: true });
  return { ws, ex };
}
const ok = (r) => assert.deepEqual(r, { ok: true });

/** The edits a student makes (the editor's operations): the instructions into the list, and the row into the ALU decoder. */
const ISA_OP = (ws) => ({ type: 'isa', isa: [...ws.design.hardware.isa, 'sra', 'srai'] });
function addRow(ws, cells = {}) {
  const n = ws.design.hardware.tables.alu_decoder.length;
  ok(ws.edit({ type: 'add', table: 'alu_decoder' }));
  const row = { ALUOp: '10', is_rtype: 'x', funct3: '101', instr30: '1', ALUCtrl: '1101', used_by: 'sra, srai', ...cells };
  for (const [field, value] of Object.entries(row)) ok(ws.edit({ type: 'set', table: 'alu_decoder', item: n, field, value }));
}

// ---- the file ---------------------------------------------------------------------------------------------------------------

test('the exercise file reads: a design as base id and overlay, a task, check programs; it is a risc-vista-exercise of version 1', () => {
  assert.equal(RAW.format, EXERCISE_FORMAT);
  assert.equal(RAW.version, 1);
  const ex = parseExercise(clone(RAW));
  assert.equal(ex.title, 'Add sra and srai to the processor');
  assert.ok(ex.task.length > 100 && /Check design/.test(ex.task));
  assert.equal(ex.lang, 'asm');
  assert.deepEqual(ex.tests, [], 'no tests of the editor\'s program: the checks are of the design');
  assert.equal(ex.design.base, 'riscv-single');
  assert.deepEqual(Object.keys(ex.design.tables), ['alu_decoder']);
  assert.equal(ex.checks.length, 5);
  for (const c of ex.checks) assert.ok(c.name && /halt:\s+jal\s+x0, halt/.test(c.source) && c.limit === 20_000, c.name);
  // the base it names is a design file of the descriptor, and the index lists the exercise
  assert.ok(riscv.designs.files.some((f) => f.id === ex.design.base));
  // the index lists this exercise first (the pipelined and multicycle ones follow: test/hdl-design-exercises.test.mjs)
  assert.equal(INDEX.exercises[0].file, 'add-sra.json');
  assert.ok(INDEX.groups[INDEX.exercises[0].group]);
  assert.equal(INDEX.exercises[0].title, RAW.title);
  assert.equal(INDEX.exercises[0].base, 'riscv-single');
});

test('the shipped files are what tools/make-design-exercise.mjs writes from the standard design (they cannot drift from it)', async () => {
  for (const [name, obj] of Object.entries(await buildFiles())) assert.deepEqual(read(`content/designs/exercises/${name}`), obj, name);
});

test('a malformed exercise is refused with a message that names the problem', () => {
  const bad = (patch, re) => assert.throws(() => parseExercise({ ...clone(RAW), ...patch }), re);
  bad({ design: 'riscv-single' }, /"design" must be an object/);
  bad({ design: { tables: {} } }, /needs "base"/);
  bad({ design: { base: 'a b' } }, /needs "base"/);
  bad({ design: { base: 'riscv-single', tables: [] } }, /tables must be an object/);
  bad({ design: { base: 'riscv-single', isa: 'add' } }, /instruction set must be a list/);
  bad({ design: { base: 'riscv-single', isa: [1] } }, /instruction set must be a list/);
  bad({ checks: 'x' }, /"checks" must be a list/);
  bad({ checks: [{ name: 'no source' }] }, /check 1 needs a "source"/);
  bad({ checks: [{ source: '   ' }] }, /check 1 needs a "source"/);
  bad({ checks: [{ source: 'halt: jal x0, halt', limit: 0 }] }, /limit must be a whole number above 0/);
  bad({ checks: [] }, /neither tests nor checks/);
  bad({ lang: 'c' }, /assembly programs only/);
  bad({ tests: 'x' }, /tests of the exercise must be a list/);
  const { design: _d, ...noDesign } = clone(RAW);
  assert.throws(() => parseExercise(noDesign), /checks but no design/);
  assert.throws(() => parseExercise({ ...noDesign, checks: undefined }), /has no tests/, 'an exercise without a design still needs its tests');
  // an ordinary exercise is unchanged: no design, no checks
  const plain = parseExercise({ format: EXERCISE_FORMAT, version: 1, title: 't', tests: [{ expect: { registers: { a0: 1 } } }] });
  assert.equal(plain.design, null);
  assert.deepEqual(plain.checks, []);
});

test('an exercise with a design may have tests as well, and a design without checks needs the tests', () => {
  const tests = [{ name: 't', expect: { registers: { a0: 1 } } }];
  assert.equal(parseExercise({ ...clone(RAW), tests }).tests.length, 1);
  const { checks: _c, ...nochecks } = clone(RAW);
  assert.throws(() => parseExercise(nochecks), /neither tests nor checks/);
  assert.equal(parseExercise({ ...nochecks, tests }).checks.length, 0);
});

// ---- the lab-subset design ------------------------------------------------------------------------------------------------------

test('the overlay rebuilds a valid design without sra and srai: no row for them in the ALU decoder, none in the instruction set; nothing else differs', async () => {
  const kit = await createKit(BASE);
  const std = await kit.shipped();
  const ex = parseExercise(clone(RAW));
  const lab = kit.rebuild(std, ex.design);
  assert.deepEqual(kit.validate(lab), [], 'no error and no warning');
  assert.equal(std.hardware.tables.alu_decoder.length, 14);
  assert.equal(lab.hardware.tables.alu_decoder.length, 13);
  assert.ok(!lab.hardware.tables.alu_decoder.some((r) => /sra/.test(r.used_by) || r.ALUCtrl === '1101'));
  assert.deepEqual(std.hardware.isa.filter((m) => !lab.hardware.isa.includes(m)), ['sra', 'srai']);
  assert.equal(lab.hardware.isa.length, std.hardware.isa.length - 2);
  // the overlay is exactly the ALU decoder and the instruction set: nothing of the main decoder, the branch table or the structure
  assert.deepEqual(Object.keys(kit.overlay(lab, std).tables), ['alu_decoder']);
  assert.deepEqual(kit.overlay(lab, std), { tables: ex.design.tables, isa: ex.design.isa });
  // the standard design is the one the exercise's own derivation starts from
  assert.deepEqual(standardDesign(), std);
  // and the design is the standard one after the two edits (the way back is only through the tables and the list)
  assert.notEqual(kit.serialise(lab), kit.serialise(std));
});

test('the design workspace takes the exercise\'s design as the working design with {run: true}, and keeps the edited one it replaces', async () => {
  const ws = await DesignWorkspace.create(ENTRY, { storage: memory(), fileKind: riscv.designs.fileKind });
  ok(ws.edit({ type: 'set', table: 'branch_cond', item: 0, field: 'instr', value: 'beq (mine)' }));
  assert.equal(ws.edited, true);
  const seen = [];
  ws.onChange = (o) => seen.push(o);
  const ex = parseExercise(clone(RAW));
  const r = ws.fromOverlay(ex.design);
  assert.equal(ws.adopt(r.design, { run: true }), true, 'the student\'s edited design was kept once');
  assert.deepEqual(seen, [{ run: true }]);
  assert.equal(ws.hasPrevious, true);
  assert.deepEqual(ws.errors, []);
  assert.equal(ws.design.hardware.isa.includes('sra'), false);
});

test('an overlay that does not fit its base is refused by the workspace, so the exercise is not opened', async () => {
  const ws = await DesignWorkspace.create(ENTRY, { storage: memory(), fileKind: riscv.designs.fileKind });
  const r = ws.fromOverlay({ base: 'riscv-single', tables: { no_such_table: [] } });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'overlay');
  assert.match(r.detail, /no_such_table/);
});

// ---- the programs themselves, on the simulator alone ---------------------------------------------------------------------------

test('the check programs halt on the instruction-level simulator and leave the values their comments give (they exercise sra and srai, with their edge cases)', () => {
  const std = standardDesign();
  const EXPECT = [
    [-32, -2, -1, 0x07fffffe, 50, 100],
    [-4, -8, -4],
    [-512, -1, -1, -1024, 128, 15, -1],
    [0xf8000000 | 0, -1, 0x08000000, 1, 0xf0000000 | 0],
    [6, 48, 24, 96, 24, 0, 1, 0],
  ];
  const ex = parseExercise(clone(RAW));
  ex.checks.forEach((c, i) => {
    assert.match(c.source, /\bsra\b|\bsrai\b/, `${c.name} uses an arithmetic shift`);
    const p = assembleForDesign(std, [{ name: 'c.s', text: c.source }]);
    assert.equal(p.ok && p.profileErrors.length === 0, true, c.name);
    const h = new Hart(p, { profile: REFERENCE_PROFILE });
    let n = 0;
    while (!h.halted && n++ < 1000) h.step();
    assert.equal(h.halted, true, `${c.name} halts`);
    assert.deepEqual(EXPECT[i].map((_, k) => h.mem.read(4 * k, 4) | 0), EXPECT[i].map((v) => v | 0), c.name);
  });
});

// ---- the view runs the design as it is now -----------------------------------------------------------------------------------

test('the single-cycle view makes a new model when one valid edited design replaces another (a cell edited while the design still builds runs at once)', async () => {
  const { SingleView } = await import('../src/arch/riscv/ui/single-view.js');
  const V = SingleView.prototype;
  const made = [];
  const design = (tag) => ({ tag, create: () => { const m = { tag, loaded: 0, load() { this.loaded += 1; } }; made.push(m); return m; } });
  const view = { designOn: true, pref: 'design', design: design('A'), usingDesign: false, ext: false, memsys: null, tables: {}, model: { load() {} }, loaded: false,
    flowCycle: 0, figure: '', figSel: { value: '' }, syncSource() {}, render() {}, canUseDesign: V.canUseDesign, newModel: V.newModel, load: V.load };
  view.load({ segments: [] });
  assert.deepEqual(made.map((m) => m.tag), ['A'], 'the first design: a model');
  view.load({ segments: [] }); // the same design again (a new program): the model is kept
  assert.deepEqual(made.map((m) => m.tag), ['A']);
  view.design = design('B'); // the next edit: another design object, also valid
  view.load({ segments: [] });
  assert.deepEqual(made.map((m) => m.tag), ['A', 'B'], 'another design: another model, not the one made from the design before');
  assert.equal(view.model.tag, 'B');
  view.load({ segments: [] }); // and that design again: kept
  assert.deepEqual(made.map((m) => m.tag), ['A', 'B']);
});

// ---- the check, and the DS-2 exit criterion ---------------------------------------------------------------------------------------

test('DS-2 exit criterion: the check programs FAIL on the lab subset and PASS after the table and instruction-set edits, made through the editor\'s operations only', async () => {
  const { ws, ex } = await opened();
  const total = (r) => r.programs.map((p) => p.compared);

  // 1. the lab subset: every program uses an instruction the design does not list, so none assembles for it
  let r = await check(ws.design, ex);
  assert.equal(r.checkable, true);
  assert.equal(r.ok, false);
  assert.equal(r.programs.length, 5);
  assert.deepEqual(r.programs.map((p) => p.pass), [false, false, false, false, false]);
  assert.ok(r.programs.every((p) => /is not in its instruction set/.test(p.summary) && /^does not assemble/.test(p.summary)), r.programs.map((p) => p.summary).join(' | '));
  assert.equal(r.compared, 0);

  // 2. the instruction set alone: the programs assemble and the hardware does the wrong thing at the first sra or srai
  ok(ws.edit(ISA_OP(ws)));
  r = await check(ws.design, ex);
  assert.deepEqual(r.programs.map((p) => p.pass), [false, false, false, false, false]);
  assert.ok(r.programs.every((p) => p.mismatch?.field === 'rdWdata' && ['sra', 'srai'].includes(p.mismatch.mnemonic)), JSON.stringify(r.programs.map((p) => p.mismatch)));

  // 3. the table row alone (undo the list first): the design computes the shift but the program is refused as unlisted
  assert.equal(ws.undo(), true);
  assert.equal(ws.design.hardware.isa.includes('sra'), false);
  addRow(ws);
  assert.deepEqual(ws.errors, [], 'the new row is a valid row');
  r = await check(ws.design, ex);
  assert.deepEqual(r.programs.map((p) => p.pass), [false, false, false, false, false]);
  assert.ok(r.programs.every((p) => /is not in its instruction set/.test(p.summary)));

  // 4. both: every program agrees with the simulator at every retired instruction
  ok(ws.edit(ISA_OP(ws)));
  assert.deepEqual(ws.problems, []);
  r = await check(ws.design, ex);
  assert.equal(r.checkable, true);
  assert.equal(r.ok, true, JSON.stringify(r.programs.map((p) => p.summary)));
  assert.deepEqual(r.programs.map((p) => p.pass), [true, true, true, true, true]);
  assert.deepEqual(total(r), [17, 10, 16, 12, 38], 'retired instructions compared, per program');
  assert.equal(r.compared, 93, 'retired instructions compared, in all');
  assert.ok(r.programs.every((p) => /agrees with the simulator at all \d+ retired instructions\.$/.test(p.summary)));
  assert.equal(ws.design.hardware.tables.alu_decoder.length, 14, 'the design has the standard design\'s 14 ALU decoder rows again');
  assert.deepEqual(ws.design.hardware.isa, standardDesign().hardware.isa, 'and its instruction set');
  assert.equal(ws.past.length >= 3, true, 'every edit was an undoable step of the history (no file was swapped in)');
});

test('a student\'s plausible mistakes are found and named: bit 30 of the immediate form, a wrong ALUCtrl, a row in the wrong place', async () => {
  const { ws, ex } = await opened();
  ok(ws.edit(ISA_OP(ws)));
  addRow(ws, { is_rtype: '1' }); // sra works, srai (an I-type instruction) does not
  let r = await check(ws.design, ex);
  assert.deepEqual(r.programs.map((p) => p.pass), [true, true, false, false, false]);
  const first = r.programs[2];
  assert.equal(first.mismatch.mnemonic, 'srai');
  assert.equal(first.mismatch.order, 2);
  assert.match(first.summary, /agrees for 2 retired instructions, then differs at retired instruction 2 \(counting from 0\): srai .* at address 0x00000008\./);
  assert.deepEqual(first.rows, [{ what: 'The value written to x2', expected: '-512 (0xfffffe00)', actual: '1 (0x00000001)' }]);

  ok(ws.edit({ type: 'set', table: 'alu_decoder', item: 13, field: 'is_rtype', value: 'x' }));
  r = await check(ws.design, ex);
  assert.equal(r.ok, true);

  // srl's code: sra behaves as srl, which the check programs tell from sra by their negative operands
  ok(ws.edit({ type: 'set', table: 'alu_decoder', item: 13, field: 'ALUCtrl', value: '0101' }));
  r = await check(ws.design, ex);
  assert.equal(r.ok, false);
  assert.equal(r.programs.filter((p) => !p.pass).length, 5);
  assert.ok(r.programs.every((p) => p.mismatch.field === 'rdWdata'));
});

test('the check report: its fields, what it compares (and no more), the first difference in words and in rows', async () => {
  const { ws, ex } = await opened();
  ok(ws.edit(ISA_OP(ws)));
  const r = await check(ws.design, ex);
  assert.deepEqual(Object.keys(r).sort(), ['checkable', 'columns', 'compared', 'ok', 'programs', 'what']);
  assert.deepEqual(r.columns, { what: 'Checked', expected: 'Simulator', actual: 'Your design' });
  // what it compares: the edited design against the instruction-level simulator, at each retired instruction; nothing about hardware or the RTL
  assert.equal(r.what, RISCV_STRINGS.design.check.what);
  assert.match(r.what, /edited design/);
  assert.match(r.what, /instruction-level simulator/);
  assert.match(r.what, /every retired instruction/);
  assert.match(r.what, /says nothing about other programs, about hardware/);
  assert.doesNotMatch(r.what, /\b(verified|matches|equivalent|correct)\b/i, 'it claims no more than a comparison on these programs');
  for (const p of r.programs) {
    assert.deepEqual(Object.keys(p).sort(), ['compared', 'mismatch', 'name', 'pass', 'rows', 'summary']);
    assert.equal(p.pass, false);
    const m = p.mismatch;
    assert.equal(typeof m.order, 'number');
    assert.equal(p.compared, m.order, 'the instructions that agreed are those before the first difference');
    assert.ok(Number.isInteger(m.pc) && Number.isInteger(m.insn) && m.field === 'rdWdata' && typeof m.mnemonic === 'string');
    assert.match(p.summary, new RegExp(`then differs at retired instruction ${m.order} \\(counting from 0\\): ${m.mnemonic} .* at address 0x[0-9a-f]{8}\\. The value written to x\\d+: the simulator has `));
    assert.equal(p.rows.length, 1);
    assert.deepEqual(Object.keys(p.rows[0]), ['what', 'expected', 'actual']);
    assert.notEqual(p.rows[0].expected, p.rows[0].actual);
  }
  // a program that stops at once agrees at 0 retired instructions (both halt at the same address)
  const r2 = await check(standardDesign(), { checks: [{ name: 'a lone halt', source: 'halt: jal x0, halt\n' }] });
  assert.equal(r2.ok, true);
  assert.equal(r2.programs[0].compared, 0);
  assert.match(r2.programs[0].summary, /agrees with the simulator at all 0 retired instructions\./);
});

test('a design with an error is not checkable: the reason is its first error, nothing is compared', async () => {
  const { ws, ex } = await opened();
  ok(ws.edit(ISA_OP(ws)));
  ok(ws.edit({ type: 'add', table: 'branch_cond' })); // a new branch row is all 0 and an empty expression: errors of the design check
  assert.ok(ws.errors.length >= 1);
  const r = await check(ws.design, ex);
  assert.equal(r.checkable, false);
  assert.equal(r.ok, false);
  assert.deepEqual(r.programs, []);
  assert.equal(r.compared, 0);
  assert.match(r.reason, new RegExp(`^The design cannot be checked yet: it has ${ws.errors.length} errors?, and a design with an error does not run\\. The first: `));
  assert.ok(r.reason.endsWith(ws.errors[0].message));
  assert.match(r.what, /instruction-level simulator/, 'what is compared is said even when nothing was');
  // an emptied instruction set: the design has no instruction set, which is an error
  const empty = await opened();
  ok(empty.ws.edit({ type: 'isa', isa: [] }));
  const r3 = await check(empty.ws.design, empty.ex);
  assert.equal(r3.checkable, false);
  assert.match(r3.reason, /declares no instruction set/);
});
test('a check program that does not stop is reported as not complete, and one with a syntax error as not assembling', async () => {
  const std = standardDesign();
  const r = await check(std, { checks: [
    { name: 'loop', source: 'loop: addi x1, x1, 1\n      jal x0, loop\n', limit: 50 },
    { name: 'syntax', source: 'addi x1, x0\nhalt: jal x0, halt\n' },
  ] });
  assert.equal(r.ok, false);
  assert.match(r.programs[0].summary, /^did not stop within 50 instructions, so the comparison is not complete\.$/);
  assert.equal(r.programs[0].pass, false);
  assert.match(r.programs[1].summary, /^does not assemble: /);
  assert.equal(r.programs[1].pass, false);
});

test('the in-app help has a section on the design workspace, the table editor and the exercise, which names Check design and claims no more than a comparison', () => {
  const help = read('content/help/help.json');
  const s = help.sections.find((x) => x.id === 'design');
  assert.ok(s, 'a section "design"');
  const text = JSON.stringify(s);
  for (const word of ['Design workspace', 'table editor', 'ARIA grid', 'Check design', 'instruction-level simulator', 'Add sra and srai to the processor', 'Undo', 'Restore previous design']) assert.ok(text.includes(word), word);
  assert.match(text, /says nothing about hardware/);
  assert.doesNotMatch(text, /\b(verified|proves?|guarantees?)\b/i);
  assert.ok(RAW.title && text.includes(RAW.title), 'the exercise is named as the file titles it');
});

test('the check runs on the standard design too: the added row is what the standard design has (the exercise\'s answer is not hidden from a revert)', async () => {
  const ws = await DesignWorkspace.create(ENTRY, { storage: memory(), fileKind: riscv.designs.fileKind });
  const r = await check(ws.design, parseExercise(clone(RAW)));
  assert.equal(r.ok, true);
  assert.equal(r.compared, 93);
});
