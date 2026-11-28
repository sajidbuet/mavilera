// design-kit.test.mjs -- the RISC-V design kit and the descriptor's design entries for the multicycle and pipelined designs (HDL Design Studio
// DS-3 step 3; contract v16 draft, Descriptor.designs; DS-3b step 5b: and the RV32IM processor's): a kit for each of the six design files, the working design of each in a DesignWorkspace
// of its own entry (one working design per entry, `working().id`), the design of another processor refused with its reason, a share link's
// base + overlay for a table edit of each design, the profile of `assembleForDesign` and the assembler's `isa` option (the design with M
// accepts the M instructions in the multicycle and pipelined profiles). It says nothing about the book's RTL and is not the verification
// record of spec §15. The shell's side (the toggle following "Run from", the panel of each entry) is checked by tools/hdl-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { assembleForDesign, designProfileId } from '../src/arch/riscv/design-check.js';
import { designFrom as multiFrom } from '../src/arch/riscv/design-multi.js';
import { designFrom as pipeFrom } from '../src/arch/riscv/design-pipe.js';
import { designFrom as rv32imFrom } from '../src/arch/riscv/design-rv32im.js';
import { DesignWorkspace, workingKey, switchKey } from '../src/shell/design-workspace.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { shippedDesignText } from './design-files-helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { // the kit reads the application's files with fetch: here, from the repository
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};

const FILES = Object.fromEntries(riscv.designs.files.map((f) => [f.id, f]));
const IDS = Object.keys(FILES);
const FILE_KIND = riscv.designs.fileKind;
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), m }; };
const entryOf = (id) => ({ ...FILES[id], load: () => createKit(BASE, id) }); // the descriptor's load, with the repository as the application root
const open = (id, storage = memory()) => DesignWorkspace.create(entryOf(id), { storage, fileKind: FILE_KIND });
const clone = (d) => structuredClone(d);
const M_ISA = ['div', 'divu', 'mul', 'mulh', 'mulhsu', 'mulhu', 'rem', 'remu'];
const NAMES = { 'riscv-single': 'riscv_single', 'riscv-multi': 'riscv_multi', 'riscv-multi-m': 'riscv_multi_m', 'riscv-pipe': 'riscv_pipe', 'riscv-pipe-m': 'riscv_pipe_m', 'riscv-rv32im': 'riscv_rv32im' };
/** The designs that declare the M instructions: the designs with M, and the RV32IM processor (RV32I and M in one design). */
const HAS_M = (id) => id.endsWith('-m') || id === 'riscv-rv32im';

for (const id of IDS) {
  test(`the kit of ${id}: the shipped design is a valid form-2 design with a name and a profile, a fresh copy each time, and serialises as the file does`, async () => {
    const kit = await createKit(BASE, id);
    const d = await kit.shipped();
    assert.equal(d.format, 'mavilera-design/2');
    assert.equal(designProfileId(d), FILES[id].profile);
    assert.deepEqual(kit.validate(d).filter((p) => p.severity === 'error'), []);
    assert.notEqual(await kit.shipped(), await kit.shipped());
    assert.deepEqual(await kit.shipped(), d);
    if (id !== 'riscv-single') {
      assert.equal(kit.name(d), NAMES[id]);
      // the file as shipped (sorted keys, one trailing newline); the designs with M ship as overlays, so their text is that of the derived design
      assert.equal(kit.serialise(d), id.endsWith('-m') ? await shippedDesignText(id) : readFileSync(join(ROOT, 'content/designs', `${id}.json`), 'utf8'));
      assert.equal(M_ISA.every((m) => d.hardware.isa.includes(m)), HAS_M(id), 'the M instructions are declared by the designs with M and by the RV32IM processor only');
      assert.ok(d.hardware.isa.includes('jalr'), 'the Chapter 7 and 8 profiles have jalr; the multicycle design has its state');
    }
  });
}

