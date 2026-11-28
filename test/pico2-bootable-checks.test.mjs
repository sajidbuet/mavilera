// pico2-bootable-checks.test.mjs -- P1-H3 step 5 (ADR-0013; R-USB-02 §8.2): the checks of both board forms in the simulator and against
// the mock PICOBOOT device. (1) For every template the RAM form ("R") and the packaged flash form ("P") pass the validator and put the
// same bytes in the SRAM. (2) Started at the board entry, both reach `_start` with sp, mtvec and the interrupts as promised.
// (3) Perturbed entry states (what a bootrom may leave: clk_ref divided by 2 or 4, clk_sys on the ring oscillator, the PLLs out of
// reset, the crystal running, interrupts enabled, a non-zero mtvec, UART0 and TIMER0 out of reset with other values): after each
// start-up template's own start-up the CLOCKS, RESETS, TICKS, UART0 and TIMER0 registers and the clock frequencies equal those of a
// normal run. Also for E2 alone (the hardened start-up entered at `_start`, no board entry code) on the clock and on the blocks the
// template releases; the start-ups as they were before step 4 show the bug that E2 removes (clk_ref left divided). (4) A program that
// ends (ebreak) parks in the end handler. (5) Both forms through programmer.js against the mock PICOBOOT device, and what the mock then
// holds boots in the simulator.
// Simulator, validator and mocks only: what a real bootrom leaves, and whether a real Pico 2 runs these images, is for the board
// checks B1-B6 (R-USB-02 §8.3), deferred (D65).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { descriptor } from '../src/arch/pico2/index.js';
import { create } from '../src/arch/pico2/engine.js';
import { STOP } from '../src/arch/contract.js';
import { bootable, END_HANDLER_SIZE } from '../src/arch/pico2/firmware/bootable.js';
import { artifactToUf2 } from '../src/arch/pico2/firmware/uf2.js';
import { validatePages } from '../src/arch/pico2/firmware/validate.js';
import { build } from '../tools/pico2/record-circuit-compat.mjs';
import { MockPicobootDevice } from './fixtures/mock-picoboot.mjs';
import { PicobootTransport, REBOOT2 } from '../src/arch/pico2/hw/transport.js';
import { writeArtifact } from '../src/arch/pico2/hw/programmer.js';

for (const k of ['log', 'warn', 'error']) console[k] = () => {}; // the vendored PICOBOOT library logs every transfer

const L = descriptor.language;
const dir = new URL('../content/pico2/templates/', import.meta.url);
const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).templates;
const programs = index.filter((t) => (t.lang === 'asm' || t.lang === 'c' || !t.lang) && !t.circuit);
const STARTUPS = ['blink', 'hello-uart', 'pio-blink', 'pio-square', 'pwm-fade', 'timer-irq', 'uart-echo'].map((n) => index.find((t) => t.file === `${n}.s`));
const imageOf = (art) => L.loadImage(artifactToUf2(art), 'uf2', 'image.uf2');
const SRAM_TOP = 0x20082000;

/** Step one instruction at a time until the pc is `pc` (false if it is not reached). */
function runTo(e, pc, max = 200000) {
  for (let i = 0; i < max; i++) { if ((e.state().pc >>> 0) === pc) return true; e.run({ chunk: 1 }); }
  return false;
}

/** The address right after a template's reset release (the `sw` after `li t0, 0x40023000`): the end of its start-up. */
function afterStartup(p, t, text) {
  const line = text.split('\n').findIndex((l) => /^\s*li\s+t0,\s*0x40023000/.test(l)) + 2;
  const i = p.listing.findIndex((r) => r.file === t.file && r.line === line);
  assert.ok(i >= 0 && /^sw\b/.test(p.listing[i].text), `${t.file}: the release store at line ${line}`);
  return p.listing[i + 1].address >>> 0;
}

/** The template's own RESETS mask (the `li t1, …` after `li t0, 0x40022000`). */
const maskOf = (text) => Number(/li\s+t0,\s*0x40022000[^\n]*\n\s*li\s+t1,\s*(0x[0-9a-f]+)/i.exec(text)[1]);

