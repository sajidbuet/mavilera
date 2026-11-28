// design-workspace.test.mjs -- the design workspace's model and the RISC-V design kit (Design Studio DS-2 step 3; contract v16 draft,
// WS-U-049, WS-F-158, WS-F-122): the working design kept in storage, opened from and saved to design files (form 1 migrated, form 2
// as it is; a malformed file and an error-level design refused, warnings accepted), reverted, and carried in a share link as the base
// design's id and what differs, with a measured size bound. The browser side (the panel, the toggle, the download and the upload) is
// checked by tools/hdl-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { descriptor as sap2 } from '../src/arch/sap-2/index.js'; // a module without designs (since DS-4, SAP-1 has one)
import { createKit } from '../src/arch/riscv/design-kit.js';
import { designFrom } from '../src/arch/riscv/design-single.js';
import { assemble } from '../src/asm/assembler.js';
import { DesignWorkspace, DESIGN_EXTENSION, isDesignFile, workingKey, switchKey, previousKey } from '../src/shell/design-workspace.js';
import { createShare, ShareError, LINK_LIMIT, DESIGN_OVERLAY_LIMIT } from '../src/shell/share.js';
import { shareSchema } from '../src/shell/share-schema.js';
import { problemWhere } from '../src/ui/design-workspace.js';
import { STRINGS } from '../src/ui/strings.js';
import { SingleView } from '../src/arch/riscv/ui/single-view.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { // the kit reads the application's files with fetch: here, from the repository
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};

// A bound on the link for the shipped design with one added branch-condition row and one added mnemonic (set after measuring: the test
// prints the length it measured), with a margin of about half again.
const MEASURED_BOUND = 620;
const ENTRY = riscv.designs.files[0];
const FILE_KIND = riscv.designs.fileKind;
const FORM1 = readFileSync(join(ROOT, 'content/designs/riscv-single.json'), 'utf8');
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), m }; };
const entry = { ...ENTRY, load: () => createKit(BASE) }; // the descriptor's load, with the repository as the application root
const open = (storage = memory()) => DesignWorkspace.create(entry, { storage, fileKind: FILE_KIND });
const clone = (d) => structuredClone(d);

/** The shipped design with one added branch-condition row and one added instruction-set mnemonic (the measured link). */
function edited(base) {
  const d = clone(base);
  d.hardware.tables.branch_cond.push({ funct3: '010', instr: 'bxx', BranchTaken: 'zero' });
  d.hardware.isa = [...d.hardware.isa, 'bxx'].sort();
  return d;
}

test('the kit: the book\'s design is a valid form-2 design with a name, and serialises as it was shipped (form 1 migrated)', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  assert.equal(d.format, 'mavilera-design/2');
  assert.equal(kit.name(d), 'riscv_single');
  assert.deepEqual(kit.validate(d).filter((p) => p.severity === 'error'), []);
  assert.deepEqual(await kit.shipped(), d, 'a fresh copy each time');
  assert.notEqual(await kit.shipped(), await kit.shipped());
  assert.equal(kit.serialise(d), kit.serialise(kit.migrate(JSON.parse(FORM1))));
  assert.match(kit.serialise(d), /\n$/);
});

test('the kit: a design without an instruction set is refused by validate (the single-cycle view cannot run it)', async () => {
  const kit = await createKit(BASE);
  const d = await kit.shipped();
  delete d.hardware.isa;
  const p = kit.validate(d).find((x) => x.code === 'no-isa');
  assert.equal(p.severity, 'error');
});

test('the working design runs as a design of its own: designFrom lowers the edited design, and a program runs on it (the added row and mnemonic do not disturb the rest)', async () => {
  const ws = await open();
  ws.setDesign(edited(ws.base));
  const m = designFrom(ws.design).create(null, {});
  m.load(assemble([{ name: 'main.s', text: 'addi x1, x0, 5\nbeq x0, x0, done\naddi x1, x0, 9\ndone: jal x0, 0\n' }], { profile: 'ch06' }));
  while (m.step() === 'step');
  assert.equal(m.x[1], 5);
  assert.deepEqual(designFrom(ws.base).design, ws.base);
});

