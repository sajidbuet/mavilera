// contract-v16.test.mjs -- contract version 16, DRAFT (opened 2026-11-20 for the Design Studio's design workspace, DS-2 step 3;
// docs/architecture/arch-contract.md §33): Descriptor.designs (the design files a view runs) and ViewInstance.useDesign. Only the
// RISC-V module declares the field; every other descriptor is unchanged and passes the conformance suite (arch-contract.test.mjs).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONTRACT_VERSION, validateDescriptor } from '../src/arch/contract.js';
import { ARCHITECTURES } from '../src/arch/registry.js';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { shareSchema } from '../src/shell/share-schema.js';

const files = () => riscv.designs.files;
const withDesigns = (designs) => ({ ...riscv, designs });
const bad = (designs) => validateDescriptor(withDesigns(designs));
const one = (patch) => ({ ...riscv.designs, files: [{ ...files()[0], ...patch }] });

test('v16 draft: the version, and the RISC-V descriptor that declares the design files', () => {
  assert.equal(CONTRACT_VERSION, 16);
  assert.deepEqual(validateDescriptor(riscv), []);
  assert.equal(riscv.designs.fileKind, 'mavilera-design');
  // DS-3 step 3: the single-cycle design, and for each of the multicycle and pipelined views the book's processor and its extension with M
  assert.deepEqual(files().map((f) => ({ id: f.id, view: f.view, profile: f.profile, title: f.title })), [
    { id: 'riscv-single', view: 'single', profile: 'ch06', title: 'design.titleSingle' },
    { id: 'riscv-multi', view: 'multi', profile: 'ch07', title: 'design.titleMulti' },
    { id: 'riscv-multi-m', view: 'multi', profile: 'ch07', title: 'design.titleMultiM' },
    { id: 'riscv-pipe', view: 'pipe', profile: 'ch08', title: 'design.titlePipe' },
    { id: 'riscv-pipe-m', view: 'pipe', profile: 'ch08', title: 'design.titlePipeM' },
    // DS-3b step 5b: the application's own RV32IM processor, run by its own view
    { id: 'riscv-rv32im', view: 'rv32i', profile: 'rv32im', title: 'design.titleRv32im' },
  ]);
  for (const f of files()) {
    assert.equal(typeof f.load, 'function');
    // the view it names is a datapath view, whose own profile it is
    assert.equal(riscv.views.find((v) => v.id === f.view).profile, f.profile, f.id);
    assert.equal(typeof riscv.strings.design[f.title.split('.')[1]], 'string', `${f.id}: the title is a string of the descriptor`);
  }
  assert.equal(files()[0].exercises, 'content/designs/exercises/index.json');
  assert.ok(files().slice(1).every((f) => f.exercises === undefined), 'one index names the design exercises (DS-3 step 5: it lists those of every design, each exercise naming the design file it opens)');
});

test('v16 draft (DS-3): several files may name one view, the shape of Descriptor.designs is unchanged, and the views that follow them offer the choice', async () => {
  const byView = Object.groupBy(files(), (f) => f.view);
  assert.deepEqual(Object.fromEntries(Object.entries(byView).map(([v, fs]) => [v, fs.length])), { single: 1, multi: 2, pipe: 2, rv32i: 1 });
  assert.deepEqual(bad(riscv.designs), [], 'the validator accepts two files for one view');
  assert.deepEqual(Object.keys(files()[1]).sort(), ['id', 'load', 'profile', 'title', 'view'], 'no new field in a design file entry');
  // the validator still refuses what it refused: a second file of a view cannot reuse an id, name a view of another profile or an unknown view
  assert.ok(bad({ ...riscv.designs, files: [...files(), { ...files()[1] }] }).some((e) => /designs\.files: id riscv-multi/.test(e)));
  assert.ok(bad({ ...riscv.designs, files: [...files(), { ...files()[1], id: 'riscv-multi-x', profile: 'ch08' }] }).some((e) => /profile ch08/.test(e)));
  // the views' instances: the multicycle and pipelined views have the choice (designEntry, useDesign, assembleIsa); the single-cycle view has useDesign only
  const { RunSource } = await import('../src/arch/riscv/ui/run-source.js').catch(() => ({}));
  assert.equal(typeof RunSource, 'function');
});