// The simulator's image boot takes the QSPI pads and IO out of reset as the bootrom does for a flash boot (machine.js bootImage);
// the board entry code leaves them alone on purpose (bootable.js RESET_MASK). A normal run starts with them in reset.
const QSPI = (1 << 7) | (1 << 10);
const BLOCKS = ['CLOCKS', 'RESETS', 'TICKS', 'UART0', 'TIMER0'];
const block = (e, n) => e.machine.blocks.find((b) => b.name === n);
function snap(e) {
  const out = Object.fromEntries(BLOCKS.map((n) => [n, Array.from(block(e, n).r.save())]));
  out.RESETS[0] = (out.RESETS[0] | QSPI) >>> 0;
  return out;
}
const freq = (e) => ({ ref: e.machine.freq.ref, sys: e.machine.freq.sys });

const W = (e, a, v) => e.machine.bus.write32(a, v >>> 0);
const CLEAR = 0x40023000; // RESETS, clear alias
const UART_TIMER = (1 << 26) | (1 << 23);
/** Entry states a bootrom may leave (R-USB-02 §3.3, §7): each applied to a machine before its first instruction. */
const PERTURB = {
  'clk_ref divided by 2': (e) => W(e, 0x40010034, 0x20000),
  'clk_ref divided by 4': (e) => W(e, 0x40010034, 0x40000),
  'clk_sys on the ring oscillator (aux)': (e) => W(e, 0x4001003c, (2 << 5) | 1),
  'PLL_SYS and PLL_USB out of reset': (e) => W(e, CLEAR, (1 << 14) | (1 << 15)),
  'the crystal running': (e) => W(e, 0x40048000, 0xfabaa0),
  'interrupts enabled (mie, mstatus.MIE)': (e) => { const h = e.machine.hart; h.mie = 0x888; h.mstatus |= 8; },
  'a non-zero mtvec': (e) => { e.machine.hart.mtvec = 0x20000100; },
  'UART0 and TIMER0 out of reset with other values': (e) => { W(e, CLEAR, UART_TIMER); W(e, 0x40070024, 5); W(e, 0x40070030, 0x301); W(e, 0x400b0010, 1234); },
};
PERTURB['all of them'] = (e) => { for (const [k, f] of Object.entries(PERTURB)) if (k !== 'all of them') f(e); };
const E2_CASES = ['clk_ref divided by 2', 'clk_ref divided by 4', 'clk_sys on the ring oscillator (aux)', 'the crystal running', 'UART0 and TIMER0 out of reset with other values'];

/** The start-up as it was before step 4: no CLK_REF_DIV write, no set alias before the release. */
function unhardened(text) {
  const out = text.replace(/^[ \t]*li[ \t]+t1,[ \t]*0x10000[ \t]*\n[ \t]*sw[ \t]+t1,[ \t]*0x34\(t0\)[^\n]*\n/m, '')
    .replace(/^[ \t]*li[ \t]+t0,[ \t]*0x40022000[^\n]*\n([ \t]*li[ \t]+t1,[^\n]*\n)[ \t]*sw[ \t]+t1,[ \t]*0\(t0\)[^\n]*\n/m, '$1');
  assert.notEqual(out, text);
  assert.ok(!/0x40022000|0x34\(t0\)/.test(out), 'both hardenings removed');
  return out;
}

test('(1) every template: the RAM form and the packaged flash form validate, and both put the same bytes in the SRAM', () => {
  assert.ok(programs.length >= 15, `programs: ${programs.length}`);
  for (const t of programs) {
    const p = build(t);
    const r = bootable(p), f = bootable(p, { form: 'flash' });
    assert.equal(r.ok, true, `${t.id} R: ${r.message}`);
    assert.equal(f.ok, true, `${t.id} P: ${f.message}`);
    assert.equal(r.artifact.kind, 'ram'); assert.equal(f.artifact.kind, 'flash');
    for (const a of [r.artifact, f.artifact]) assert.equal(validatePages(new Map(a.pages.map((pg) => [pg.address, pg.bytes]))).ok, true, `${t.id} ${a.kind}: validates again`);
    assert.equal(f.board.entry, r.board.entry, `${t.id}: one board entry`);
    const er = create(imageOf(r.artifact)), ef = create(imageOf(f.artifact));
    assert.deepEqual(ef.machine.bus.bytes, er.machine.bus.bytes, `${t.id}: same SRAM`);
  }
});

