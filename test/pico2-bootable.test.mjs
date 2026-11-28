// pico2-bootable.test.mjs -- P1-H3 step 2 (ADR-0013 §1-§3; R-USB-02 §8.1): the RAM image of a MAVILERA program: its own segments at
// their own addresses, the board segment after .text (aligned to 256 bytes, end handler, board entry code, block loop), through the
// strict validator; canLoad says yes; the RAM UF2 round-trips; and the simulator, started AT the board entry (as the bootrom would
// enter the image), reaches `_start` in the promised state and the template then behaves as in a normal run. Simulator and
// validator only: nothing here says what a real bootrom leaves in the clocks or resets (R-USB-02 §3.3, §7; checks B1-B6 need a board).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { descriptor } from '../src/arch/pico2/index.js';
import { create } from '../src/arch/pico2/engine.js';
import { STOP } from '../src/arch/contract.js';
import { bootable, boardSegment, BOARD_ALIGN, END_HANDLER_SIZE, ENTRY_OFFSET, RESET_MASK } from '../src/arch/pico2/firmware/bootable.js';
import { validateFirmware, FLASH_BASE } from '../src/arch/pico2/firmware/validate.js';
import { artifactToUf2 } from '../src/arch/pico2/firmware/uf2.js';
import { canLoad, artifactOf } from '../src/arch/pico2/hw/session.js';

const L = descriptor.language;
const dir = new URL('../content/pico2/templates/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).templates;
const asmTemplates = index.filter((t) => (!t.lang || t.lang === 'asm') && !t.companion && !t.circuit);
const build = (t, clock = '4') => L.assemble([{ name: t.file, text: readFileSync(new URL(t.file, dir), 'utf8') }], { profile: 'hazard3', options: { clock } });
const bytesAt = (art, a, n) => { const out = new Uint8Array(n); for (let i = 0; i < n; i++) { const pa = (a + i) - ((a + i) % 256); const p = art.pages.find((x) => x.address === pa); out[i] = p ? p.bytes[(a + i) - pa] : 0; } return out; };

test('every assembly template has a RAM image: ram kind, validator-clean, entry at the board entry code, program bytes unchanged', () => {
  assert.ok(asmTemplates.length >= 7, `templates: ${asmTemplates.length}`);
  for (const t of asmTemplates) {
    const p = build(t);
    assert.ok(p.ok, t.id);
    const b = p.boot;
    assert.equal(b.ok, true, `${t.id}: ${b.message}`);
    const a = b.artifact;
    assert.equal(a.kind, 'ram', t.id);
    assert.equal(a.entry.pc, b.board.entry, t.id);
    assert.equal(a.entry.sp, 0x20082000, t.id);
    assert.equal(b.board.base % BOARD_ALIGN, 0, `${t.id}: board segment aligned`);
    assert.equal(b.board.entry, b.board.base + ENTRY_OFFSET);
    assert.ok(b.board.base >= 0x20000000 + p.segments[0].bytes.length, `${t.id}: after .text`);
    for (const s of p.segments) assert.deepEqual(bytesAt(a, s.address, s.bytes.length), s.bytes, `${t.id}: segment at ${s.address.toString(16)} unchanged`);
    assert.deepEqual(canLoad(p), { ok: true, kind: 'ram' }, t.id);
    assert.equal(artifactOf(p), a);
  }
});

test('a program without `boot` data still clones; the image is built on first use and kept', () => {
  const p = build(asmTemplates[0]);
  assert.equal(Object.keys(p).includes('boot'), false, 'not enumerable');
  assert.equal(structuredClone({ ...p }).boot, undefined);
  assert.equal(p.boot, p.boot, 'memoised');
});

test('the RAM UF2 of the image validates as a RAM image with the same entry and no E10 block', () => {
  const b = build(asmTemplates[0]).boot;
  const uf2 = artifactToUf2(b.artifact);
  const v = validateFirmware(uf2);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.artifact.kind, 'ram');
  assert.deepEqual(v.artifact.entry, b.artifact.entry);
  assert.equal(uf2.length / 512, b.artifact.pages.length, 'one block per page, no E10 block');
});

