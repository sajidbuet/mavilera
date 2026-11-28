// hdl-design-check-multipipe.test.mjs -- "Check design" for the multicycle and pipelined designs (HDL Design Studio DS-3 step 4): the standard check
// programs (src/arch/riscv/design-check-programs.js) run on the design of each of the five entries and compared with the instruction-level
// simulator at every retired instruction (design-check.js). The unedited designs agree; the exit criterion of the step: in the pipelined design,
// removing the MEM forwarding row (through the workspace's edit operations only) makes Check design report a divergence, with the first
// instruction that differs; so do the other rows of the hazard unit when removed, and a changed next-state or output cell of the multicycle design;
// a design that stalls, one that stops where the simulator does not, a design with an error and a design that lacks an instruction the programs
// use are reported in words. It shows that the check finds these faults on these programs; it does not show that a design that passes is correct
// on other programs, and it says nothing about hardware or the book's RTL.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { checkExerciseDesign, standardPrograms, compareWithIss, assembleForDesign, createCheckProcessor, referenceProfile, designProfileId } from '../src/arch/riscv/design-check.js';
import { CHECK_PROGRAMS } from '../src/arch/riscv/design-check-programs.js';
import { Hart, run } from '../src/core/iss.js';
import { ECALL_WORD, EBREAK_WORD } from '../src/isa/encoding.js';
import { DesignWorkspace } from '../src/shell/design-workspace.js';
import { RISCV_STRINGS } from '../src/arch/riscv/strings.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => { // the kit reads the application's files with fetch: here, from the repository
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};
const FILES = Object.fromEntries(riscv.designs.files.map((f) => [f.id, f]));
const IDS = Object.keys(FILES);
const C = RISCV_STRINGS.design.check;
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), m }; };
const open = (id) => DesignWorkspace.create({ ...FILES[id], load: () => createKit(BASE, id) }, { storage: memory(), fileKind: riscv.designs.fileKind });
const shipped = async (id) => (await createKit(BASE, id)).shipped();
const failing = (r) => r.programs.filter((p) => !p.pass);
const describe = (r) => r.programs.map((p) => `${p.name}: ${p.pass ? 'agrees' : p.summary}`).join('\n');
/** The index of the row of a table (as the table editor lists it) whose cell `field` has the value `value`. */
const rowWhere = (ws, table, field, value) => ws.tables().find((t) => t.id === table).items.findIndex((it) => it.cells[field] === value);

test('every standard check program has a name, and a program that needs an instruction is left out of a design that lacks it', async () => {
  for (const p of CHECK_PROGRAMS) assert.ok(C.programs[p.id], `${p.id}: a name in strings.js`);
  assert.equal(new Set(CHECK_PROGRAMS.map((p) => p.id)).size, CHECK_PROGRAMS.length);
  for (const id of IDS) {
    const d = await shipped(id);
    const names = standardPrograms(d).map((p) => p.name);
    const hasM = id.endsWith('-m') || id === 'riscv-rv32im'; // the designs with M, and the RV32IM processor (RV32I and M in one design; DS-3b)
    assert.equal(names.includes(C.programs.muldiv), hasM, `${id}: the M program belongs to the designs with M`);
    // the RV32IM processor's set has the programs of the ten added instructions too (test/hdl-adapter-rv32im.test.mjs)
    if (id !== 'riscv-rv32im') assert.equal(names.length, CHECK_PROGRAMS.length - (hasM ? 0 : 1));
  }
});