test('a new workspace holds the book\'s design: not edited, nothing to share, nothing kept in storage', async () => {
  const storage = memory();
  const ws = await open(storage);
  assert.equal(ws.edited, false);
  assert.equal(ws.name, 'riscv_single');
  assert.equal(ws.overlay(), null);
  assert.deepEqual(ws.working().edited, false);
  assert.equal(ws.errors.length, 0);
  assert.equal(storage.m.size, 0);
});

test('save then open: the file is <name>.design.json in form 2 with sorted keys, and opening it gives an equal design', async () => {
  const ws = await open();
  const d = edited(ws.base);
  ws.setDesign(d);
  assert.equal(ws.edited, true);
  const f = ws.saveFile();
  assert.equal(f.name, `riscv_single${DESIGN_EXTENSION}`);
  assert.equal(DESIGN_EXTENSION, '.design.json');
  assert.equal(JSON.parse(f.text).format, 'mavilera-design/2');
  assert.equal(f.text, ws.kit.serialise(JSON.parse(f.text)), 'sorted keys: serialising the parsed file gives the file');
  const other = await open();
  const r = other.openText(f.text);
  assert.equal(r.ok, true);
  assert.deepEqual(other.design, d);
  assert.equal(other.edited, true);
  assert.equal(other.saveFile().text, f.text, 'and saving it again gives the same bytes');
});

test('a form-1 file opens (migrated, equal to the book\'s design); a form-2 file opens as it is', async () => {
  const ws = await open();
  ws.setDesign(edited(ws.base));
  const r = ws.openText(FORM1);
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(FORM1).format, 'mavilera-design/1');
  assert.deepEqual(ws.design, ws.base);
  assert.equal(ws.edited, false);
});

test('a file that is not JSON, not a design, of an unknown form, or with an error is refused, and the working design is unchanged', async () => {
  const ws = await open();
  const d = edited(ws.base);
  ws.setDesign(d);
  const kept = JSON.stringify(ws.design);
  assert.equal(ws.openText('{not json').code, 'json');
  assert.equal(ws.openText('[]').code, 'format');
  assert.equal(ws.openText('{"format": "risc-vista-settings"}').code, 'format');
  const form9 = ws.openText('{"format": "mavilera-design/9", "hardware": {}}');
  assert.equal(form9.code, 'migrate');
  assert.match(form9.detail, /mavilera-design\/9/);
  // an error-level design: a main-decoder cell of the wrong width
  const broken = clone(ws.base);
  broken.hardware.tables.main_decoder.columns[0].values.RegWrite = '11';
  const r = ws.openText(ws.kit.serialise(broken));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'invalid');
  assert.ok(r.problems.length > 0 && r.problems.every((p) => p.severity === 'error' && typeof p.code === 'string' && typeof p.message === 'string'));
  assert.equal(JSON.stringify(ws.design), kept, 'refused: the working design is unchanged');
  // no instruction set: also an error
  const noIsa = clone(ws.base);
  delete noIsa.hardware.isa;
  assert.equal(ws.openText(ws.kit.serialise(noIsa)).problems[0].code, 'no-isa');
});

test('a design with warnings only is accepted, and its warnings are returned and kept in the checks', async () => {
  const ws = await open();
  const d = clone(ws.base);
  d.hardware.components.push({ id: 'spare', type: 'constant', params: { value: 0, width: 1 }, connect: {} }); // an output that goes nowhere: a warning
  const r = ws.openText(ws.kit.serialise(d));
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((p) => p.code === 'unconnected-output' && p.severity === 'warning'));
  assert.ok(ws.problems.some((p) => p.code === 'unconnected-output'));
  assert.equal(ws.errors.length, 0);
  assert.equal(problemWhere(ws.problems.find((p) => p.code === 'unconnected-output')), 'component spare');
});

