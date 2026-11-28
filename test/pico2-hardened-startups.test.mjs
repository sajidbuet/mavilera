// pico2-hardened-startups.test.mjs -- P1-H3 step 4 (ADR-0013 decisions 3 and 6; R-USB-02 §8.1, E2): the seven assembly templates with a
// start-up and MAVILERA C's generated `_start` write CLK_REF_DIV = 1 right after clk_ref is on the crystal and put each block they use into
// reset (the RESETS set alias) before releasing it (the clear alias) with the same mask; timer-irq.s puts back the mtvec it started with
// instead of writing zero; a board image notes every write of zero to mtvec (firmware/bootable.js mtvecZeroWrites), and no template has
// one. Simulator and validator only: what a real bootrom leaves (the divisor, the blocks it used) is for checks B3 and B5 on a board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { descriptor } from '../src/arch/pico2/index.js';
import { bootable, mtvecZeroWrites } from '../src/arch/pico2/firmware/bootable.js';
import { PICO2_STRINGS } from '../src/arch/pico2/strings.js';
import { build } from '../tools/pico2/record-circuit-compat.mjs';

const L = descriptor.language;
const dir = new URL('../content/pico2/templates/', import.meta.url);
const STARTUPS = ['blink', 'hello-uart', 'pio-blink', 'pio-square', 'pwm-fade', 'timer-irq', 'uart-echo'];
const text = (name) => readFileSync(new URL(`${name}.s`, dir), 'utf8');
const asm = (src) => L.assemble([{ name: 't.s', text: src }], { profile: 'hazard3', options: { clock: '4' } });

/** The start-up's instructions (comments, labels and blank lines left out), up to the first use of a peripheral after the resets. */
const code = (src) => src.split('\n').map((l) => l.replace(/#.*$/, '').replace(/^\s*\w+:/, '').trim()).filter(Boolean);

test('the seven templates with a start-up: CLK_REF_DIV = 1 right after the clk_ref switch; each block into reset before its release, same mask', () => {
  for (const name of STARTUPS) {
    const c = code(text(name));
    const wait = c.indexOf('beqz    t1, ref');
    assert.ok(wait > 0, `${name}: the clk_ref wait`);
    assert.deepEqual(c.slice(wait + 1, wait + 3), ['li      t1, 0x10000', 'sw      t1, 0x34(t0)'], `${name}: CLK_REF_DIV = 1 after the switch`);
    const set = c.indexOf('li      t0, 0x40022000');
    assert.ok(set > wait, `${name}: the set alias after the clocks`);
    const mask = c[set + 1];
    assert.match(mask, /^li {6}t1, 0x[0-9a-f]+$/, `${name}: the mask`);
    assert.deepEqual(c.slice(set + 2, set + 5), ['sw      t1, 0(t0)', 'li      t0, 0x40023000', 'sw      t1, 0(t0)'], `${name}: set, then clear with the same mask`);
    assert.equal(c.filter((l) => l === 'li      t0, 0x40023000').length, 1, `${name}: one release`);
    assert.match(text(name), /CLK_REF_DIV = 1 and puts each block into reset before releasing it/, `${name}: the header says so`);
  }
});

test('MAVILERA C\'s start-up: CLK_REF_DIV = 1 after the clk_ref wait; the RESETS set alias, then the clear alias, with one mask', async () => {
  const cc = await L.extraLanguages.find((x) => x.id === 'c').load();
  const r = cc.compile('int main(void) { return 0; }\n', { name: 'm.c', profile: 'hazard3', companions: [], options: { clock: '4' } });
  assert.ok(r.ok, JSON.stringify(r.diagnostics));
  const src = r.text;
  assert.ok(src.includes('_start:'), 'the generated start-up');
  const c = code(src);
  const wait = c.findIndex((l) => l === 'beqz    t1, .Lstart_ref' || /^beqz\s+t1,\s*\.Lstart_ref$/.test(l));
  assert.ok(wait > 0, 'the clk_ref wait');
  assert.match(c[wait + 1], /^li\s+t1,\s*0x10000$/);
  assert.match(c[wait + 2], /^sw\s+t1,\s*(0x34|52)\(t0\)$/);
  const set = c.findIndex((l) => /^li\s+t0,\s*0x40022000$/.test(l));
  assert.ok(set > wait, 'the set alias');
  assert.match(c[set + 2], /^sw\s+t1,\s*0\(t0\)$/);
  assert.match(c[set + 3], /^li\s+t0,\s*0x40023000$/);
  assert.match(c[set + 4], /^sw\s+t1,\s*0\(t0\)$/);
});

test('timer-irq.s keeps the mtvec it started with and puts it back before the final ebreak (no write of zero)', () => {
  const c = code(text('timer-irq'));
  assert.ok(c.includes('csrrw   s2, mtvec, t0'));
  const end = c.lastIndexOf('ebreak');
  assert.equal(c[end - 1], 'csrw    mtvec, s2');
  assert.ok(!c.some((l) => /mtvec,\s*(zero|x0)$/.test(l)));
});

test('mtvecZeroWrites: csrw mtvec, zero and csrwi mtvec, 0 are found at their addresses; other writes, other CSRs and compressed instructions are not', () => {
  const p = asm('_start: csrw mtvec, zero\n c.nop\n csrwi mtvec, 0\n la t0, h\n csrw mtvec, t0\n csrwi mtvec, 1\n csrw mie, zero\n csrr t1, mtvec\nh: ebreak\n');
  assert.ok(p.ok, JSON.stringify(p.diagnostics));
  const text = p.segments.find((s) => s.executable);
  assert.deepEqual(mtvecZeroWrites(text.bytes, text.address), [text.address, text.address + 6]);
});

test('a board image notes a write of zero to mtvec (warning, with its address); no template has one, timer-irq included', () => {
  const p = asm('_start: csrw mtvec, zero\n ebreak\n');
  const b = bootable(p);
  assert.equal(b.ok, true, b.message);
  const n = b.notes.find((x) => x.code === 'mtvecZero');
  assert.ok(n && n.warning);
  assert.equal(n.message, PICO2_STRINGS.boot.mtvecZero(['0x20000000']));
  // every template, built as the shell's Lite edition builds it (C through the pico2 target, companions with it)
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')).templates.filter((t) => t.lang === 'asm' || t.lang === 'c' || !t.lang);
  assert.ok(index.length >= 15);
  for (const t of index) {
    const b2 = bootable(build(t));
    assert.equal(b2.ok, true, `${t.id}: ${b2.message}`);
    assert.ok(!b2.notes.some((x) => x.code === 'mtvecZero'), `${t.id}: no mtvec-zero note`);
  }
});