for (const id of IDS) {
  test(`${id}: the unedited design agrees with the instruction-level simulator on every standard program, at every retired instruction`, async () => {
    const d = await shipped(id);
    const r = checkExerciseDesign(d);
    assert.equal(r.checkable, true);
    assert.equal(r.ok, true, describe(r));
    assert.deepEqual(failing(r), []);
    assert.equal(r.programs.length, standardPrograms(d).length);
    // what was compared is every instruction the simulator retires: the count of each program is the simulator's own instret
    let total = 0;
    for (const p of standardPrograms(d)) {
      const prog = assembleForDesign(d, [{ name: 'p.s', text: p.source }]);
      assert.ok(prog.ok && prog.profileErrors.length === 0, `${id}: ${p.name} assembles for the design: ${JSON.stringify(prog.errors ?? prog.profileErrors)}`);
      const hart = new Hart(prog, { profile: referenceProfile(designProfileId(d)) });
      run(hart, 100000);
      const one = r.programs.find((x) => x.name === p.name);
      // the simulator counts an ecall or an ebreak that stops the run as retired; the RV32IM processor (whose programs end so) reports it as a stop, which is compared as a stop
      const stopper = hart.d_word === ECALL_WORD || hart.d_word === EBREAK_WORD ? 1 : 0;
      assert.equal(one.compared, hart.instret - stopper, `${id}: ${p.name}: every retired instruction was compared`);
      assert.ok(hart.instret >= 8, `${id}: ${p.name} is more than a few instructions`);
      total += hart.instret - stopper;
    }
    assert.equal(r.compared, total);
    assert.match(r.what, id === 'riscv-single' ? /^Each check program/ : /run cycle by cycle/);
    assert.equal(r.what.includes(C.whatCycles), id !== 'riscv-single');
  });
}

test('the exit criterion: in the pipelined design, removing the MEM forwarding row (workspace edit operations only) makes Check design report a divergence from the simulator; the unedited design passes', async () => {
  for (const id of ['riscv-pipe', 'riscv-pipe-m']) {
    const ws = await open(id);
    assert.equal(checkExerciseDesign(ws.design).ok, true, `${id}: the unedited design passes`);
    const k = rowWhere(ws, 'forwarding', 'fwd_sel', '10'); // the "MEM path" row: forward the result of the instruction one ahead
    assert.ok(k >= 0, 'the MEM row is in the forwarding table');
    assert.equal(ws.tables().find((t) => t.id === 'forwarding').items[k].cells.mem_hit, '1');
    assert.deepEqual(ws.edit({ type: 'remove', table: 'forwarding', item: k }), { ok: true });
    assert.deepEqual(ws.problems.filter((p) => p.severity === 'error'), [], 'the edited design is a valid design: it runs, and is wrong');
    const r = checkExerciseDesign(ws.design);
    assert.equal(r.checkable, true);
    assert.equal(r.ok, false, describe(r));
    const bad = failing(r);
    assert.ok(bad.length >= 5, `${id}: most programs show it (${bad.length} of ${r.programs.length})`);
    // the first divergence is where the next instruction needs the result of the one before: a stale register value is read
    const fwd = r.programs.find((p) => p.name === C.programs.forwarding);
    assert.equal(fwd.pass, false);
    assert.equal(fwd.mismatch.order, 2);
    assert.equal(fwd.mismatch.field, 'rdWdata');
    assert.equal(fwd.mismatch.mnemonic, 'addi');
    assert.equal(fwd.mismatch.expected, 12);
    assert.equal(fwd.mismatch.actual, 7);
    assert.match(fwd.summary, /^agrees for 2 retired instructions, then differs at retired instruction 2 \(counting from 0\): addi x2,x1,7 at address 0x00000008\. The value written to x2: the simulator has 12 \(0x0000000c\), your design 7 \(0x00000007\)\.$/);
    assert.deepEqual(fwd.rows, [{ what: 'The value written to x2', expected: '12 (0x0000000c)', actual: '7 (0x00000007)' }]);
    // undone, the design agrees again
    assert.equal(ws.undo(), true);
    assert.equal(checkExerciseDesign(ws.design).ok, true, `${id}: after Undo`);
  }
});