test('the editable tables of each design: the standard ones the kit knows, each once (the pipelined forwarding table is read by two components and is one table)', async () => {
  const ids = {};
  for (const id of IDS) {
    const kit = await createKit(BASE, id);
    ids[id] = kit.tables(await kit.shipped()).map((t) => t.id);
  }
  assert.deepEqual(ids['riscv-single'], ['main_decoder', 'alu_decoder', 'branch_cond']);
  // DS-3 step 4: the multicycle designs' controller: the table of state outputs, and the next-state table as its transitions, its classes and its default state
  assert.deepEqual(ids['riscv-multi'], ['fsm_outputs', 'fsm_next', 'fsm_next.classes', 'fsm_next.default', 'main_decoder', 'alu_decoder', 'branch_cond']);
  assert.deepEqual(ids['riscv-multi-m'], ids['riscv-multi']);
  assert.deepEqual(ids['riscv-pipe'], ['main_decoder', 'alu_decoder', 'forwarding', 'hazard', 'branch_cond']);
  assert.deepEqual(ids['riscv-pipe-m'], ids['riscv-pipe']);
  // DS-3b step 5b: the RV32IM processor's tables: the main decoder, the ALU decoder, the legality table, forwarding (once), the hazard unit and the branch condition
  assert.deepEqual(ids['riscv-rv32im'], ['main_decoder', 'alu_decoder', 'legality', 'forwarding', 'hazard', 'branch_cond']);
});

test('one working design per entry: each entry has its own model and storage key, and the working design says which entry it is of', async () => {
  const storage = memory();
  const ws = {};
  for (const id of IDS) ws[id] = await open(id, storage);
  for (const id of IDS) {
    assert.equal(ws[id].working().id, id);
    assert.equal(ws[id].working().edited, false);
    assert.equal(ws[id].name, NAMES[id]);
  }
  assert.equal(new Set(IDS.map((id) => workingKey(FILES[id]))).size, IDS.length, 'a storage key each');
  assert.equal(new Set(IDS.map((id) => switchKey(FILES[id]))).size, IDS.length);
  // editing one entry's design leaves the others' alone, in storage too
  const e = clone(ws['riscv-multi-m'].design);
  e.hardware.tables.branch_cond.push({ funct3: '010', instr: 'bxx', BranchTaken: 'zero' });
  ws['riscv-multi-m'].setDesign(e);
  assert.equal(ws['riscv-multi-m'].working().edited, true);
  assert.ok(storage.m.get(workingKey(FILES['riscv-multi-m'])));
  for (const id of IDS.filter((x) => x !== 'riscv-multi-m')) assert.equal(storage.m.get(workingKey(FILES[id])) ?? '', '', id);
  // reopened over the same storage: the edited design of that entry only
  assert.equal((await open('riscv-multi-m', storage)).edited, true);
  assert.equal((await open('riscv-multi', storage)).edited, false);
});

test('a design of another processor is refused with its reason: the kit of each entry accepts the designs of its own profile only', async () => {
  const designs = {};
  for (const id of IDS) designs[id] = await (await createKit(BASE, id)).shipped();
  for (const id of IDS) {
    const kit = await createKit(BASE, id);
    for (const other of IDS) {
      const errors = kit.validate(designs[other]).filter((p) => p.severity === 'error');
      if (FILES[other].profile === FILES[id].profile) assert.deepEqual(errors, [], `${other} in ${id}`);
      else {
        assert.equal(errors.length, 1, `${other} in ${id}`);
        assert.equal(errors[0].code, 'other-processor');
        const P = RISCV_STRINGS.design.processors;
        assert.equal(errors[0].message, RISCV_STRINGS.design.otherProcessor(P[FILES[other].profile], P[FILES[id].profile]));
      }
    }
  }
  // a design file opened in the wrong entry is refused by the workspace, not run
  const ws = await open('riscv-pipe');
  const r = ws.openText(JSON.stringify(designs['riscv-multi']));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'invalid');
  assert.match(r.problems[0].message, /Chapter 7 multicycle processor, not the Chapter 8 pipelined processor/);
  // a form-1 file (the single-cycle design's) is migrated and then refused in the multicycle entry, accepted in the single-cycle one
  const form1 = readFileSync(join(ROOT, 'content/designs/riscv-single.json'), 'utf8');
  assert.equal((await open('riscv-multi')).openText(form1).ok, false);
  assert.equal((await open('riscv-single')).openText(form1).ok, true);
  // a design of the design with M is a design of the book's processor of the same profile: it opens in either entry of its view
  assert.equal((await open('riscv-multi')).openText(JSON.stringify(designs['riscv-multi-m'])).ok, true);
});