test('the working design is kept in storage and comes back; reverting clears it; a damaged kept design is ignored, an erroneous one is kept with its problems', async () => {
  const storage = memory();
  const ws = await open(storage);
  const d = edited(ws.base);
  ws.setDesign(d);
  assert.ok(storage.m.get(workingKey(ENTRY)), 'kept');
  assert.equal(workingKey(ENTRY), 'pips.design.working.riscv-single');
  assert.equal(switchKey(ENTRY), 'pips.design.workspace.riscv-single');
  const again = await open(storage);
  assert.deepEqual(again.design, d);
  assert.equal(again.edited, true);
  let changes = 0;
  again.onChange = () => { changes += 1; };
  again.revert();
  assert.equal(changes, 1);
  assert.equal(again.edited, false);
  assert.equal(storage.m.get(workingKey(ENTRY)), '', 'cleared');
  assert.equal((await open(storage)).edited, false);
  // damaged text and a wrong format are the book's design
  for (const kept of ['{oops', '{"format":"x"}']) {
    storage.set(workingKey(ENTRY), kept);
    assert.equal((await open(storage)).edited, false, kept.slice(0, 20));
  }
  // DS-2 step 4: an edit in progress that holds an error is kept over a reload, with its problems shown (it is not run; the view says so)
  storage.set(workingKey(ENTRY), JSON.stringify({ ...d, hardware: { ...d.hardware, isa: undefined } }));
  const broken = await open(storage);
  assert.equal(broken.edited, true);
  assert.deepEqual(broken.errors.map((p) => p.code), ['no-isa']);
});

test('the page works without storage: a storage whose reads give nothing keeps the workspace running on the book\'s design', async () => {
  const none = { get: () => null, set: () => {} };
  const ws = await open(none);
  ws.setDesign(edited(ws.base));
  assert.equal(ws.edited, true);
});

test('isDesignFile: the kind alone or with a form number', () => {
  assert.equal(isDesignFile(riscv.designs, { format: 'mavilera-design/1' }), true);
  assert.equal(isDesignFile(riscv.designs, { format: 'mavilera-design/2' }), true);
  assert.equal(isDesignFile(riscv.designs, { format: 'mavilera-design' }), true);
  assert.equal(isDesignFile(riscv.designs, { format: 'mavilera-designs/2' }), false);
  assert.equal(isDesignFile(riscv.designs, { format: 'risc-vista-settings' }), false);
  assert.equal(isDesignFile(riscv.designs, null), false);
});

// ---- share links (WS-F-122) -------------------------------------------------------------------------------------------------------
const share = createShare(shareSchema(riscv));
const state = (design) => ({ arch: 'riscv', view: 'single', profile: 'ch06', subset: null, lang: 'asm', name: 'main.s', source: 'addi x1, x0, 1\n', ...(design ? { design } : {}) });

test('the overlay of the edited design is the base id, the changed tables and the instruction set only', async () => {
  const ws = await open();
  assert.equal(ws.overlay(), null);
  ws.setDesign(edited(ws.base));
  const o = ws.overlay();
  assert.equal(o.base, 'riscv-single');
  assert.deepEqual(Object.keys(o.tables), ['branch_cond']);
  assert.equal(o.tables.branch_cond.length, 7);
  assert.ok(o.isa.includes('bxx'));
  // only the instruction set changed: no tables, and only the isa; only a table changed: no isa
  const isaOnly = clone(ws.base);
  isaOnly.hardware.isa = [...isaOnly.hardware.isa, 'bxx'].sort();
  ws.setDesign(isaOnly);
  assert.deepEqual(Object.keys(ws.overlay()).sort(), ['base', 'isa', 'tables']);
  assert.deepEqual(ws.overlay().tables, {});
  const tableOnly = clone(ws.base);
  tableOnly.hardware.tables.branch_cond.push({ funct3: '010', instr: 'bxx', BranchTaken: 'zero' });
  ws.setDesign(tableOnly);
  assert.equal('isa' in ws.overlay(), false);
});

test('a design that differs in more than its tables and instruction set cannot be carried (overlay false)', async () => {
  const ws = await open();
  const d = clone(ws.base);
  d.hardware.components.pop();
  ws.setDesign(d);
  assert.equal(ws.overlay(), false);
  const renamed = clone(ws.base);
  renamed.hardware.name = 'my_core';
  ws.setDesign(renamed);
  assert.equal(ws.overlay(), false);
  assert.equal(ws.saveFile().name, `riscv_single${DESIGN_EXTENSION}`.replace('riscv_single', 'my_core'));
});