test('the other rows of the hazard unit, removed, are reported too: the WB path, the load-use stall and the flush on a redirect', async () => {
  const cases = [['forwarding', 'fwd_sel', '01', 'the WB row'], ['hazard', 'stall_id', '1', 'the load-use row'], ['hazard', 'flush_id', '1', 'the flush row']];
  for (const [table, field, value, name] of cases) {
    const ws = await open('riscv-pipe');
    const k = rowWhere(ws, table, field, value);
    assert.ok(k >= 0, name);
    assert.deepEqual(ws.edit({ type: 'remove', table, item: k }), { ok: true });
    const r = checkExerciseDesign(ws.design);
    assert.equal(r.ok, false, `${name} removed: ${describe(r)}`);
    assert.ok(failing(r).length >= 1, name);
    for (const p of failing(r)) assert.match(p.summary, /then differs at retired instruction \d+ \(counting from 0\)/, name);
  }
  // all the rows removed: no forwarding and no hazard unit at all
  const ws = await open('riscv-pipe');
  for (const t of ['forwarding', 'hazard']) while (ws.tables().find((x) => x.id === t).items.length > 1) ws.edit({ type: 'remove', table: t, item: 0 });
  assert.equal(checkExerciseDesign(ws.design).ok, false);
});

test('the multicycle design: an edited next-state cell or output cell that breaks a program is reported, with the first instruction that differs; the unedited design passes', async () => {
  for (const id of ['riscv-multi', 'riscv-multi-m']) {
    const ws = await open(id);
    assert.equal(checkExerciseDesign(ws.design).ok, true, `${id}: unedited`);
    // next-state: addi (class I-ALU) is sent to EXEC_R, which reads rs2 instead of the immediate
    const k = ws.tables().find((t) => t.id === 'fsm_next').items.findIndex((it) => it.cells.from === 'DECODE' && it.cells.to === 'EXEC_I');
    assert.deepEqual(ws.edit({ type: 'set', table: 'fsm_next', item: k, field: 'to', value: 'EXEC_R' }), { ok: true });
    assert.deepEqual(ws.problems.filter((p) => p.severity === 'error'), []);
    let r = checkExerciseDesign(ws.design);
    assert.equal(r.ok, false, describe(r));
    const alu = r.programs.find((p) => p.name === C.programs.alu);
    assert.equal(alu.pass, false);
    assert.equal(alu.mismatch.field, 'rdWdata');
    assert.equal(alu.mismatch.mnemonic, 'addi');
    assert.match(alu.summary, /^agrees for 0 retired instructions, then differs at retired instruction 0 \(counting from 0\): addi x10,x0,512 at address 0x00000000\./);
    ws.undo();
    assert.equal(checkExerciseDesign(ws.design).ok, true, `${id}: after Undo`);
    // output: the write-back state does not write the register file
    const c = ws.tables().find((t) => t.id === 'fsm_outputs').items.findIndex((it) => it.cells.state === 'EXECWB');
    assert.deepEqual(ws.edit({ type: 'set', table: 'fsm_outputs', item: c, field: 'RegWrite', value: '0' }), { ok: true });
    r = checkExerciseDesign(ws.design);
    assert.equal(r.ok, false);
    assert.equal(r.programs.find((p) => p.name === C.programs.alu).mismatch.mnemonic, 'addi');
    ws.undo();
    // an output that only a don't-care could change does not: ImmSel is x in EXEC_R, which does not read it
    assert.equal(checkExerciseDesign(ws.design).ok, true);
  }
});

