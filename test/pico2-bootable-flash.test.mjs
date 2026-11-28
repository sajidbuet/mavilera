// pico2-bootable-flash.test.mjs -- P1-H3 step 3 (ADR-0013 §1, §2; R-USB-02 §8.1 "P artifact"): the packaged flash image of a
// MAVILERA program: the block at 0x10000000 with an IMAGE_DEF, an ENTRY_POINT (the board entry code, in the SRAM) and an absolute
// LOAD_MAP, the code with the board segment and the data as payload from 0x10000100. It passes the strict validator (LOAD_MAP, step
// 1), its UF2 round-trips, and the simulator's boot (the bootrom's copy, step 1) gives the SRAM of the RAM form, the board entry
// and the same behaviour. Simulator and validator only: whether a real bootrom boots such a RISC-V image (R-USB-02 checks B2, B4)
// needs a board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { descriptor } from '../src/arch/pico2/index.js';
import { create } from '../src/arch/pico2/engine.js';
import { PAYLOAD_AT, bootable } from '../src/arch/pico2/firmware/bootable.js';
import { validateFirmware, FLASH_BASE } from '../src/arch/pico2/firmware/validate.js';
import { artifactToUf2 } from '../src/arch/pico2/firmware/uf2.js';
import { canLoad, artifactOf } from '../src/arch/pico2/hw/session.js';

const L = descriptor.language;
const dir = new URL('../content/pico2/templates/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).templates;
const asmTemplates = index.filter((t) => (!t.lang || t.lang === 'asm') && !t.companion && !t.circuit);
const build = (t, clock = '4') => L.assemble([{ name: t.file, text: readFileSync(new URL(t.file, dir), 'utf8') }], { profile: 'hazard3', options: { clock } });
const flashBytes = (art, a, n) => { const out = new Uint8Array(n); for (let i = 0; i < n; i++) { const pa = (a + i) - ((a + i) % 256); const p = art.pages.find((x) => x.address === pa); out[i] = p ? p.bytes[(a + i) - pa] : 0; } return out; };
const sram = (e, a, n) => Uint8Array.from(e.machine.bus.bytes.subarray(a - 0x20000000, a - 0x20000000 + n));

test('every assembly template has a packaged flash image: flash kind, entry in the SRAM, a LOAD_MAP over the code and the data', () => {
  for (const t of asmTemplates) {
    const p = build(t);
    const f = p.bootFlash, r = p.boot;
    assert.equal(f.ok, true, `${t.id}: ${f.message}`);
    const a = f.artifact;
    assert.equal(a.kind, 'flash', t.id);
    assert.equal(a.lowest, FLASH_BASE);
    assert.equal(a.entry.pc, r.artifact.entry.pc, `${t.id}: the same board entry as the RAM form`);
    assert.equal(a.entry.sp, 0x20082000);
    const hasData = p.segments.some((s) => s.address === 0x20040000);
    assert.equal(a.loadMap.length, hasData ? 2 : 1, t.id);
    assert.deepEqual([a.loadMap[0].storage, a.loadMap[0].runtime], [PAYLOAD_AT, 0x20000000]);
    assert.equal(a.loadMap[0].size, f.board.end - 0x20000000, 'code plus board segment');
    if (hasData) assert.equal(a.loadMap[1].runtime, 0x20040000);
    for (const e of a.loadMap) assert.equal(e.size % 4, 0, `${t.id}: word sizes (RP2350-E25)`);
    // the payload in the flash is the RAM image's bytes
    for (const s of p.segments) {
      const e = a.loadMap.find((x) => x.runtime === s.address);
      assert.deepEqual(flashBytes(a, e.storage, s.bytes.length), s.bytes, `${t.id}: payload of ${s.address.toString(16)}`);
    }
    assert.deepEqual(flashBytes(a, f.board.base + 0x10 - 0x20000000 + a.loadMap[0].storage, 16), r.artifact.pages.length ? flashBytes(r.artifact, f.board.base + 0x10, 16) : null, `${t.id}: board entry code bytes`);
    assert.deepEqual(canLoad(p), { ok: true, kind: 'ram' }, 'the default form is the RAM image');
    assert.equal(artifactOf(p, 'flash'), a);
  }
});

test('the UF2 of the packaged image validates again with the same entry and LOAD_MAP, with the E10 block first', () => {
  const f = build(asmTemplates[0]).bootFlash;
  const uf2 = artifactToUf2(f.artifact);
  assert.equal(uf2.length / 512, f.artifact.pages.length + 1, 'one block per page and the E10 block');
  const v = validateFirmware(uf2);
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.artifact.kind, 'flash');
  assert.deepEqual(v.artifact.entry, f.artifact.entry);
  assert.deepEqual(v.artifact.loadMap, f.artifact.loadMap);
  assert.ok(v.notes.some((n) => n.code === 'loadMap'));
});