test('share link round trip: base + overlay in the link rebuilds the edited design, checked; the link length for one added row and one mnemonic stays under the bound', async () => {
  const ws = await open();
  const d = edited(ws.base);
  ws.setDesign(d);
  const frag = await share.encodeFragment(state(ws.overlay()));
  assert.match(frag, /^rv1z\./);
  // measured, then a bound with margin (about 1.5 times what was measured; the link limit is LINK_LIMIT characters)
  console.log(`# link length with one added branch-condition row and one added mnemonic: ${frag.length} characters (LINK_LIMIT ${LINK_LIMIT})`);
  assert.ok(frag.length < MEASURED_BOUND, `${frag.length} characters`);
  assert.ok(frag.length < LINK_LIMIT);
  const back = await share.decodeFragment(frag);
  assert.deepEqual(back.design, ws.overlay());
  assert.equal(back.source, 'addi x1, x0, 1\n');
  const other = await open();
  const r = other.fromOverlay(back.design);
  assert.equal(r.ok, true);
  assert.deepEqual(r.design, d);
  assert.equal(other.edited, false, 'fromOverlay changes nothing until setDesign takes it');
  other.setDesign(r.design);
  assert.equal(other.kit.serialise(other.design), ws.kit.serialise(ws.design));
  // why only the overlay travels: the whole design, even compressed, is many times the length
  const whole = (await share.encodeFragment({ ...state(), source: ws.kit.serialise(d) })).length;
  console.log('# the same design written whole (not used): ' + whole + ' characters');
  assert.ok(whole > 5 * frag.length);
});

test('settings file round trip carries the design too', async () => {
  const ws = await open();
  ws.setDesign(edited(ws.base));
  const text = share.settingsFile(state(ws.overlay()));
  assert.deepEqual(share.readSettingsFile(text).design, ws.overlay());
});

test('an old link, without a design, opens as before: no design in the state, the same fields', async () => {
  const frag = await share.encodeFragment(state());
  const back = await share.decodeFragment(frag);
  assert.equal('design' in back, false);
  assert.deepEqual(Object.keys(back).sort(), ['arch', 'lang', 'name', 'profile', 'source', 'subset', 'view']);
  // and a link written by the previous version of the code, byte for byte (fixed text)
  const old = 'rv1.' + Buffer.from(JSON.stringify({ arch: 'riscv', view: 'single', profile: 'ch06', subset: null, lang: 'asm', name: 'main.s', source: 'nop\n' })).toString('base64url');
  assert.equal((await share.decodeFragment(old)).source, 'nop\n');
  assert.equal((await share.decodeFragment(old)).design, undefined);
});

test('a link\'s design is refused for an unknown base, a malformed overlay, a module without designs, and an overlay that does not fit or has errors', async () => {
  const refuse = async (design) => share.readSettingsFile(JSON.stringify({ format: 'risc-vista-settings', version: 1, ...state(), design }));
  const field = (f) => (e) => e instanceof ShareError && e.code === 'field' && e.data.field === 'design' && f.test(e.message);
  await assert.rejects(() => refuse({ base: 'nowhere', tables: {} }), field(/unknown base/));
  await assert.rejects(() => refuse({ base: 'riscv-single', tables: [] }), field(/tables is not an object/));
  await assert.rejects(() => refuse({ base: 'riscv-single', tables: { 'bad name': [] } }), field(/table name/));
  await assert.rejects(() => refuse({ base: 'riscv-single', isa: 'addi' }), field(/isa/));
  await assert.rejects(() => refuse({ base: 'riscv-single', isa: [''] }), field(/isa/));
  await assert.rejects(() => refuse('x'), field(/not an object/));
  const sap = createShare(shareSchema(sap2));
  const text = JSON.stringify({ format: 'risc-vista-settings', version: 1, arch: 'sap-2', view: sap2.views[0].id, source: 'LDA 1\n', design: { base: 'riscv-single' } });
  assert.throws(() => sap.readSettingsFile(text), field(/no design files/));
  // an overlay of the right form that does not fit its base, or gives an error-level design, is refused when rebuilt
  const ws = await open();
  assert.equal(ws.fromOverlay({ base: 'riscv-single', tables: { nope: [] } }).code, 'overlay');
  assert.equal(ws.fromOverlay({ base: 'riscv-single', isa: 'x' }).code, 'overlay');
  assert.equal(ws.fromOverlay(null).code, 'overlay');
  const cells = clone(ws.base.hardware.tables.branch_cond);
  cells[0].funct3 = '0000'; // the wrong width
  const bad = ws.fromOverlay({ base: 'riscv-single', tables: { branch_cond: cells } });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'invalid');
  assert.equal(ws.edited, false);
});