test('a design that never completes an instruction is reported as stalled; one that stops where the simulator does not, and one that cannot run, in words', async () => {
  const ws = await open('riscv-multi');
  // EXEC_I goes to EXEC_I: the first addi never completes
  const k = ws.tables().find((t) => t.id === 'fsm_next').items.findIndex((it) => it.cells.from === 'EXEC_I');
  assert.deepEqual(ws.edit({ type: 'set', table: 'fsm_next', item: k, field: 'to', value: 'EXEC_I' }), { ok: true });
  const r = checkExerciseDesign(ws.design);
  assert.equal(r.ok, false);
  const p = r.programs[0];
  assert.equal(p.mismatch.field, 'stop');
  assert.deepEqual([p.mismatch.expected, p.mismatch.actual], ['retire', 'hang']);
  assert.match(p.summary, /The simulator executes it; your design completes no instruction \(it stalls\)\./);
  // a controller that returns to FETCH without decoding completes garbage: that is a difference in the instruction word, found at the first instruction
  const w2 = await open('riscv-multi');
  w2.edit({ type: 'set', table: 'fsm_next', item: 0, field: 'to', value: 'FETCH' });
  assert.equal(checkExerciseDesign(w2.design).programs[0].mismatch.field, 'insn');
  // a design that lacks an instruction the program uses: the program does not assemble for it
  const wsNoSub = await open('riscv-multi');
  wsNoSub.edit({ type: 'isa', isa: wsNoSub.design.hardware.isa.filter((m) => m !== 'sub') });
  const rn = checkExerciseDesign(wsNoSub.design);
  assert.equal(rn.programs.find((x) => x.name === C.programs.alu).pass, false);
  assert.match(rn.programs.find((x) => x.name === C.programs.alu).summary, /^does not assemble for this design: sub \(line \d+\) is not in its instruction set\. Add it to the instruction set\.$/);
  // a design with an error is not checked, whatever it is
  const wsBad = await open('riscv-multi');
  wsBad.edit({ type: 'set', table: 'fsm_outputs', item: 0, field: 'state', value: 'START' });
  const rb = checkExerciseDesign(wsBad.design);
  assert.equal(rb.checkable, false);
  assert.match(rb.reason, /The design cannot be checked yet: it has 1 error, and a design with an error does not run\. The first: The multicycle view needs a state named FETCH/);
  assert.deepEqual(rb.programs, []);
});

for (const id of ['riscv-multi', 'riscv-pipe']) {
  test(`${id}: a processor that stops with an error where the simulator executes the instruction is a stop mismatch at the instruction (the design without M, a program with mul)`, async () => {
    const d = await shipped(id);
    const mul = assembleForDesign(await shipped(`${id}-m`), [{ name: 'm.s', text: 'addi x1, x0, 6\naddi x2, x0, 7\nmul x3, x1, x2\nhalt: jal x0, halt\n' }]);
    assert.ok(mul.ok && mul.profileErrors.length === 0);
    const r = compareWithIss(d, mul);
    assert.equal(r.ok, false);
    assert.equal(r.stop, 'mismatch');
    assert.equal(r.mismatch.field, 'stop');
    assert.deepEqual([r.mismatch.expected, r.mismatch.actual], ['retire', 'error']);
    assert.match(r.mismatch.detail, /design: instruction 0x02208 *1b3 at 0x00000008 is not implemented|design: instruction 0x022081b3 at 0x00000008 is not implemented/);
    // for the multicycle processor the error is found in DECODE, at the instruction: the two agree for the two before it. The pipelined one finds it in EX,
    // before the instructions ahead of it have completed, so the count it reports may be lower.
    if (id === 'riscv-multi') assert.equal(r.retired, 2);
    else assert.ok(r.retired >= 0 && r.retired <= 2);
    assert.ok(createCheckProcessor(d), 'the processor of the entry is made from the design');
  });
}

test('an exercise\'s own check programs are used when it brings them; without one, the standard programs', async () => {
  const d = await shipped('riscv-pipe');
  const own = checkExerciseDesign(d, { checks: [{ name: 'mine', source: 'addi x1, x0, 3\nadd x2, x1, x1\nhalt: jal x0, halt\n' }] });
  assert.deepEqual(own.programs.map((p) => [p.name, p.pass, p.compared]), [['mine', true, 2]]);
  assert.equal(checkExerciseDesign(d, null).programs.length, CHECK_PROGRAMS.length - 1);
  assert.equal(checkExerciseDesign(d, { checks: [] }).programs.length, CHECK_PROGRAMS.length - 1, 'no programs of its own: the standard ones');
  // the descriptor's checkDesign is this function, loaded on demand, and takes no exercise
  const viaDescriptor = await riscv.exercises.checkDesign(d, null);
  assert.equal(viaDescriptor.ok, true);
});
