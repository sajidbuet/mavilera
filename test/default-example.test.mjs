// default-example.test.mjs -- the program each view of the RISC-V module starts from (DS-3 step 5; contract v16 draft View.defaultSource). The
// multicycle and pipelined views start from a program that assembles under their own profile (Chapter 7, Chapter 8: no system calls) and ends in the halt
// loop `halt: jal x0, halt`, not in `ecall`; it runs to its halt on the teaching model and on the generated designs, and the designs agree with the
// instruction-level simulator on it at every retired instruction. The instruction view and the single-cycle view keep the module's default program.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { DEFAULT_SOURCE, DATAPATH_DEFAULT_SOURCE } from '../src/arch/riscv/default-source.js';
import { assemble } from '../src/asm/assembler.js';
import { Multicycle } from '../src/uarch/multi.js';
import { Pipeline } from '../src/uarch/pipe.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { compareWithIss, assembleForDesign } from '../src/arch/riscv/design-check.js';
import { validateDescriptor } from '../src/arch/contract.js';
import { TABLES, T7_JALR } from './hdl-emit-helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { const text = readFileSync(fileURLToPath(u), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; };
const view = (id) => riscv.views.find((v) => v.id === id);
const sourceOf = (v) => v.defaultSource ?? riscv.language.defaultSource;
const asm = (text, profile) => assemble([{ name: 'main.s', text }], { profile });

test('the multicycle and pipelined views have their own default program; the instruction view and the single-cycle view keep the module\'s', () => {
  assert.equal(riscv.language.defaultSource, DEFAULT_SOURCE);
  assert.equal(view('multi').defaultSource, DATAPATH_DEFAULT_SOURCE);
  assert.equal(view('pipe').defaultSource, DATAPATH_DEFAULT_SOURCE);
  for (const id of ['isa', 'single', 'compare']) assert.equal(view(id).defaultSource, undefined, id);
  assert.notEqual(DATAPATH_DEFAULT_SOURCE, DEFAULT_SOURCE);
});

test('the default program of each view assembles under that view\'s profile, with no profile error', () => {
  for (const v of riscv.views.filter((x) => x.kind === 'datapath' && x.profile && ['multi', 'pipe', 'single'].includes(x.id))) {
    const r = asm(sourceOf(v), v.profile);
    assert.equal(r.ok, true, `${v.id}: ${JSON.stringify(r.errors)}`);
    if (v.id === 'single') continue; // keeps the module's program (its ecall is not a Chapter 6 instruction; unchanged by DS-3)
    assert.deepEqual(r.profileErrors, [], `${v.id} (${v.profile}): every instruction is in the profile`);
  }
  const isa = asm(DEFAULT_SOURCE, 'iss');
  assert.equal(isa.ok && isa.profileErrors.length === 0, true, 'the instruction view\'s default still assembles under iss');
});

test('the multicycle and pipelined default program ends with the halt loop, not ecall, and makes no system call', () => {
  const lines = DATAPATH_DEFAULT_SOURCE.trimEnd().split('\n');
  assert.match(lines.at(-1), /^halt:\s+jal\s+x0, halt$/);
  assert.doesNotMatch(DATAPATH_DEFAULT_SOURCE, /\becall\b|\bebreak\b/);
});

for (const [id, profile, make] of [
  ['multi', 'ch07', (p) => { const m = new Multicycle(TABLES, T7_JALR, { jalr: true }); m.load(p); return m; }],
  ['pipe', 'ch08', (p) => { const m = new Pipeline(TABLES, { hazard: 'full', predictor: 'none', early: false }); m.load(p); return m; }],
]) {
  test(`${id}: the default program runs to its halt on the teaching model, with the sum 11 in a0`, () => {
    const p = asm(sourceOf(view(id)), profile);
    const m = make(p);
    let n = 0;
    while (!m.halted && !m.error && n++ < 5000) m.step();
    assert.equal(m.error ?? null, null);
    assert.equal(m.halted, true, 'it halts');
    assert.equal(m.x[10] | 0, 11, 'a0 holds the sum of 3, -1, 4, 1, -5, 9');
  });
}

for (const id of ['riscv-multi', 'riscv-multi-m', 'riscv-pipe', 'riscv-pipe-m']) {
  test(`${id}: the generated design assembles and runs the default program, and agrees with the instruction-level simulator at every retired instruction`, async () => {
    const kit = await createKit(BASE, id);
    const design = await kit.shipped();
    const v = view(design.profile === 'ch07' ? 'multi' : 'pipe');
    const p = assembleForDesign(design, [{ name: 'main.s', text: sourceOf(v) }]);
    assert.equal(p.ok && p.profileErrors.length === 0, true, JSON.stringify(p.errors ?? p.profileErrors));
    const r = compareWithIss(design, p, { maxRetired: 5000 });
    assert.equal(r.ok, true, JSON.stringify(r.mismatch));
    assert.equal(r.stop, 'halt');
    assert.ok(r.retired > 30, `${r.retired} instructions retired`);
  });
}

test('the contract validator accepts a view\'s defaultSource and refuses one that is not text', () => {
  assert.deepEqual(validateDescriptor(riscv).filter((e) => /defaultSource/.test(e)), []);
  const bad = { ...riscv, views: riscv.views.map((v) => (v.id === 'multi' ? { ...v, defaultSource: 5 } : v)) };
  assert.ok(validateDescriptor(bad).some((e) => /view multi: defaultSource/.test(e)));
});