test('problem locations are worded from the problem\'s fields with the shell\'s strings', () => {
  assert.equal(problemWhere({ component: 'bc', table: 'branch_cond', row: 3, field: 'funct3' }), 'component bc, table branch_cond, row 3, field funct3');
  assert.equal(problemWhere({ net: 'pc' }), 'net pc');
  assert.equal(problemWhere({ code: 'no-clock' }), '');
  assert.equal(STRINGS.designWs.where.row(2), 'row 2');
});


// ---- review points of DS-2 step 3 (2026-11-20): the previous design, hasOwn, the size bound, the strings and the shell's duplicates ----
const MAIN = readFileSync(join(ROOT, 'src/main.js'), 'utf8');

test('the previous design: a file, a link or Revert that replaces an edited design keeps it (one level, in storage); Restore swaps back', async () => {
  const storage = memory();
  const ws = await open(storage);
  assert.equal(previousKey(ENTRY), 'pips.design.previous.riscv-single');
  assert.equal(ws.hasPrevious, false);
  const a = edited(ws.base);
  const b = clone(ws.base);
  b.hardware.tables.branch_cond.push({ funct3: '010', instr: 'byy', BranchTaken: 'zero' });
  b.hardware.isa = [...b.hardware.isa, 'byy'].sort();
  // the book's design is not worth keeping: opening a file over it keeps nothing
  const first = ws.openText(ws.kit.serialise(a));
  assert.equal(first.ok && first.kept, false);
  assert.equal(ws.hasPrevious, false);
  assert.equal(storage.m.get(previousKey(ENTRY)) ?? '', '');
  // an edited design replaced by a file: kept, the console is told (kept: true)
  const second = ws.openText(ws.kit.serialise(b));
  assert.equal(second.kept, true);
  assert.equal(ws.hasPrevious, true);
  assert.equal(storage.m.get(previousKey(ENTRY)), ws.kit.serialise(a));
  // the same design again replaces nothing that differs: nothing is kept over the previous one
  assert.equal(ws.openText(ws.kit.serialise(b)).kept, false);
  assert.equal(storage.m.get(previousKey(ENTRY)), ws.kit.serialise(a));
  // it survives a reload (a new workspace on the same storage)
  assert.equal((await open(storage)).previous, ws.kit.serialise(a));
  // restore: swaps (b becomes the previous one)
  let changes = 0;
  ws.onChange = (o) => { changes += 1; assert.deepEqual(o, {}); };
  const back = ws.restorePrevious();
  assert.equal(back.ok, true);
  assert.equal(back.kept, true);
  assert.equal(changes, 1);
  assert.deepEqual(ws.design, a);
  assert.equal(ws.previous, ws.kit.serialise(b));
  assert.equal(storage.m.get(workingKey(ENTRY)), ws.kit.serialise(a));
  assert.deepEqual(ws.restorePrevious().ok && ws.design, b, 'and back again');
  ws.onChange = null;
  // a link: fromOverlay then adopt keeps the edited design it replaces
  const link = ws.fromOverlay(ws.kit.overlay(a, ws.base) && { base: ENTRY.id, ...ws.kit.overlay(a, ws.base) });
  assert.equal(link.ok, true);
  assert.equal(ws.adopt(link.design, { run: true }), true);
  assert.deepEqual(ws.design, a);
  assert.deepEqual(JSON.parse(ws.previous), b);
  // Revert keeps the edited design too, and restoring it from the book's design keeps nothing in exchange
  assert.equal(ws.revert(), true);
  assert.equal(ws.edited, false);
  assert.deepEqual(JSON.parse(ws.previous), a);
  const r = ws.restorePrevious();
  assert.equal(r.ok && r.kept, false);
  assert.deepEqual(ws.design, a);
  assert.equal(ws.hasPrevious, false);
  assert.equal(storage.m.get(previousKey(ENTRY)), '');
  assert.equal(ws.restorePrevious().code, 'none');
  assert.equal(ws.revert(), true);
  assert.equal(ws.revert(), false, 'reverting the book\'s design keeps nothing');
});