test('(2) both forms, started at the board entry from the chip-reset state, reach _start with sp, mtvec and the interrupts as promised', () => {
  for (const t of STARTUPS) {
    const p = build(t);
    for (const form of ['ram', 'flash']) {
      const b = bootable(p, { form });
      const e = create(imageOf(b.artifact));
      assert.equal(e.state().pc >>> 0, b.board.entry, `${t.id} ${form}: starts at the board entry`);
      assert.ok(runTo(e, p.entry >>> 0), `${t.id} ${form}: reaches _start`);
      assert.equal(e.state().registers.x2 >>> 0, SRAM_TOP, 'sp');
      assert.equal(e.machine.hart.mtvec >>> 0, b.board.endHandler, 'mtvec = the end handler');
      assert.equal(e.machine.hart.mstatus & 8, 0, 'mstatus.MIE off');
      assert.equal(e.machine.hart.mie, 0, 'mie = 0');
      assert.deepEqual(freq(e), { ref: 12_000_000, sys: 12_000_000 }, 'clk_ref and clk_sys from the crystal, undivided');
    }
  }
});

test('(3) perturbed entry states through the board entry code: after each start-up the five blocks and the clocks equal a normal run', () => {
  for (const t of STARTUPS) {
    const text = readFileSync(new URL(t.file, dir), 'utf8');
    const p = build(t), at = afterStartup(p, t, text);
    const normal = create(p);
    assert.ok(runTo(normal, at), `${t.id}: the normal run passes the start-up`);
    const want = snap(normal), wantF = freq(normal);
    for (const form of ['ram', 'flash']) {
      const img = imageOf(bootable(p, { form }).artifact);
      for (const [name, perturb] of Object.entries(PERTURB)) {
        if (form === 'flash' && name !== 'all of them') continue; // the entry code is the same; the flash form once, with everything
        const e = create(img);
        perturb(e);
        assert.ok(runTo(e, p.entry >>> 0) && runTo(e, at), `${t.id} ${form}, ${name}: reaches the end of the start-up`);
        assert.deepEqual(snap(e), want, `${t.id} ${form}, ${name}: CLOCKS, RESETS, TICKS, UART0, TIMER0`);
        assert.deepEqual(freq(e), wantF, `${t.id} ${form}, ${name}: clk_ref and clk_sys`);
      }
    }
  }
});

test('(3) E2 alone (entered at _start, no board entry code): the clocks and the blocks the template releases equal a normal run', () => {
  for (const t of STARTUPS) {
    const text = readFileSync(new URL(t.file, dir), 'utf8');
    const p = build(t), at = afterStartup(p, t, text), mask = maskOf(text);
    const normal = create(p); runTo(normal, at);
    const want = snap(normal), wantF = freq(normal);
    for (const name of E2_CASES) {
      const e = create(p);
      PERTURB[name](e);
      assert.ok(runTo(e, at), `${t.id}, ${name}`);
      const got = snap(e);
      assert.deepEqual(got.CLOCKS, want.CLOCKS, `${t.id}, ${name}: CLOCKS`);
      assert.deepEqual(got.TICKS, want.TICKS, `${t.id}, ${name}: TICKS`);
      assert.deepEqual(freq(e), wantF, `${t.id}, ${name}: clk_ref and clk_sys`);
      assert.equal(got.RESETS[0] & mask, want.RESETS[0] & mask, `${t.id}, ${name}: the template's blocks out of reset`);
      if (mask & (1 << 26)) assert.deepEqual(got.UART0, want.UART0, `${t.id}, ${name}: UART0 reset before its release`);
      if (mask & (1 << 23)) assert.deepEqual(got.TIMER0, want.TIMER0, `${t.id}, ${name}: TIMER0 reset before its release`);
    }
  }
});