for (const id of IDS) {
  test(`share link of ${id}: a table edit is carried as base + overlay and rebuilt equal; a link to another entry's base rebuilds that entry's design`, async () => {
    const kit = await createKit(BASE, id);
    const base = await kit.shipped();
    const d = clone(base);
    d.hardware.tables.branch_cond.push({ funct3: '010', instr: 'bxx', BranchTaken: 'zero' });
    d.hardware.isa = [...d.hardware.isa, 'bxx'].sort();
    const overlay = kit.overlay(d, base);
    assert.deepEqual(Object.keys(overlay.tables), ['branch_cond']);
    assert.equal(kit.serialise(kit.rebuild(base, overlay)), kit.serialise(d));
    const ws = await open(id);
    ws.setDesign(d);
    assert.equal(ws.overlay().base, id, 'the link names the entry: it opens in that entry');
    const back = ws.fromOverlay(ws.overlay());
    assert.equal(back.ok, true);
    assert.equal(kit.serialise(back.design), kit.serialise(d));
  });
}

test('a cell edit of the tables the kit lists, on the design of each entry, is applied as a pure operation and checked: the design still lowers and runs', async () => {
  for (const id of IDS.slice(1)) {
    const kit = await createKit(BASE, id);
    const base = await kit.shipped();
    const spec = kit.tables(base).find((t) => t.id === 'branch_cond');
    const edited = kit.edit(base, { type: 'set', table: 'branch_cond', item: 0, field: spec.fields.find((f) => f.key === 'instr').key, value: 'beq (renamed)' });
    assert.notEqual(kit.serialise(edited), kit.serialise(base));
    assert.equal(base.hardware.tables.branch_cond[0].instr, 'beq', 'the input is not changed');
    assert.deepEqual(kit.validate(edited).filter((p) => p.severity === 'error'), []);
    const f = id.includes('multi') ? multiFrom(edited) : id === 'riscv-rv32im' ? rv32imFrom(edited) : pipeFrom(edited);
    assert.ok(f.netlist, id);
  }
});

// ---- assembling for a design -----------------------------------------------------------------------------------------------------

const MUL = 'li x1, 6\nli x2, 7\nmul x3, x1, x2\nhalt: jal x0, halt\n';

test('assembleForDesign reads the design\'s profile: Chapter 6 when it names none, else its own memory organisation; the instruction set is the design\'s', async () => {
  const designs = {};
  for (const id of IDS) designs[id] = await (await createKit(BASE, id)).shipped();
  assert.equal(designProfileId(designs['riscv-single']), 'ch06');
  assert.equal(designProfileId(designs['riscv-multi']), 'ch07');
  assert.equal(designProfileId(designs['riscv-pipe-m']), 'ch08');
  assert.equal(designProfileId(designs['riscv-rv32im']), 'rv32im');
  assert.throws(() => designProfileId({ profile: 'nope' }), /profile "nope"/);
  const src = [{ name: 'p.s', text: 'li x1, 5\nsw x1, 0x200(x0)\nhalt: jal x0, halt\n.data\nw: .word 7\n' }];
  const byId = Object.fromEntries(IDS.map((id) => [id, assembleForDesign(designs[id], src)]));
  for (const id of IDS) assert.equal(byId[id].profile, FILES[id].profile, `${id}: the profile the program was assembled under`);
  // Chapter 7 keeps its data at 0x200 in the one memory; Chapters 6 and 8 start the data at 0
  const dataAddr = (p) => p.segments.find((s) => !s.executable)?.address;
  assert.equal(dataAddr(byId['riscv-multi']), 0x200);
  assert.equal(dataAddr(byId['riscv-single']), 0);
  assert.equal(dataAddr(byId['riscv-pipe']), 0);
  assert.equal(dataAddr(byId['riscv-rv32im']), 0, 'the RV32IM processor is Harvard with the data at 0');
  // an M instruction: a profile error for the designs without M, assembled for those with it, in the multicycle and the pipelined profile
  for (const id of IDS) {
    const p = assembleForDesign(designs[id], [{ name: 'm.s', text: MUL }]);
    assert.equal(p.profileErrors.length === 0, HAS_M(id), id);
    if (!HAS_M(id)) assert.equal(p.profileErrors[0].mnemonic, 'mul');
  }
});