test('the previous design is validated as an opened file is: one with an error (or damaged text) is refused and stays, the working design is unchanged', async () => {
  const storage = memory();
  const ws = await open(storage);
  ws.setDesign(edited(ws.base));
  const broken = clone(ws.base);
  broken.hardware.tables.main_decoder.columns[0].values.RegWrite = '11';
  storage.set(previousKey(ENTRY), ws.kit.serialise(broken));
  const again = await open(storage);
  const kept = JSON.stringify(again.design);
  const r = again.restorePrevious();
  assert.equal(r.ok, false);
  assert.equal(r.code, 'invalid');
  assert.equal(JSON.stringify(again.design), kept);
  assert.equal(again.hasPrevious, true);
  again.previous = '{oops';
  assert.equal(again.restorePrevious().code, 'json');
  again.previous = '{"format": "x"}';
  assert.equal(again.restorePrevious().code, 'format');
  assert.equal(JSON.stringify(again.design), kept);
});

test('onChange gets the options of the change: {run: true} for a file, a link (adopt) and not for an edit, a revert or a restore', async () => {
  const ws = await open();
  const seen = [];
  ws.onChange = (o) => seen.push(o);
  ws.openText(ws.kit.serialise(edited(ws.base)), { run: true });
  ws.setDesign(edited(ws.base));
  ws.revert();
  ws.adopt(edited(ws.base), { run: true });
  ws.restorePrevious();
  assert.deepEqual(seen, [{ run: true }, {}, {}, { run: true }, {}]);
});

test('kit.rebuild refuses a table the design does not have by its own name: inherited names (constructor, toString, __proto__) are not tables', async () => {
  const kit = await createKit(BASE);
  const base = await kit.shipped();
  for (const name of ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__', 'nope']) {
    const tables = JSON.parse(`{${JSON.stringify(name)}: []}`.replace(/^\{"__proto__": \[\]\}$/, '{"__proto__": []}'));
    assert.throws(() => kit.rebuild(base, { tables }), /does not have/, name);
  }
  assert.doesNotThrow(() => kit.rebuild(base, { tables: { branch_cond: base.hardware.tables.branch_cond } }));
  const ws = await open();
  for (const name of ['constructor', 'toString']) assert.equal(ws.fromOverlay({ base: 'riscv-single', tables: { [name]: [] } }).code, 'overlay', name);
  // and the share reader lets the name through (it checks the form only): the refusal is the kit's
  const st = share.readSettingsFile(JSON.stringify({ format: 'risc-vista-settings', version: 1, ...state(), design: { base: 'riscv-single', tables: { constructor: [] } } }));
  assert.equal(ws.fromOverlay(st.design).code, 'overlay');
});

test('the size bound: an overlay over DESIGN_OVERLAY_LIMIT is refused when a state is read or written, one just under it is accepted', async () => {
  assert.equal(DESIGN_OVERLAY_LIMIT, 200_000);
  const field = (e) => e instanceof ShareError && e.code === 'field' && e.data.field === 'design' && /too large/.test(e.message);
  const over = { base: 'riscv-single', tables: { branch_cond: ['x'.repeat(DESIGN_OVERLAY_LIMIT)] } };
  assert.throws(() => share.readSettingsFile(JSON.stringify({ format: 'risc-vista-settings', version: 1, ...state(), design: over })), field);
  assert.throws(() => share.settingsFile(state(over)), field);
  await assert.rejects(() => share.encodeFragment(state(over)), field);
  // exactly at the limit is accepted, one character more is not (the length is that of the JSON of the normalised overlay)
  const pad = (n) => ({ base: 'riscv-single', tables: { branch_cond: ['x'.repeat(n)] } });
  const fixed = JSON.stringify(pad(0)).length;
  const exact = share.normalise(state(pad(DESIGN_OVERLAY_LIMIT - fixed)));
  assert.equal(JSON.stringify(exact.design).length, DESIGN_OVERLAY_LIMIT);
  assert.throws(() => share.normalise(state(pad(DESIGN_OVERLAY_LIMIT - fixed + 1))), field);
  // an isa list too long, too is a refusal of form
  assert.throws(() => share.normalise(state({ base: 'riscv-single', isa: Array(1001).fill('a') })), (e) => e instanceof ShareError && /isa/.test(e.message));
});