test('simulator: booting the packaged image gives the SRAM of the RAM form, at the same entry', () => {
  for (const t of asmTemplates.slice(0, 5)) {
    const p = build(t);
    const ram = create(L.loadImage(artifactToUf2(p.boot.artifact), 'uf2', 'r.uf2'));
    const pkg = create(L.loadImage(artifactToUf2(p.bootFlash.artifact), 'uf2', 'p.uf2'));
    assert.equal(pkg.state().pc, ram.state().pc, `${t.id}: entry`);
    for (const s of p.segments) assert.deepEqual(sram(pkg, s.address, s.bytes.length), sram(ram, s.address, s.bytes.length), `${t.id}: SRAM at ${s.address.toString(16)}`);
    const board = p.boot.board;
    assert.deepEqual(sram(pkg, board.base, board.end - board.base), sram(ram, board.base, board.end - board.base), `${t.id}: board segment`);
  }
});

test('the packaged program behaves as in a normal run: same UART text; its listing shows the SRAM code', () => {
  const t = index.find((x) => x.id === 'hello-uart');
  assert.ok(t);
  const p = build(t);
  const normal = create(p); normal.run({ chunk: 200000 });
  const img = L.loadImage(artifactToUf2(p.bootFlash.artifact), 'uf2', 'p.uf2');
  assert.equal(img.listing[0].address, 0x20000000, 'the listing starts at the code in the SRAM, not at the flash block');
  const e = create(img);
  for (let i = 0; i < 40; i++) if (e.run({ chunk: 200000 }) !== 'chunk') break;
  assert.equal(e.state().output, normal.state().output);
  assert.ok(normal.state().output.length > 0);
});

test('a program with no data segment has one LOAD_MAP entry; unbuilt and too-long programs have no packaged image either; an unknown form is refused', () => {
  const nodata = L.assemble([{ name: 'a.s', text: '_start: nop\n        ebreak\n' }], { profile: 'hazard3', options: {} });
  assert.equal(nodata.bootFlash.ok, true);
  assert.equal(nodata.bootFlash.artifact.loadMap.length, 1);
  const big = L.assemble([{ name: 'big.s', text: '_start: nop\n        .space 0x3ff80\n' }], { profile: 'hazard3', options: {} });
  assert.equal(big.bootFlash.code, 'tooLong');
  const broken = L.assemble([{ name: 'x.s', text: 'nonsense\n' }], { profile: 'hazard3', options: {} });
  assert.equal(broken.bootFlash.code, 'notBuilt');
  assert.equal(bootable(nodata, { form: 'xip' }).code, 'badForm');
  const withData = L.assemble([{ name: 'd.s', text: '_start: nop\n        ebreak\n        .data\nv:      .byte 1, 2, 3\n' }], { profile: 'hazard3', options: {} });
  const dm = withData.bootFlash.artifact.loadMap;
  assert.equal(dm.length, 2);
  assert.equal(dm[1].size, 4, 'three data bytes round up to one word (RP2350-E25)');
});