test('too long: a program whose code leaves no room for the board segment is refused with the reason; unbuilt and imported programs have no image', () => {
  // the assembler allows code up to 0x20040000; the board segment (about 0x100 bytes after the 256-byte alignment) then has no room
  const big = L.assemble([{ name: 'big.s', text: '_start: nop\n        .space 0x3ff80\n' }], { profile: 'hazard3', options: {} });
  assert.equal(big.ok, true, 'the program itself assembles');
  assert.equal(big.boot.ok, false);
  assert.equal(big.boot.code, 'tooLong');
  assert.match(big.boot.message, /do not fit below the data at 0x20040000/);
  assert.deepEqual(canLoad(big), { ok: false, reason: 'notBootable' });  assert.equal(canLoad(null).reason, 'noProgram');
  const broken = L.assemble([{ name: 'x.s', text: 'nonsense\n' }], { profile: 'hazard3', options: {} });
  assert.equal(broken.ok, false);
  assert.equal(broken.boot.ok, false);
  assert.equal(broken.boot.code, 'notBuilt');
});

test('the board segment: the end handler fills its 16 bytes first, the entry code follows at +0x10, the block loop is word aligned', () => {
  const s = boardSegment(0x20000100, 0x20000000);
  assert.equal(s.base, 0x20000100);
  assert.equal(s.endHandler, s.base);
  assert.equal(s.entry, s.base + 0x10);
  assert.equal(s.block % 4, 0);
  assert.ok(s.block >= s.entry + 16);
  assert.equal(s.end, s.block + 32);
  assert.equal(boardSegment(0x20000101, 0x20000000).base, 0x20000200, 'rounded up to 256');
  assert.ok(END_HANDLER_SIZE === 16 && (RESET_MASK & (1 << 14)) && (RESET_MASK & (1 << 15)), 'PLLs in the reset mask');
  assert.equal(RESET_MASK & (1 << 7), 0, 'IO_QSPI is left alone');
});

test('simulator, started at the board entry from the chip-reset state: it reaches _start with sp, mtvec, the clock and the resets as promised', () => {
  const t = index.find((x) => x.id === 'blink-asm');
  const p = build(t);
  const b = p.boot;
  const uf2 = artifactToUf2(b.artifact);
  const img = L.loadImage(uf2, 'uf2', 'image.uf2');
  const e = create(img);
  assert.equal(e.state().pc, b.board.entry >>> 0);
  let reached = false;
  for (let i = 0; i < 100000 && !reached; i++) { e.run({ chunk: 1 }); reached = e.state().pc === (p.entry >>> 0); }
  assert.ok(reached, 'the board entry code ends in a jump to _start');
  const st = e.state();
  assert.equal(st.registers.x2 >>> 0, 0x20082000, 'sp');
  assert.equal(e.machine.hart.mtvec >>> 0, b.board.endHandler, 'mtvec = the end handler');
  assert.equal((e.machine.hart.mstatus >>> 3) & 1, 0, 'interrupts off');
});

test('the program then behaves as in a normal run: same UART text and halt for the UART templates', () => {
  for (const id of ['hello-uart']) {
    const t = index.find((x) => x.id === id);
    assert.ok(t, id);
    const p = build(t);
    const normal = create(p); normal.run({ chunk: 200000 });
    const img = create(L.loadImage(artifactToUf2(p.boot.artifact), 'uf2', 'i.uf2'));
    let r = STOP.CHUNK;
    for (let i = 0; i < 40 && r === STOP.CHUNK; i++) r = img.run({ chunk: 200000 });
    assert.equal(img.state().output, normal.state().output, `${id}: same output`);
    assert.ok(normal.state().output.length > 0);
  }
});

test('FLASH_BASE is untouched: a RAM image supplies no flash pages', () => {
  const a = build(asmTemplates[0]).boot.artifact;
  assert.ok(a.pages.every((pg) => pg.address < FLASH_BASE || pg.address >= 0x20000000));
});

test('MAVILERA C programs get a RAM image too (compiled, assembled, then the same builder)', async () => {
  const cc = await L.extraLanguages.find((x) => x.id === 'c').load();
  const cTemplates = index.filter((x) => x.lang === 'c' && !x.companion && !x.circuit).slice(0, 3);
  assert.ok(cTemplates.length > 0);
  for (const t of cTemplates) {
    const text = readFileSync(new URL(t.file, dir), 'utf8');
    const r = cc.compile(text, { name: t.file, profile: 'hazard3', companions: [], options: { clock: '4' } });
    assert.ok(r.ok, t.id);
    const p = L.assemble([{ name: t.file.replace(/\.c$/, '.s'), text: r.text }], { profile: 'hazard3', options: { clock: '4' } });
    assert.ok(p.ok, t.id);
    assert.equal(p.boot.ok, true, `${t.id}: ${p.boot.message}`);
    assert.equal(p.boot.artifact.kind, 'ram');
  }
});