test('the strings: the format refusal names the file kind it is given; the link that is too long for a design points to Save design file', () => {
  const R = STRINGS.designWs.refused;
  assert.match(R.format('a.json', 'mavilera-design'), /not mavilera-design\)/);
  assert.match(R.format('a.json', 'some-other-kind'), /not some-other-kind\)/);
  assert.ok(!/mavilera-design/.test(R.format('a.json', 'some-other-kind')));
  const long = STRINGS.designWs.linkTooLong(9001, LINK_LIMIT);
  assert.ok(long.includes('Save design file') && long.includes('9,001') && long.includes('8,000'), long);
  assert.ok(STRINGS.designWs.overlayTooLong.includes('Save design file'));
  assert.match(STRINGS.designWs.linkNoDesign('x'), /carries no design.*still holds your edited design \(x\)/);
  assert.match(STRINGS.designWs.fileNoDesign('x'), /settings file carries no design/);
  assert.match(STRINGS.designWs.restored('x', true), /swaps them back/);
  assert.ok(!/swaps/.test(STRINGS.designWs.restored('x', false)));
});

test('main.js: the workspace switch key duplicates switchKey exactly (the shell module loads lazily); a link too long names Save design file; the overlay is computed once', () => {
  const m = /const dwsSwitchKey = \(entry\) => `([^`]*)`;/.exec(MAIN);
  assert.ok(m, 'dwsSwitchKey not found in main.js');
  for (const id of ['riscv-single', 'x']) assert.equal(m[1].replace('${entry.id}', id), switchKey({ id }));
  assert.equal(m[1].replace('${entry.id}', 'a'), 'pips.design.workspace.a');
  // the link: a design in a state that is too long gets the design message, other states the old one
  const copy = MAIN.slice(MAIN.indexOf('async function copyShareLink()'), MAIN.indexOf('function saveSettings()'));
  assert.match(copy, /design \? STRINGS\.designWs\.linkTooLong\(frag\.length, LINK_LIMIT\) : \(PROJECTS \? STRINGS\.projects\.tooLong : S\.tooLong\)/);
  // shareState serialises the working design once: its overlay is a parameter, computed by the caller once
  const st = MAIN.slice(MAIN.indexOf('function shareState('), MAIN.indexOf('async function copyShareLink()'));
  assert.match(st, /^function shareState\(design = sharedDesign\(\)\)/);
  assert.equal((st.match(/sharedDesign\(\)/g) ?? []).length, 1);
  for (const f of [copy, MAIN.slice(MAIN.indexOf('function saveSettings()'), MAIN.indexOf('async function applyShared('))]) assert.equal((f.match(/sharedDesign\(\)/g) ?? []).length, 1);
  assert.match(MAIN, /R\.format\(name, arch\.designs\.fileKind\)/);
});

// ---- the single-cycle view's side: Run from, the race and the failure of an edited design (the view's methods on a stand-in) ----------
const KEY = 'pips.single.source';
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
const CH06 = JSON.parse(readFileSync(join(ROOT, 'content/data/ch06-tables.json'), 'utf8'));
const V = SingleView.prototype;
/** The parts of a SingleView that useDesign, ensureDesign and setSource use; applySource records what the view would restart on. */
function standIn(over = {}) {
  const v = { designOn: true, pref: 'model', design: null, working: null, designRev: 0, loading: false, failed: null, usingDesign: false, ext: false, memsys: null,
    tables: CH06, applied: [], syncs: 0,
    syncSource() { this.syncs += 1; },
    applySource() { this.applied.push({ name: this.working?.name ?? null, design: this.design?.design ?? null, failed: this.failed }); },
    ensureDesign: V.ensureDesign, useDesign: V.useDesign, setSource: V.setSource, ...over };
  return v;
}
const working = (design, name) => ({ design, edited: true, name });
const rename = (d, name) => { const x = clone(d); x.hardware.name = name; return x; };

test('Run from: a design from a file or a link ({run: true}) selects Generated design and remembers it; the toggle or an edit alone does not', async () => {
  const ws = await open();
  const d = edited(ws.base);
  ls.clear();
  const v = standIn();
  await v.useDesign(working(d, 'mine')); // the toggle (or an edit)
  assert.equal(v.pref, 'model');
  assert.equal(ls.has(KEY), false);
  assert.equal(v.syncs > 0 && v.applied.length, 0, 'the source did not change: nothing restarts');
  await v.useDesign(working(d, 'mine'), { run: true }); // a file or a link
  assert.equal(v.pref, 'design');
  assert.equal(ls.get(KEY), 'design', 'as if the student had chosen it: remembered');
  assert.equal(v.applied.length, 1);
  assert.deepEqual(v.applied[0].design, d);
  // the book's design in a file also selects it
  const w2 = standIn();
  await w2.useDesign({ design: ws.base, edited: false, name: 'riscv_single' }, { run: true });
  assert.equal(w2.pref, 'design');
  assert.equal(w2.working, null);
  assert.equal(w2.applied.length, 1);
  // not available (the extension subset): the option is disabled by the view, so nothing is selected or stored
  ls.clear();
  const ext = standIn({ ext: true });
  await ext.useDesign(working(d, 'mine'), { run: true });
  assert.equal(ext.pref, 'model');
  assert.equal(ls.has(KEY), false);
  // closed workspace (null) with the source on Generated design: the book's design runs
  const closed = standIn({ pref: 'design' });
  await closed.useDesign(null);
  assert.equal(closed.working, null);
  assert.equal(closed.design.name, 'riscv_single');
});

test('rapid useDesign calls never apply a stale design: only the last one is applied (designRev is checked after the await)', async () => {
  const ws = await open();
  const d1 = rename(edited(ws.base), 'first');
  const d2 = rename(edited(ws.base), 'second');
  const d3 = rename(edited(ws.base), 'third');
  const v = standIn({ pref: 'design' });
  const calls = [v.useDesign(working(d1, 'first')), v.useDesign(working(d2, 'second')), v.useDesign(working(d3, 'third'))];
  await Promise.all(calls);
  assert.deepEqual(v.applied.map((a) => a.name), ['third'], 'one restart, on the last design');
  assert.equal(v.design.name, 'third');
  assert.equal(v.loading, false);
  // a setSource that is overtaken by useDesign does not apply either
  const w = standIn();
  const s = w.setSource('design');
  const u = w.useDesign(working(d1, 'first'));
  await Promise.all([s, u]);
  assert.deepEqual(w.applied.map((a) => a.name), ['first']);
  assert.equal(w.design.name, 'first');
});

test('a failing edited design falls back for this run only: the failure is shown, the student\'s stored Run from is not rewritten and the next design is tried again', async () => {
  const ws = await open();
  const broken = clone(ws.base);
  broken.hardware.components.pop(); // lower() refuses it
  ls.clear();
  ls.set(KEY, 'design');
  const v = standIn({ pref: 'design' });
  await v.useDesign(working(broken, 'broken'));
  assert.ok(v.failed, 'the failure is kept for the note');
  assert.equal(v.design, null);
  assert.equal(v.pref, 'design', 'in memory the choice stays (the next design is tried again)');
  assert.equal(ls.get(KEY), 'design', 'the stored choice is not rewritten');
  assert.equal(v.applied.length, 1);
  assert.equal(v.applied[0].design, null, 'the view restarts on its own model');
  assert.ok(v.applied[0].failed);
  await v.useDesign(working(edited(ws.base), 'fixed'));
  assert.equal(v.failed, null);
  assert.ok(v.design);
  assert.equal(v.applied.length, 2);
  assert.equal(ls.get(KEY), 'design');
});