test('(3) the start-ups as before step 4 keep a divided clk_ref and the values a used block was left with (the bug E2 removes)', () => {
  let stale = 0;
  for (const t of STARTUPS) {
    const hardened = readFileSync(new URL(t.file, dir), 'utf8'), text = unhardened(hardened), mask = maskOf(hardened);
    const p = build({ ...t, text }), at = afterStartup(p, t, text);
    const normal = create(p); runTo(normal, at);
    const want = snap(normal);
    for (const [name, ref] of [['clk_ref divided by 2', 6_000_000], ['clk_ref divided by 4', 3_000_000]]) {
      const e = create(p); PERTURB[name](e); assert.ok(runTo(e, at));
      assert.equal(e.machine.freq.ref, ref, `${t.id}, ${name}: clk_ref stays divided`);
      assert.notDeepEqual(snap(e).CLOCKS, want.CLOCKS);
    }
    const e = create(p); PERTURB['UART0 and TIMER0 out of reset with other values'](e); assert.ok(runTo(e, at));
    const got = snap(e);
    if (mask & (1 << 26)) { assert.notDeepEqual(got.UART0, want.UART0, `${t.id}: UART0 keeps the values it was left with`); stale++; }
    if (mask & (1 << 23)) { assert.notDeepEqual(got.TIMER0, want.TIMER0, `${t.id}: TIMER0 keeps the values it was left with`); stale++; }
  }
  assert.ok(stale >= 3, `blocks shown stale: ${stale}`);
});

test('(4) a program that ends (ebreak) parks in the end handler in both forms: interrupts off, asleep, its registers kept', () => {
  const p = L.assemble([{ name: 't.s', text: '_start: li a0, 7\n ebreak\n' }], { profile: 'hazard3', options: { clock: '4' } });
  assert.ok(p.ok);
  for (const form of ['ram', 'flash']) {
    const b = bootable(p, { form });
    const e = create(imageOf(b.artifact));
    const r = e.run({ chunk: 100000 });
    const st = e.state(), h = e.machine.hart;
    assert.equal(r, STOP.ERROR, `${form}: stops with the sleep that nothing ends`);
    assert.equal(st.sleeping, true, form);
    assert.ok(st.pc >>> 0 >= b.board.endHandler && st.pc >>> 0 < b.board.endHandler + END_HANDLER_SIZE, `${form}: in the end handler`);
    assert.equal(h.mcause >>> 0, 3, `${form}: entered by the breakpoint`);
    assert.equal(h.mstatus & 8, 0, `${form}: MIE off`);
    assert.equal(st.registers.x10, 7, `${form}: a0 kept`);
  }
});

const FAST = { endpoint: 200, commandStatus: 200, reset: 200 };
async function mockLoad(artifact) {
  const d = new MockPicobootDevice();
  const t = new PicobootTransport(d, { timeouts: FAST });
  await t.open();
  const r = await writeArtifact(t, artifact, { confirm: async () => true, rebootDelayMs: 500 });
  return { d, r };
}
/** The artifact's pages as the mock now holds them. */
const heldPages = (d, a) => a.pages.map((pg) => ({ address: pg.address, bytes: d.bytes(pg.address, pg.bytes.length) }));

test('(5) mocked PICOBOOT: the RAM form is written to SRAM (no erase) and started by REBOOT2 RAM_IMAGE; the flash form is erased, written, read back and started by FLASH_UPDATE; what the mock holds boots to _start', async () => {
  for (const t of [STARTUPS[0], STARTUPS[1], programs.find((x) => x.lang === 'c')]) {
    const p = build(t);
    for (const form of ['ram', 'flash']) {
      const a = bootable(p, { form }).artifact;
      const { d, r } = await mockLoad(a);
      assert.equal(r.ok, true, `${t.id} ${form}`);
      assert.equal(r.verified, true, `${t.id} ${form}: read back`);
      const names = d.names();
      if (form === 'ram') {
        assert.ok(!names.includes('erase'), `${t.id}: SRAM is not erased`);
        const lo = a.pages[0].address, hi = a.pages.at(-1).address + 256;
        assert.deepEqual(d.reboots, [{ flags: REBOOT2.ramImage, delay: 500, p0: lo, p1: hi - lo }], `${t.id}: RAM_IMAGE with the image's window`);
      } else {
        assert.ok(names.includes('exitxip') && names.includes('erase'), `${t.id}: out of XIP, erased`);
        assert.equal(d.reboots.length, 1); assert.equal(d.reboots[0].flags, REBOOT2.flashUpdate);
      }
      const held = heldPages(d, a);
      for (let i = 0; i < a.pages.length; i++) assert.deepEqual(held[i].bytes, a.pages[i].bytes, `${t.id} ${form}: page ${i}`);
      const e = create(imageOf({ ...a, pages: held }));
      assert.ok(runTo(e, p.entry >>> 0), `${t.id} ${form}: the image in the mock reaches _start in the simulator`);
    }
  }
});
