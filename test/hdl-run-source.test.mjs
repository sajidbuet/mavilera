// hdl-run-source.test.mjs -- the run source of the multicycle and pipelined views (src/arch/riscv/ui/run-source.js, HDL Design Studio DS-3 step 3):
// the choice "Run from" (Teaching model, Generated design, Generated design with M), the design it loads and runs, the design workspace's
// working design (`useDesign`), the shell told of a choice (`onEntry`), a stale load never applied, a design that cannot load, and the settings in
// which the design is unavailable; DS-3b step 5b: and the RV32IM view's run source, which has no teaching model (only). The methods run on a stand-in with the fields the class keeps (as test/design-workspace.test.mjs does for the
// single-cycle view): no DOM. The views, the note and the select are checked in the browser by tools/hdl-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RunSource, RUN_VIEWS } from '../src/arch/riscv/ui/run-source.js';
import { designUnavailable } from '../src/arch/riscv/design-source.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';
import { pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
let fetchFails = false;
globalThis.fetch = async (u) => { // the design files, from the repository
  if (fetchFails) return { ok: false, status: 500, json: async () => ({}) };
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};

const P = RunSource.prototype;
/** The parts of a RunSource that its methods use; `apply` and `onSource` record what the view would do. */
function standIn(view, over = {}) {
  const key = `pips.${view}.source`;
  const stored = ls.get(key);
  const v = RUN_VIEWS[view];
  const s = { view, v, key, pref: v.choices.some((c) => c.value === stored) ? stored : 'model', design: null, working: null, rev: 0, using: false, modelDesign: null, loading: false,
    failed: null, applied: [], sources: 0, syncs: 0, unavailable: () => null, onEntry: null, onSource: null, message: null,
    apply() { this.applied.push({ pref: this.pref, using: this.using, working: this.working?.name ?? null, design: this.design?.name ?? null }); },
    sync() { this.syncs += 1; } };
  for (const m of ['entryId', 'choiceOf', 'canUse', 'refresh', 'isa', 'setSource', 'ensureDesign', 'useDesign', 'applySource', 'start', 'statusSuffix', 'rtlIds']) s[m] = P[m];
  Object.defineProperty(s, 'tag', { get: Object.getOwnPropertyDescriptor(P, 'tag').get });
  return Object.assign(s, over);
}
const clear = () => { ls.clear(); fetchFails = false; };
const kitFor = (id) => createKit(BASE, id);
const working = async (id, edit = (d) => d) => {
  const kit = await kitFor(id);
  const d = edit(await kit.shipped());
  return { design: d, edited: true, name: d.hardware.name, id };
};
const renamed = (name) => (d) => { d.hardware.name = name; return d; };

// first, before any test has loaded a design: the design modules keep a design that loaded, not a failure
test('a shipped design that cannot load is remembered as the teaching model, with the failure said and the program restarted on the teaching model', async () => {
  for (const view of ['multi', 'pipe']) {
    clear();
    fetchFails = true;
    const s = standIn(view);
    await s.setSource('design-m');
    assert.match(s.failed, /500/, view);
    assert.equal(s.pref, 'model', view);
    assert.equal(ls.get(s.key), 'model', view);
    assert.equal(s.applied.length, 1, view);
    assert.equal(s.refresh(), false, 'the teaching model runs');
    assert.equal(s.isa(), null);
  }
  clear();
});

// DS-3b step 5b: the RV32IM view has no teaching model: the design is its only source. A design that cannot load leaves the choice as it is, because there
// is nothing to fall back to (the view keeps the standard design it was made with). First in the file, as the one above: it needs a design not yet loaded.
test('rv32i: a design that cannot be loaded keeps the choice and stores nothing as the teaching model; the view keeps running the design it was made with', async () => {
  clear();
  fetchFails = true;
  const s = standIn('rv32i', { only: true, pref: 'design' });
  await s.setSource('design');
  assert.match(s.failed, /500/);
  assert.equal(s.pref, 'design');
  assert.equal(ls.get(s.key), 'design');
  assert.equal(s.applied.length, 1);
  assert.equal(s.refresh(), false, 'no design in use: the view makes its model from the standard design it holds');
  assert.equal(s.statusSuffix(), '');
  clear();
});
for (const view of ['multi', 'pipe']) {
  const [base, withM] = RUN_VIEWS[view].choices.map((c) => c.entry);

  test(`${view}: the choices name the design files of the view, the teaching model names the first (the book's design)`, () => {
    clear();
    const s = standIn(view);
    assert.equal(s.entryId(), base);
    assert.equal(s.choiceOf(base), 'design');
    assert.equal(s.choiceOf(withM), 'design-m');
    assert.equal(s.choiceOf('riscv-single'), null);
    s.pref = 'design-m';
    assert.equal(s.entryId(), withM);
    assert.deepEqual(RUN_VIEWS[view].choices.map((c) => c.label), ['Generated design', 'Generated design with M']);
  });

  test(`${view}: choosing a design without the shell loads it, remembers the choice and applies the source once; the design with M widens the instruction set`, async () => {
    clear();
    const s = standIn(view);
    await s.setSource('design-m');
    assert.equal(ls.get(s.key), 'design-m');
    assert.equal(s.applied.length, 1);
    assert.equal(s.refresh(), true, 'the view makes a new model of the design');
    assert.equal(s.using, true);
    assert.equal(s.tag, 'design-m');
    assert.ok(s.isa().includes('mul') && s.isa().includes('jalr'));
    assert.equal(s.refresh(), false, 'the same design again: the model stays');
    assert.equal(s.statusSuffix(), RISCV_STRINGS.designRun.status['design-m']);
    await s.setSource('design');
    s.refresh();
    assert.equal(s.isa(), null, 'the book\'s design has the profile\'s own instruction set: nothing to widen');
    assert.equal(s.statusSuffix(), RISCV_STRINGS.designRun.status.design);
    await s.setSource('model');
    assert.equal(s.refresh(), true, 'back to the teaching model');
    assert.equal(s.isa(), null, 'the teaching model: the profile\'s own instruction set');
    assert.equal(s.statusSuffix(), '');
    assert.equal(ls.get(s.key), 'model');
  });

  test(`${view}: with the shell, a choice is handed over (onEntry): the shell's useDesign applies the source; a shell that cannot (not mounted) leaves the view to load its own`, async () => {
    clear();
    const handed = standIn(view, { onEntry: async () => true });
    await handed.setSource('design');
    assert.equal(handed.applied.length, 0, 'nothing is loaded or applied here');
    assert.equal(handed.pref, 'design');
    assert.equal(handed.design, null);
    const own = standIn(view, { onEntry: async () => false });
    await own.setSource('design');
    assert.equal(own.applied.length, 1);
    assert.ok(own.design);
  });

  test(`${view}: a design loaded for an earlier choice is never applied (the later choice is)`, async () => {
    clear();
    const s = standIn(view);
    const a = s.setSource('design');
    const b = s.setSource('design-m');
    await Promise.all([a, b]);
    assert.equal(s.applied.length, 1);
    assert.equal(s.pref, 'design-m');
    assert.equal(s.design.name, view === 'multi' ? 'riscv_multi_m' : 'riscv_pipe_m');
  });

  test(`${view}: the working design of the entry the view follows is what the generated design runs; one of another entry is ignored; no design leaves the book's`, async () => {
    clear();
    const s = standIn(view, { pref: 'design' });
    await s.useDesign(await working(base, renamed('mine')));
    assert.equal(s.working.name, 'mine');
    assert.equal(s.applied.at(-1).working, 'mine');
    s.refresh();
    assert.equal(s.statusSuffix(), RISCV_STRINGS.designRun.statusEdited);
    assert.equal(s.design.name, 'mine');
    // DS-5 step 3 (WS-U-048): a working design with components that run their own RTL is labelled RTL
    s.working = { ...s.working, design: { ...s.working.design, hardware: { ...s.working.design.hardware, sources: { zz: { text: '' }, aa: { text: '' } } } } };
    assert.deepEqual(s.rtlIds(), ['aa', 'zz']);
    assert.equal(s.statusSuffix(), RISCV_STRINGS.designRun.statusRtl);
    await s.useDesign(await working(withM, renamed('other')));
    assert.equal(s.working, null, 'the working design of the entry the view does not follow');
    assert.notEqual(s.design.name, 'other');
    await s.useDesign(null);
    assert.equal(s.working, null);
    assert.ok(s.design, 'the book\'s design is loaded again');
    // an unedited working design is the book's design
    const clean = await working(base);
    clean.edited = false;
    await s.useDesign(clean);
    assert.equal(s.working, null);
  });

  test(`${view}: a design from a file or a link ({run: true}) selects the choice that runs the design of its entry and remembers it; the toggle or an edit alone does not`, async () => {
    clear();
    const s = standIn(view);
    await s.useDesign(await working(withM, renamed('mine')));
    assert.equal(s.pref, 'model');
    assert.equal(ls.has(s.key), false);
    await s.useDesign(await working(withM, renamed('mine')), { run: true });
    assert.equal(s.pref, 'design-m');
    assert.equal(ls.get(s.key), 'design-m');
    assert.equal(s.working.id, withM);
    assert.equal(s.applied.at(-1).working, 'mine');
    const t = standIn(view);
    await t.useDesign(await working(base, renamed('mine')), { run: true });
    assert.equal(t.pref, 'design');
    t.refresh();
    assert.equal(t.isa(), null, 'an edited design with the profile\'s own instruction set: nothing to widen');
    const u = standIn(view);
    await u.useDesign(await working(base, (d) => { d.hardware.isa = [...d.hardware.isa, 'bxx'].sort(); return d; }), { run: true });
    u.refresh();
    assert.deepEqual(u.isa(), u.working.design.hardware.isa, 'an edited design that adds a mnemonic: its own instruction set');
    assert.ok(u.isa().includes('bxx') && !u.isa().includes('mul'));
  });

  test(`${view}: where the settings do not allow the design, a design from a file does not select it, and the choice does not run`, async () => {
    clear();
    const blocked = view === 'multi' ? { memsys: { timed: true } } : { predictor: true };
    const s = standIn(view, { unavailable: () => designUnavailable({ view, ...blocked }) });
    await s.useDesign(await working(base, renamed('mine')), { run: true });
    assert.equal(s.pref, 'model', 'not selected');
    s.pref = 'design';
    s.design = (await import(`../src/arch/riscv/design-${view === 'multi' ? 'multi' : 'pipe'}.js`)).designFrom((await kitFor(base).then((k) => k.shipped())));
    assert.equal(s.canUse(), false);
    assert.equal(s.refresh(), false);
    assert.equal(s.isa(), null);
  });

  test(`${view}: an edited design that cannot be lowered keeps the choice and says why; the next working design is tried`, async () => {
    clear();
    const w = await working(base, (d) => { delete d.hardware.nets; return d; }); // cannot be lowered
    const e = standIn(view, { pref: 'design' });
    await e.useDesign(w);
    assert.ok(e.failed, 'the failure is said');
    assert.equal(e.pref, 'design', 'the choice stays');
    assert.equal(ls.has(e.key), false, 'nothing is stored');
    assert.equal(e.refresh(), false, 'the model stays the teaching model');
    await e.useDesign(await working(base, renamed('fixed')));
    assert.equal(e.failed, null);
    assert.equal(e.refresh(), true);
    assert.equal(e.design.name, 'fixed');
  });
}

test('the reasons a design is unavailable are the view\'s own strings, one for each rule', () => {
  for (const [view, keys] of [['multi', ['memsys']], ['pipe', ['early', 'hazard', 'memsys', 'predictor']]]) {
    assert.deepEqual(Object.keys(RUN_VIEWS[view].reasons).sort(), keys);
    for (const k of keys) assert.equal(typeof RUN_VIEWS[view].reasons[k], 'string');
  }
});

test('the strings of the run source: the status words and the "?" paragraphs say what the tests established and no more', () => {
  const R = RISCV_STRINGS.designRun;
  assert.equal(R.runFrom, 'Run from');
  assert.deepEqual([R.runModel, R.runDesign, R.runDesignM], ['Teaching model', 'Generated design', 'Generated design with M']);
  for (const view of ['multi', 'pipe']) {
    for (const c of ['design', 'design-m']) {
      const text = R.info[view][c].join(' ');
      assert.match(text, /not been run on hardware/);
      assert.ok(!/(matches|equals|identical to|verified against) (the )?(book'?s? )?RTL/i.test(text), `${view} ${c}: no claim about the book's RTL`);
      if (c === 'design-m') assert.match(text, /no counterpart in the book/), assert.match(text, /instruction-level simulator/);
      else assert.match(text, /teaching model/);
    }
  }
  assert.match(R.info.multi.design[0], /jalr/);
  assert.match(R.noteEdited('x'), /edited design x/);
  assert.match(R.editedHint('x', 'Generated design with M'), /"Generated design with M" in Run from/);
});

// ---- the RV32IM view (DS-3b step 5b) ---------------------------------------------------------------------------------------------

const rv = (over = {}) => standIn('rv32i', { only: true, pref: 'design', ...over });

test('rv32i: the one choice is the design of the RV32IM entry; the teaching model is not offered and is not chosen', async () => {
  clear();
  assert.deepEqual(RUN_VIEWS.rv32i.choices.map((c) => [c.value, c.entry, c.label]), [['design', 'riscv-rv32im', 'Generated design']]);
  assert.equal(RUN_VIEWS.rv32i.only, true);
  assert.equal(RUN_VIEWS.rv32i.profile, 'rv32im');
  assert.deepEqual(Object.keys(RUN_VIEWS.rv32i.reasons), [], 'nothing makes the design unavailable');
  const s = rv();
  assert.equal(s.entryId(), 'riscv-rv32im');
  assert.equal(s.choiceOf('riscv-rv32im'), 'design');
  assert.equal(s.choiceOf('riscv-pipe'), null);
  await s.setSource('model');
  assert.equal(s.pref, 'design', 'there is no teaching model to choose');
  assert.equal(s.applied.length, 1);
  assert.ok(s.design);
  assert.equal(s.design.name, 'riscv_rv32im');
  assert.equal(s.refresh(), true);
  assert.equal(s.using, true);
  assert.equal(s.isa(), null, 'the design declares the profile\'s own instruction set (RV32I and M): nothing to widen');
  assert.equal(s.statusSuffix(), RISCV_STRINGS.designRun.status.design);
  assert.ok(RISCV_STRINGS.designRun.info.rv32i.design.join(' ').match(/instruction-level simulator/));
  assert.match(RISCV_STRINGS.designRun.info.rv32i.design.join(' '), /not been run on hardware/);
});

test('rv32i: a design loaded before the view (the content\'s) is the one in use at once, and start() loads nothing', async () => {
  clear();
  const loaded = (await import('../src/arch/riscv/design-rv32im.js')).designFrom(await (await kitFor('riscv-rv32im')).shipped());
  const s = rv({ design: loaded, canUse: P.canUse });
  assert.equal(s.canUse(), true);
  assert.equal(s.refresh(), true);
  await s.start();
  assert.equal(s.applied.length, 0, 'start does not load or apply it again');
  assert.equal(s.design, loaded);
});

test('rv32i: the working design of its entry is what runs, an edit that adds a mnemonic widens the instruction set, a design from a file selects the choice, and an edit that cannot be lowered keeps the choice and says why', async () => {
  clear();
  const s = rv();
  await s.useDesign(await working('riscv-rv32im', renamed('mine')));
  assert.equal(s.working.name, 'mine');
  assert.equal(s.applied.at(-1).working, 'mine');
  s.refresh();
  assert.equal(s.statusSuffix(), RISCV_STRINGS.designRun.statusEdited);
  assert.equal(s.design.name, 'mine');
  await s.useDesign(await working('riscv-pipe', renamed('other')));
  assert.equal(s.working, null, 'the working design of another entry is not this view\'s');
  await s.useDesign(null);
  assert.equal(s.working, null);
  assert.equal(s.design.name, 'riscv_rv32im', 'the standard design is loaded again');
  const u = rv();
  await u.useDesign(await working('riscv-rv32im', (d) => { d.hardware.isa = [...d.hardware.isa, 'bxx'].sort(); return d; }), { run: true });
  u.refresh();
  assert.deepEqual(u.isa(), u.working.design.hardware.isa);
  assert.ok(u.isa().includes('bxx') && u.isa().includes('mul'));
  clear(); // the file above stored the choice
  const bad = rv();
  await bad.useDesign(await working('riscv-rv32im', (d) => { delete d.hardware.nets; return d; }));
  assert.ok(bad.failed, 'the failure is said');
  assert.equal(bad.pref, 'design', 'the choice stays');
  assert.equal(ls.has(bad.key), false, 'nothing is stored');
  assert.equal(bad.refresh(), false, 'the view runs the standard design it holds');
  await bad.useDesign(await working('riscv-rv32im', renamed('fixed')));
  assert.equal(bad.failed, null);
  assert.equal(bad.refresh(), true);
  assert.equal(bad.design.name, 'fixed');
});

test('rv32i: the strings of the run source that only this view has', () => {
  const R = RISCV_STRINGS.designRun;
  assert.equal(typeof R.onlyDesign, 'string');
  assert.match(R.failedOnly('x'), /Running the standard design\.$/);
  assert.ok(!/teaching model\.$/.test(R.failedOnly('x')), 'there is no teaching model to run');
});