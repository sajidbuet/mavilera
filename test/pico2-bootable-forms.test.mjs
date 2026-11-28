// pico2-bootable-forms.test.mjs -- P1-H3 step 6 (ADR-0013 §1, §6, Consequences): the hardware session loads a MAVILERA build in the form
// chosen in the Program section (RAM image by default, the flash image when "Keep after a reset" is ticked), keeps the choice in this
// browser, and offers the board image's notes (a write of zero to mtvec) for the panel; an imported or Pico SDK program has one image
// of its own and no choice. Against the mock PICOBOOT device: sequencing only, no real board (checks B1-B6 deferred, D65).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { descriptor } from '../src/arch/pico2/index.js';
import { HardwareSession, canLoad, artifactOf, hasForms, bootNotes } from '../src/arch/pico2/hw/session.js';
import { Records, memoryStore } from '../src/arch/pico2/hw/records.js';
import { REBOOT2 } from '../src/arch/pico2/hw/transport.js';
import { MockPicobootDevice, MockUsb } from './fixtures/mock-picoboot.mjs';
import { flashArtifact, programOf } from './fixtures/pico2-images.mjs';
import { PICO2_STRINGS } from '../src/arch/pico2/strings.js';

for (const k of ['log', 'warn', 'error']) console[k] = () => {};
const FAST = { endpoint: 200, commandStatus: 200, reset: 200 };
const L = descriptor.language;
const dir = new URL('../content/pico2/templates/', import.meta.url);
const asm = (text) => L.assemble([{ name: 't.s', text }], { profile: 'hazard3', options: { clock: '4' } });
const blink = () => asm(readFileSync(new URL('blink.s', dir), 'utf8'));

/** A localStorage stand-in. */
function storage(init = {}) { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m }; }

function world(program, ls = storage()) {
  const mu = new MockUsb();
  const board = mu.plug(new MockPicobootDevice({ serialNumber: 'BOARD0' }), { granted: true });
  const s = new HardwareSession({ g: { navigator: { usb: mu }, isSecureContext: true, localStorage: ls }, records: new Records(memoryStore()), timeouts: FAST });
  s.attach({ project: () => ({ id: 'p1', name: 'Blink' }), program: () => program, build: async () => program, message: () => {} });
  s.confirmUi = async () => true;
  return { board, s, ls };
}

test('hasForms: a MAVILERA build has both forms; an imported or Pico SDK program (its own image) has none', () => {
  const p = blink();
  assert.equal(hasForms(p), true);
  assert.equal(hasForms(programOf(flashArtifact())), false);
  assert.equal(hasForms(null), false);
  assert.deepEqual(canLoad(p, 'ram'), { ok: true, kind: 'ram' });
  assert.deepEqual(canLoad(p, 'flash'), { ok: true, kind: 'flash' });
  const imported = programOf(flashArtifact());
  assert.equal(artifactOf(imported, 'ram'), artifactOf(imported, 'flash'), 'the form does not change an imported image');
});

test('the form is kept in this browser: RAM by default, flash once chosen; setForm emits it', () => {
  const w = world(blink());
  assert.equal(w.s.form, 'ram');
  const seen = [];
  w.s.on('form', (f) => seen.push(f));
  w.s.setForm('flash');
  assert.equal(w.s.form, 'flash'); assert.deepEqual(seen, ['flash']);
  assert.equal(w.ls.getItem('pips.pico2.loadForm'), 'flash');
  assert.equal(world(blink(), w.ls).s.form, 'flash', 'a new session reads the choice back');
  w.s.setForm('anything'); assert.equal(w.s.form, 'ram');
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  const b = world(blink(), broken);
  assert.equal(b.s.form, 'ram', 'storage that throws: RAM');
  b.s.setForm('flash'); assert.equal(b.s.form, 'flash', 'chosen for this page even when it cannot be kept');
});

test('Load writes the chosen form: RAM image -> SRAM and REBOOT2 RAM_IMAGE; flash image -> erased, written, FLASH_UPDATE', async () => {
  const p = blink();
  for (const form of ['ram', 'flash']) {
    const w = world(p);
    w.s.setForm(form);
    const r = await w.s.load();
    assert.equal(r.ok, true, `${form}: ${JSON.stringify(r.error)}`);
    const a = artifactOf(p, form);
    assert.equal(a.kind, form);
    for (const pg of a.pages) assert.deepEqual([...w.board.bytes(pg.address, 256)], [...pg.bytes], `${form}: page 0x${pg.address.toString(16)}`);
    assert.equal(w.board.reboots.length, 1);
    assert.equal(w.board.reboots[0].flags, form === 'ram' ? REBOOT2.ramImage : REBOOT2.flashUpdate);
    assert.equal(w.board.names().includes('erase'), form === 'flash');
    const rec = await w.s.records.board('BOARD0');
    assert.equal(rec.kind, form, `${form}: recorded`);
  }
});

test('bootNotes: a build that writes zero to mtvec carries the warning in both forms; the templates and imported programs none', () => {
  const p = asm('_start: csrw mtvec, zero\n ebreak\n');
  for (const form of ['ram', 'flash']) {
    const n = bootNotes(p, form).filter((x) => x.warning);
    assert.equal(n.length, 1, form);
    assert.equal(n[0].message, PICO2_STRINGS.boot.mtvecZero(['0x20000000']));
  }
  assert.deepEqual(bootNotes(blink(), 'ram').filter((x) => x.code === 'mtvecZero'), []);
  assert.deepEqual(bootNotes(programOf(flashArtifact()), 'ram'), []);
});

test('the panel\'s texts name the form as ADR-0013 asks; no text says a program written here is only simulated', () => {
  const S = PICO2_STRINGS.hw;
  assert.match(S.summary.built('Blink', 2, 'ram', 3), /RAM image \(gone at the next reset\)/);
  assert.match(S.summary.built('Blink', 2, 'flash', 3), /flash image/);
  assert.ok(S.view.keepShort && S.keepTitle);
  for (const t of [S.notBootable, S.view.notBootableShort, S.summary.notBootable, ...S.view.programHelp]) assert.doesNotMatch(t, /only simulated/i);
});
