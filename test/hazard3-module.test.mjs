// hazard3-module.test.mjs -- the Hazard3 module (HDL Design Studio DS-7 step 2; decisions F2, F10, F12, G1, G3 of 2026-11-26): its
// engine (the shared instruction-level simulator set up as h3_soc, src/arch/hazard3/system.js), the start-up placed before the
// student's files (startup.js) and its entry rule, the templates, step back, and the RISC-V module's assembly examples run on it with the
// output, exit code and stop of the RISC-V module's simulator. With HAZARD3_SITE (tools/hazard3/stage.mjs): the same programs on Hazard3
// itself (the pack's netlist on the evaluator, soc.js H3Run) end as the engine does, with every register equal. That shows the
// simulator and the RTL agree on these programs; it is not the verification record of spec §15, and nothing here was run on a board.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { descriptor as H3 } from '../src/arch/hazard3/index.js';
import { descriptor as RV } from '../src/arch/riscv/index.js';
import { validateDescriptor } from '../src/arch/contract.js';
import { stopOf, H3Session, H3_ISS_PROFILE } from '../src/arch/hazard3/system.js';
import { H3Run } from '../src/arch/hazard3/soc.js';

const ROOT = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');

function asm(text, name = 'main.s') {
  const p = H3.language.assemble([{ name, text }]);
  assert.ok(p.ok, `${name}: ${JSON.stringify(p.diagnostics).slice(0, 300)}`);
  return p;
}
function drive(d, prog, chunks = 50) {
  const e = d.engine.create(prog);
  let r;
  for (let k = 0; k < chunks; k++) { r = e.run({ chunk: 200000 }); if (r !== 'chunk') break; }
  return { e, r, st: e.state() };
}
/** A session on the program, run to its stop, for the comparison with the RTL. */
function session(prog) {
  const s = new H3Session(); s.profile = H3_ISS_PROFILE; s.program = prog; s.reset();
  for (let k = 0; k < 50 && s.run({ chunk: 200000 }) === 'chunk'; k++);
  return s;
}

const TEMPLATES = JSON.parse(read('content/hazard3/templates/index.json')).templates;
const EXAMPLES = JSON.parse(read('content/examples/index.json')).examples.filter((x) => x.lang === 'asm');
// the RISC-V examples where the two machines are known to end differently: an ecall the start-up does not serve (the RISC-V module's
// simulator stops with an error, Hazard3 traps to STOP, which the module also states as the run's error)
const KNOWN = { 'tests-isa_all': 'ecall a7 = 0: an error in both' };

test('the descriptor meets the contract; the start-up is at 0 and the entry is always 0', () => {
  assert.deepEqual(validateDescriptor(H3), []);
  const p = asm(H3.language.defaultSource);
  assert.equal(p.entry, 0);
  assert.equal(p.listing[0].file, 'startup.s');
  assert.equal(p.listing[0].address, 0);
  assert.ok(p.listing.some((r) => r.file === 'main.s'));
});

test('the templates: write and exit through the handler, the sum as exit code, an access fault no handler takes', () => {
  const run = (id) => drive(H3, asm(read(`content/hazard3/templates/${TEMPLATES.find((t) => t.id === id).file}`), `${id}.s`)).st;
  let st = run('hello');
  assert.deepEqual([st.halted, st.output, st.exitCode, st.error], [true, 'Hello from Hazard3\n', 0, null]);
  assert.equal(drive(H3, asm(H3.language.defaultSource)).st.output, 'Hello from Hazard3\n', 'the default source');
  st = run('sum');
  assert.deepEqual([st.exitCode, st.error], [19, null]);
  st = run('access-fault');
  assert.equal(st.exitCode, null);
  assert.match(st.error, /load access fault at 0x[0-9a-f]{8}/);
  assert.equal(st.registers.x7, 0, 'nothing after the fault runs');
});

test('the start-up continues at _start, else main, else the first instruction, with sp set and every other register 0 (t0 at the exit: the address of EXIT)', () => {
  const end = '        li a0, 0\n        li a7, 93\n        ecall\n';
  for (const [text, x6] of [
    [`        li t1, 1\n_start: li t1, 2\n${end}`, 2],
    [`        li t1, 1\nmain:   li t1, 3\n${end}`, 3],
    [`        li t1, 1\nmain:   li t1, 3\n_start: li t1, 4\n${end}`, 4],
    [`        addi t1, t1, 7\n${end}`, 7],
  ]) {
    const { st } = drive(H3, asm(text));
    assert.equal(st.registers.x6, x6, text);
    assert.equal(st.registers.x5, 0x80000004, 't0: the address of EXIT');
    assert.equal(st.registers.x2, 0x7ff0, 'sp');
    for (let i = 1; i < 32; i++) if (![2, 5, 6, 10, 17].includes(i)) assert.equal(st.registers[`x${i}`], 0, `x${i}`);
  }
  // ebreak stops at the handler's halt with the program's registers
  const { st } = drive(H3, asm('        li t0, 5\n        li t3, 6\n        ebreak\n        li t0, 9\n'));
  assert.deepEqual([st.halted, st.error, st.registers.x5, st.registers.x28, st.registers.x2], [true, null, 5, 6, 0x7ff0]);
});