test('the descriptor\'s assemble takes the design\'s instruction set as `isa` (ViewInstance.assembleIsa): the design with M accepts the M instructions in the multicycle and pipelined profiles, with its own wording of a refusal', async () => {
  const asm = riscv.language.assemble;
  const files = [{ name: 'm.s', text: MUL }];
  for (const profile of ['ch07', 'ch08']) {
    const plain = asm(files, { profile });
    assert.equal(plain.ok, false, `${profile}: the teaching model's profile has no M`);
    assert.match(plain.diagnostics.find((d) => d.kind === 'profile').message, /mul is not implemented by the (multicycle|pipelined) processor/);
    const base = await (await createKit(BASE, profile === 'ch07' ? 'riscv-multi' : 'riscv-pipe')).shipped();
    const withM = await (await createKit(BASE, profile === 'ch07' ? 'riscv-multi-m' : 'riscv-pipe-m')).shipped();
    const a = asm(files, { profile, isa: withM.hardware.isa });
    assert.equal(a.ok, true, `${profile}: the design with M accepts mul`);
    assert.equal(a.profile, profile, 'the processor profile stays (its memory organisation)');
    const b = asm(files, { profile, isa: base.hardware.isa });
    assert.equal(b.ok, false);
    const d = b.diagnostics.find((x) => x.kind === 'profile');
    assert.equal(d.message, RISCV_STRINGS.profileDesign('mul'));
    assert.equal(d.note, undefined, 'the hint about the profile menu does not apply to a design');
  }
  // without `isa` nothing changes
  assert.equal(asm([{ name: 'a.s', text: 'addi x1, x0, 1\nhalt: jal x0, halt\n' }], { profile: 'ch07' }).ok, true);
});

// ---- the RV32IM processor's design (DS-3b step 5b) ---------------------------------------------------------------------------------

test('the RV32IM design: the kit lists its legality table with the interface strings, edits a cell, checks the edit, and reads the instruction bits the tables read', async () => {
  const kit = await createKit(BASE, 'riscv-rv32im');
  const base = await kit.shipped();
  const tables = kit.tables(base);
  const t = tables.find((x) => x.id === 'legality');
  assert.equal(t.title, RISCV_STRINGS.design.tables.legality.title);
  assert.equal(t.note, RISCV_STRINGS.design.tables.legality.note);
  assert.deepEqual(t.fields.map((f) => f.key), ['op', 'funct3', 'funct7', 'sys', 'legal', 'used_by']);
  assert.equal(t.items.length, 24);
  // the other tables have the titles and notes the pipelined designs' have
  for (const id of ['main_decoder', 'alu_decoder', 'forwarding', 'hazard', 'branch_cond']) assert.equal(tables.find((x) => x.id === id).title, RISCV_STRINGS.design.tables[id].title, id);
  // the row of `sub` made illegal: the kit accepts the edit (a cell can say only what it is), the design checks and still lowers
  const row = t.items.findIndex((i) => i.label === 'sub');
  assert.ok(row >= 0);
  const edited = kit.edit(base, { type: 'set', table: 'legality', item: row, field: 'legal', value: '0' });
  assert.equal(base.hardware.tables.legality[row].legal, '1', 'the input is not changed');
  assert.equal(edited.hardware.tables.legality[row].legal, '0');
  assert.deepEqual(kit.validate(edited).filter((p) => p.severity === 'error'), []);
  assert.ok(rv32imFrom(edited).netlist);
  assert.throws(() => kit.edit(base, { type: 'set', table: 'legality', item: row, field: 'legal', value: '00' }), /needs 1 bit/);
  // the fields of the instruction each table reads are traced for this design too
  const fields = kit.fields(base);
  assert.ok(fields && typeof fields === 'object', 'the strip has its marks');
  // the instruction set the design declares is the profile's own: nothing to widen when the program is assembled for it
  assert.equal(base.hardware.isa.length, 49);
  assert.equal(kit.validate({ ...base, profile: 'ch08' }).filter((p) => p.code === 'other-processor').length, 1, 'a Chapter 8 profile is another processor');
});

