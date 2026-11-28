// pico2-loadmap.test.mjs -- P1-H3 step 1 (ADR-0013 §7): the validator reads and checks the LOAD_MAP of a packaged binary (absolute
// and relative forms; every refusal), accepts an entry point inside a runtime range, and the simulator's boot applies the map
// (flash to SRAM) so that a packaged image runs; the listing shows the runtime code. UF2 files are built here word by word. This
// is the simulator and validator only: nothing here says how a real bootrom treats such an image (checks B2, B4 of R-USB-02 §8.3
// need a board).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { descriptor } from '../src/arch/pico2/index.js';
import { create } from '../src/arch/pico2/engine.js';
import { STOP } from '../src/arch/contract.js';
import { validateFirmware } from '../src/arch/pico2/firmware/validate.js';
import { parseLoadMap, checkLoadMap } from '../src/arch/pico2/firmware/loadmap.js';
import { readImage } from '../src/arch/pico2/boot/image.js';

const L = descriptor.language;
const START = 0xffffded3, END = 0xab123579, IMAGE_TYPE_RV = 0x11010142;
const LI_A0_42 = 0x02a00513, EBREAK = 0x00100073;

/** A UF2 of 256-byte pages from {address: [words]}. */
function uf2(spec) {
  const pages = new Map();
  for (const [a0, ws] of Object.entries(spec)) ws.forEach((w, i) => {
    const a = Number(a0) + 4 * i, pa = a - (a % 256);
    if (!pages.has(pa)) pages.set(pa, new Uint8Array(256));
    new DataView(pages.get(pa).buffer).setUint32(a - pa, w >>> 0, true);
  });
  const list = [...pages].sort((x, y) => x[0] - y[0]);
  const out = new Uint8Array(list.length * 512), dv = new DataView(out.buffer);
  list.forEach(([addr, bytes], i) => {
    const o = i * 512;
    dv.setUint32(o, 0x0a324655, true); dv.setUint32(o + 4, 0x9e5d5157, true); dv.setUint32(o + 508, 0x0ab16f30, true);
    dv.setUint32(o + 8, 0x2000, true); dv.setUint32(o + 12, addr, true); dv.setUint32(o + 16, 256, true);
    dv.setUint32(o + 20, i, true); dv.setUint32(o + 24, list.length, true); dv.setUint32(o + 28, 0xe48bff5a, true);
    out.set(bytes, o + 32);
  });
  return out;
}

/** A packaged image: the block at 0x10000000 with `map` words as its LOAD_MAP item, the payload at 0x10000100. */
function packaged({ entry = 0x20000000, map, payload = [LI_A0_42, EBREAK], extra = {} }) {
  const items = [IMAGE_TYPE_RV, 0x00000344, entry, 0x20082000, ...map];
  return uf2({ 0x10000000: [START, ...items, 0x000000ff | (items.length << 8), 0, END], 0x10000100: payload, ...extra });
}
const ABS = [0x81000406, 0x10000100, 0x20000000, 0x20000008];          // absolute: storage, runtime start, runtime END
const codes = (r) => (r.ok ? 'ok' : r.errors.map((e) => e.code).join());

test('parseLoadMap: absolute and relative forms give storage, runtime and size in bytes; a damaged item is null', () => {
  const at = 0x10000010;
  const read = (words) => (a) => { const i = (a - at) / 4; return i >= 0 && i < words.length ? words[i] >>> 0 : null; };
  const abs = parseLoadMap(read(ABS), at);
  assert.deepEqual(abs, { absolute: true, entries: [{ storage: 0x10000100, runtime: 0x20000000, size: 8 }] });
  const rel = parseLoadMap(read([0x01000406, 0x000000f0, 0x20000000, 8]), at);
  assert.deepEqual(rel, { absolute: false, entries: [{ storage: 0x10000100, runtime: 0x20000000, size: 8 }] }, 'storage = item address + 0xf0');
  const two = parseLoadMap(read([0x82000706, 0x10000100, 0x20000000, 0x20000008, 0x10000200, 0x20040000, 0x20040010]), at);
  assert.equal(two.entries.length, 2);
  assert.equal(parseLoadMap(read([0x81000606, 1, 2, 3, 4]), at), null, 'size does not match the count');
  assert.equal(parseLoadMap(read([0x80000206, 0]), at), null, 'no entries');
  assert.equal(checkLoadMap(abs, () => true), null);
  assert.equal(checkLoadMap(abs, () => false).code, 'loadMapStorage');
});