test('step back from the end to the start: registers, memory and console as at the reset', () => {
  const { e } = drive(H3, asm(read('content/hazard3/templates/hello.s'), 'hello.s'));
  const end = e.state();
  assert.ok(end.halted && end.output.length === 19);
  let n = 0;
  while (e.back()) n += 1;
  const st = e.state();
  assert.equal(n, end.steps);
  assert.deepEqual([st.pc, st.halted, st.output, st.exitCode, st.retired], [0, false, '', null, 0]);
  for (let i = 0; i < 32; i++) assert.equal(st.registers[`x${i}`], 0, `x${i}`);
  let rec; let steps = 0;
  while ((rec = e.step())) { steps += 1; if (rec.halt) break; }
  assert.deepEqual([e.state().output, e.state().exitCode, steps], [end.output, 0, end.steps], 'stepped again to the same end');
});

test('the RISC-V module\'s assembly examples: the same output, exit code and stop as on its simulator', () => {
  const differ = [];
  let same = 0;
  for (const ex of EXAMPLES) {
    const files = [{ name: ex.file, text: read(`content/examples/${ex.file}`) }];
    const a = RV.language.assemble(files, { profile: ex.profile, ...(ex.subset ? { subset: ex.subset } : {}) });
    const b = H3.language.assemble(files);
    assert.ok(b.ok, `${ex.id}: ${JSON.stringify(b.diagnostics).slice(0, 200)}`);
    if (!a.ok) continue;
    const A = drive(RV, a); const B = drive(H3, b);
    const ok = A.st.output === B.st.output && A.st.exitCode === B.st.exitCode && Boolean(A.st.error) === Boolean(B.st.error) && A.st.halted === B.st.halted;
    if (KNOWN[ex.id]) assert.ok(Boolean(A.st.error) && Boolean(B.st.error), `${ex.id}: ${KNOWN[ex.id]}`);
    else if (ok) same += 1;
    else differ.push(ex.id);
  }
  assert.deepEqual(differ, []);
  assert.ok(same >= 30, `${same} examples compared`);
});

const SITE = process.env.HAZARD3_SITE;
const skip = SITE && existsSync(join(SITE, 'current.json')) ? false : 'HAZARD3_SITE (tools/hazard3/stage.mjs) does not name a staged pack';

test('on Hazard3 itself (the pack\'s netlist): the templates and the short examples end as the engine does, every register equal', { skip, timeout: 1800000 }, (t) => {
  const ver = JSON.parse(readFileSync(join(SITE, 'current.json'), 'utf8')).manifest.split('/')[0];
  const file = readdirSync(join(SITE, ver)).find((n) => n.startsWith('h3_soc-'));
  const run = new H3Run(JSON.parse(gunzipSync(readFileSync(join(SITE, ver, file)))));
  const programs = [
    ...TEMPLATES.map((t) => [t.id, read(`content/hazard3/templates/${t.file}`)]),
    ['ebreak', '        li t0, 5\n        ebreak\n'],
    ...EXAMPLES.map((x) => [x.id, read(`content/examples/${x.file}`)]),
  ];
  let compared = 0; let cycles = 0;
  for (const [id, text] of programs) {
    const prog = H3.language.assemble([{ name: `${id}.s`, text }]);
    const s = session(prog);
    if (s.hart.instret > 4000) continue; // the evaluator runs about 5,000 cycles a second: the long examples are left to the lock-step test's seeds
    run.load(prog);
    const hw = run.run(60000);
    cycles += run.cycle;
    const { a7, ...stop } = hw; // eslint-disable-line no-unused-vars
    assert.deepEqual(stop, stopOf(s.hart), `${id}: the stop`);
    assert.equal(String.fromCharCode(...run.output), String.fromCharCode(...s.hart.platform.sys.tx), `${id}: the console`);
    for (let i = 1; i < 32; i++) assert.equal(run.x[i], s.hart.x[i], `${id}: x${i}`);
    compared += 1;
  }
  t.diagnostic(`${compared} of ${programs.length} programs compared on Hazard3, ${cycles} cycles`);
  assert.ok(compared >= 25, `${compared} programs compared on Hazard3 (${cycles} cycles)`);
});