test('only the RISC-V and (DS-4) SAP-1 modules declare designs; the others are unchanged and valid', async () => {
  for (const [id, load] of Object.entries(ARCHITECTURES)) {
    const { descriptor: d } = await load();
    assert.equal(d.designs !== undefined, id === 'riscv' || id === 'sap-1', id);
    assert.deepEqual(validateDescriptor(d), [], id);
  }
});

test('the validator: fileKind, files, ids, view, profile, title and load', () => {
  assert.deepEqual(bad(riscv.designs), []);
  assert.ok(bad({ ...riscv.designs, fileKind: '' }).some((e) => /fileKind/.test(e)));
  assert.ok(bad({ ...riscv.designs, fileKind: 'Design File' }).some((e) => /fileKind/.test(e)));
  assert.ok(bad({ ...riscv.designs, fileKind: 7 }).some((e) => /fileKind/.test(e)));
  assert.ok(bad({ ...riscv.designs, files: [] }).some((e) => /non-empty/.test(e)));
  assert.ok(bad({ ...riscv.designs, files: undefined }).some((e) => /non-empty/.test(e)));
  assert.ok(bad({ fileKind: 'mavilera-design' }).some((e) => /non-empty/.test(e)));
  // ids: ID syntax and unique
  assert.ok(bad(one({ id: 'Bad Id' })).some((e) => /designs\.files: id/.test(e)));
  const twice = { ...riscv.designs, files: [files()[0], { ...files()[0] }] };
  assert.ok(bad(twice).some((e) => /designs\.files: id riscv-single/.test(e)));
  // the view: one of the descriptor's views, a datapath view
  assert.ok(bad(one({ view: 'nowhere' })).some((e) => /view nowhere/.test(e)));
  assert.ok(bad(one({ view: 'isa' })).some((e) => /view isa/.test(e)), 'the instruction view cannot run a design');
  // the profile: one of the descriptor's profiles, and the view's own
  assert.ok(bad(one({ profile: 'nope' })).some((e) => /profile nope/.test(e)));
  assert.ok(bad(one({ profile: 'ch08' })).some((e) => /profile ch08/.test(e)), 'a profile of another view');
  // the title: a string key that resolves
  assert.ok(bad(one({ title: 'design.noSuchKey' })).some((e) => /title/.test(e)));
  assert.ok(bad(one({ title: 'single' })).some((e) => /title/.test(e)), 'a key that is not a string');
  assert.ok(bad(one({ title: 7 })).some((e) => /title/.test(e)));
  assert.ok(bad(one({ title: undefined })).some((e) => /title/.test(e)));
  assert.deepEqual(bad(one({ title: 'single.runFrom' })), [], 'any dotted key that resolves to a string');
  // load: a function
  assert.ok(bad(one({ load: 'x' })).some((e) => /load\(\)/.test(e)));
  assert.ok(bad(one({ load: undefined })).some((e) => /load\(\)/.test(e)));
});