test('validator: a packaged flash image with an absolute LOAD_MAP is accepted, its entry in the SRAM; the artifact carries the map', () => {
  const r = validateFirmware(packaged({ map: ABS }));
  assert.equal(codes(r), 'ok');
  assert.equal(r.artifact.kind, 'flash');
  assert.deepEqual(r.artifact.entry, { pc: 0x20000000, sp: 0x20082000 });
  assert.deepEqual(r.artifact.loadMap, [{ storage: 0x10000100, runtime: 0x20000000, size: 8 }]);
  assert.ok(r.notes.some((n) => n.code === 'loadMap'));
  // the same image with a relative map: the item sits at 0x10000014 (after START, IMAGE_TYPE, the 3-word ENTRY_POINT)
  const rel = validateFirmware(packaged({ map: [0x01000406, 0x100 - 0x14 - 0, 0x20000000, 8] }));
  assert.equal(codes(rel), 'ok');
  assert.deepEqual(rel.artifact.loadMap, [{ storage: 0x10000100, runtime: 0x20000000, size: 8 }]);
});

test('validator: every LOAD_MAP refusal, and the entry point must be supplied or inside a runtime range', () => {
  assert.equal(codes(validateFirmware(packaged({ map: [0x82000406, 0x10000100, 0x20000000, 0x20000008] }))), 'loadMapBad', 'two entries claimed, room for one');
  assert.equal(codes(validateFirmware(packaged({ map: [0x81000406, 0x10000100, 0x20000000, 0x20000006] }))), 'loadMapSize', 'not a word multiple');
  assert.equal(codes(validateFirmware(packaged({ map: [0x81000406, 0x10000100, 0x20000000, 0x20000000] }))), 'loadMapSize', 'empty');
  assert.equal(codes(validateFirmware(packaged({ map: [0x81000406, 0x10000100, 0x30000000, 0x30000008] }))), 'loadMapRuntime', 'outside the SRAM');
  assert.equal(codes(validateFirmware(packaged({ map: [0x81000406, 0x10000100, 0x13ffc000, 0x13ffc008] }))), 'loadMapRuntime', 'XIP-SRAM is not a runtime range');
  assert.equal(codes(validateFirmware(packaged({ map: [0x81000406, 0x10001100, 0x20000000, 0x20000008] }))), 'loadMapStorage', 'storage not in the file');
  assert.equal(codes(validateFirmware(packaged({ map: ABS, entry: 0x20000100 }))), 'entryOutside', 'entry beyond the runtime range');
  assert.equal(codes(validateFirmware(packaged({ map: ABS, entry: 0x10000100 }))), 'ok', 'entry in a supplied flash page');
});

test('readImage: the boot reads the same map for the simulator', () => {
  const img = readImage(packaged({ map: ABS }));
  assert.deepEqual(img.loadMap, [{ storage: 0x10000100, runtime: 0x20000000, size: 8 }]);
  assert.deepEqual(img.entry, { pc: 0x20000000, sp: 0x20082000 });
  assert.equal(readImage(packaged({ map: [IMAGE_TYPE_RV & 0] })).loadMap, null, 'no map: none');
});

test('simulator: a packaged image runs from the SRAM after the bootrom\'s copy; the listing shows the runtime code', () => {
  const p = L.loadImage(packaged({ map: ABS }), 'uf2', 'packaged.uf2');
  assert.equal(p.entry, 0x20000000);
  assert.deepEqual(p.listing.map((r) => [r.address, r.word]), [[0x20000000, LI_A0_42], [0x20000004, EBREAK]], 'the runtime code, not the flash block');
  const e = create(p);
  assert.equal(e.state().pc, 0x20000000);
  assert.equal(e.run({ chunk: 100 }), STOP.HALT);
  assert.equal(e.state().registers.x10, 42);
  // two entries: code and a data word copied to 0x20040000, read by the program (lui a1, 0x20040; lw a0, 0(a1); ebreak)
  const two = L.loadImage(packaged({ map: [0x82000706, 0x10000100, 0x20000000, 0x2000000c, 0x10000200, 0x20040000, 0x20040004],
    payload: [0x200405b7, 0x0005a503, EBREAK], extra: { 0x10000200: [0x1234abcd] } }), 'uf2', 'two.uf2');
  const e2 = create(two);
  assert.equal(e2.run({ chunk: 100 }), STOP.HALT);
  assert.equal(e2.state().registers.x10 >>> 0, 0x1234abcd);
});