test('DS-4 step 1: the kit takes the datapath operations (src/hdl/graph-edit.js) through the workspace: each is one step of the undo history, a refusal changes nothing, and a design changed in its structure is not carried by a link', async () => {
  const ws = await open('riscv-single');
  const shipped = ws.kit.serialise(ws.design);
  const steps = [
    { type: 'remove-component', id: 'tm' },
    { type: 'remove-control', id: 'main_decoder', name: 'TargetSrc' },
    { type: 'remove-net', name: 'TargetSrc' },
  ];
  for (const op of steps) assert.deepEqual(ws.edit(op), { ok: true }, op.type);
  const start = ws.kit.serialise(ws.design);
  assert.ok(ws.kit.validate(ws.design).some((p) => p.code === 'no-driver' && p.net === 'target_base'));
  const refused = ws.edit({ type: 'connect', id: 'add4', port: 'y', net: 'pc' }); // the PC register already drives pc
  assert.equal(refused.ok, false);
  assert.match(refused.message, /already driven by pc\.q/);
  assert.equal(ws.kit.serialise(ws.design), start, 'a refused operation changes nothing');
  assert.equal(ws.overlay(), false, 'a link cannot carry a change of components or nets (false: edited, not carried): the student saves a file');
  for (let k = 0; k < steps.length; k++) assert.ok(ws.undo());
  assert.equal(ws.kit.serialise(ws.design), shipped, 'undone step by step to the shipped design');
  for (let k = 0; k < steps.length; k++) assert.ok(ws.redo());
  assert.equal(ws.kit.serialise(ws.design), start);
});

test('DS-4 step 5: the single-cycle kit gives the datapath editor its drawing (the locked Chapter 6 drawing), components, nets and palette; the other entries have none', async () => {
  const ws = await open('riscv-single');
  const g = ws.graph();
  const ch06 = JSON.parse(readFileSync(join(ROOT, 'content', 'geometry', 'ch06.json'), 'utf8'));
  assert.deepEqual(g.drawing.geometry, ch06, 'the shipped design is the drawing as it is');
  assert.ok(g.locked.includes('tm') && g.locked.includes('main_decoder'));
  assert.ok(g.undrawn.includes('s_op'));
  assert.ok(g.palette.some((p) => p.type === 'mux') && !g.palette.some((p) => p.type === 'bus'));
  const tm = g.structure.components.find((c) => c.id === 'tm');
  assert.deepEqual(tm.ports.map((p) => [p.name, p.dir, p.width, p.net]), [['in0', 'in', 32, 'pc'], ['in1', 'in', 32, 'rs1_val'], ['sel', 'in', 1, 'TargetSrc'], ['y', 'out', 32, 'target_base']]);
  assert.equal(g.structure.components.find((c) => c.id === 'main_decoder').controls, true);
  assert.equal(g.structure.nets.find((n) => n.name === 'pc').driver, 'pc.q');
  assert.equal(ws.graph(), g, 'computed once per design');
  assert.deepEqual(ws.edit({ type: 'add-component', id: 'k9', componentType: 'constant', params: { width: 32, value: 9 }, at: [14, 0] }), { ok: true });
  const g2 = ws.graph();
  assert.notEqual(g2, g);
  assert.deepEqual(g2.drawing.autoPlaced, []);
  assert.ok(g2.drawing.geometry.elements.some((e) => e.id === 'k9'));
  for (const id of IDS.filter((x) => x !== 'riscv-single')) assert.equal((await open(id)).graph(), null, id);
});