// DS-2 step 5: the design exercises. A design file may name an index of them (designs.files[].exercises), and the module's exercises may
// have `checkDesign`; only the RISC-V module has either.
test('v16 draft (DS-2 step 5): designs.files[].exercises and exercises.checkDesign: declared by RISC-V alone, validated', async () => {
  assert.equal(files()[0].exercises, 'content/designs/exercises/index.json');
  assert.equal(typeof riscv.exercises.checkDesign, 'function');
  for (const [id, load] of Object.entries(ARCHITECTURES)) {
    const { descriptor: d } = await load();
    assert.equal(d.exercises?.checkDesign !== undefined, id === 'riscv' || id === 'sap-1', `${id}: checkDesign`);
  }
  assert.deepEqual(bad(one({ exercises: undefined })), [], 'optional');
  for (const x of [7, 'exercises/index.json', 'content/../x.json', 'content/designs/exercises/index.html', '']) {
    assert.ok(bad(one({ exercises: x })).some((e) => /exercises/.test(e)), JSON.stringify(x));
  }
  assert.ok(validateDescriptor({ ...riscv, exercises: { ...riscv.exercises, checkDesign: 'x' } }).some((e) => /checkDesign/.test(e)));
  const { designs: _d, ...without } = riscv;
  assert.ok(validateDescriptor({ ...without, exercises: riscv.exercises }).some((e) => /checkDesign/.test(e)), 'needs designs');
});
test('the share schema names the designs a state may carry; a module without any names none', async () => {
  assert.deepEqual(shareSchema(riscv).designs, ['riscv-single', 'riscv-multi', 'riscv-multi-m', 'riscv-pipe', 'riscv-pipe-m', 'riscv-rv32im']);
  const { descriptor: sap1 } = await ARCHITECTURES['sap-1']();
  assert.deepEqual(shareSchema(sap1).designs, ['sap1']); // DS-4
  const { descriptor: sap2 } = await ARCHITECTURES['sap-2']();
  assert.deepEqual(shareSchema(sap2).designs, []);
});

// The shipped design that cannot load keeps the DS-1 behaviour: remembered as the student's choice of the teaching model (the edited
// design's failure does not rewrite it: test/design-workspace.test.mjs). Here, before anything has loaded the design file (the loader
// keeps a design that loaded), with the file missing.
test('v16: the shipped design that cannot load is remembered as the teaching model (DS-1 behaviour kept for the book\'s design)', async () => {
  const { SingleView } = await import('../src/arch/riscv/ui/single-view.js');
  const ls = new Map();
  globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
  ls.set('pips.single.source', 'design');
  const V = SingleView.prototype;
  const v = { designOn: true, pref: 'design', design: null, working: null, designRev: 0, loading: false, failed: null, ext: false, memsys: null, tables: {},
    applied: 0, syncSource() {}, applySource() { this.applied += 1; }, ensureDesign: V.ensureDesign, setSource: V.setSource };
  await v.setSource('design');
  assert.ok(v.failed && /500/.test(v.failed));
  assert.equal(v.pref, 'model');
  assert.equal(ls.get('pips.single.source'), 'model');
  assert.equal(v.applied, 1);
});
test('v16 draft (DS-3b step 5b): Profile.menu: false keeps a view\'s own profile out of the profile menu and out of the profiles a link may name; the validator takes a boolean only', () => {
  const rv = riscv.engine.profiles.find((p) => p.id === 'rv32im');
  assert.equal(rv.menu, false);
  assert.equal(riscv.views.find((v) => v.id === 'rv32i').profile, 'rv32im', 'a view names it, so engine.profiles lists it');
  assert.deepEqual(riscv.engine.profiles.filter((p) => p.menu !== false).map((p) => p.id), ['iss', 'iss-priv', 'ch06', 'ch07', 'ch08', 'ch11'], 'the menu is that of before');
  assert.deepEqual(shareSchema(riscv).profiles, ['iss', 'iss-priv', 'ch06', 'ch07', 'ch08', 'ch11']);
  assert.equal(shareSchema(riscv).defaultProfile, 'iss');
  const withMenu = (menu) => validateDescriptor({ ...riscv, engine: { ...riscv.engine, profiles: riscv.engine.profiles.map((p) => (p.id === 'rv32im' ? { ...p, menu } : p)) } });
  assert.deepEqual(withMenu(true), []);
  assert.deepEqual(withMenu(false), []);
  assert.ok(withMenu('no').some((e) => /profile rv32im: menu no/.test(e)));
  // only RISC-V sets it; the shell reads it where it builds the menu
  assert.ok(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').includes('p.menu !== false'));
});
