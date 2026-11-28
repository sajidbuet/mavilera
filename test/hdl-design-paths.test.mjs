// hdl-design-paths.test.mjs -- the connections a cycle uses, derived from the design (src/hdl/design-paths.js; HDL Design Studio roadmap §9.6
// step 3): against the hand-written Chapter 6 path model on every program, with its two differences named; through the parts of an edited
// design drawn by design-geometry.js (the jalr path rebuilt); and on the RV32IM processor's drawing with the look-ahead (a store's data path
// in EX and MEM, an add's not, bubbles lighting nothing past the fetch). It says nothing about the book's figures beyond Chapter 6.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LIBRARY } from '../src/hdl/library.js';
import { lower } from '../src/hdl/lower.js';
import { applyGraphEdit } from '../src/hdl/graph-edit.js';
import { designGeometry } from '../src/hdl/design-geometry.js';
import { designPaths, valuesAhead } from '../src/hdl/design-paths.js';
import { activePath } from '../src/uarch/single-paths.js';
import { DesignSingleCycle } from '../src/arch/riscv/design-single.js';
import { designFrom } from '../src/arch/riscv/design-rv32im.js';
import { stagesOf } from '../src/arch/riscv/ui/rv32im-view.js';
import { assemble } from '../src/asm/assembler.js';
import { DESIGN, programs } from './hdl-emit-helpers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const json = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CH06 = json('content', 'geometry', 'ch06.json');
const RV32I = json('content', 'geometry', 'rv32i.json');
const RV32IM = json('content', 'designs', 'riscv-rv32im.json');
const run = (d, ...ops) => ops.reduce((x, op) => applyGraphEdit(x, op), d);

/**
 * The differences from the Chapter 6 model that the derived model is allowed, each with its reason:
 *   bus_c (and the instruction bus bus_a, bus_b it branches from): the control unit decodes the instruction in every cycle, so the derived model
 *     lights the instruction bus into it always; the chapter's figures light it for branches only (with the funct3 field to the branch logic);
 *   lui: the ALU reads both operands; the chapter's model knows that the pass-B operation ignores rs1 (ins_rs1, rd1_alu).
 */
function allowed(mnemonic) {
  const a = new Set(['bus_c']);
  if (mnemonic === 'jal' || mnemonic === 'auipc' || mnemonic === 'lui') { a.add('bus_a'); a.add('bus_b'); }
  if (mnemonic === 'lui') { a.add('ins_rs1'); a.add('rd1_alu'); }
  return a;
}

test('Chapter 6: the derived path equals the chapter\'s on every cycle of every program, but for the two named differences; no connection or block is missed', () => {
  const NET = lower(DESIGN, LIBRARY);
  const pm = designPaths(DESIGN, LIBRARY, CH06);
  let cycles = 0; let differing = 0;
  for (const { label, prog } of programs()) {
    const d = new DesignSingleCycle(NET, DESIGN); d.load(prog);
    for (let k = 0; k < 3000; k++) {
      const c = d.evaluate();
      const hand = activePath(c.signals);
      const mine = pm.active((n) => d.ev.read(n));
      const extra = [...mine.wires].filter((x) => !hand.wires.has(x));
      const missed = [...hand.wires].filter((x) => !mine.wires.has(x));
      assert.deepEqual(missed, [], `${label} cycle ${k} (${c.mnemonic}): missed`);
      const ok = allowed(c.mnemonic);
      assert.deepEqual(extra.filter((x) => !ok.has(x)), [], `${label} cycle ${k} (${c.mnemonic}): extra`);
      assert.deepEqual([...mine.elements].sort(), [...hand.elements].sort(), `${label} cycle ${k} (${c.mnemonic}): blocks`);
      if (extra.length) differing++;
      cycles++;
      if (d.step() !== 'step') break;
    }
  }
  assert.ok(cycles > 10000, `${cycles} cycles`);
  assert.ok(differing > 0); // bus_c: the first difference named above
});

test('an edited design: the rebuilt jalr multiplexer\'s connections light for jalr (rs1) and for a taken branch (pc), and for neither otherwise', () => {
  const start = run(DESIGN, { type: 'remove-component', id: 'tm' }, { type: 'remove-control', id: 'main_decoder', name: 'TargetSrc' }, { type: 'remove-net', name: 'TargetSrc' });
  const built = run(start, { type: 'add-component', id: 'tm', componentType: 'mux', params: { width: 32, inputs: 2 } },
    { type: 'connect', id: 'tm', port: 'in0', net: 'pc' }, { type: 'connect', id: 'tm', port: 'in1', net: 'rs1_val' }, { type: 'connect', id: 'tm', port: 'y', net: 'target_base' },
    { type: 'add-control', id: 'main_decoder', name: 'TargetSrc', width: 1, value: 'x', net: 'TargetSrc' }, { type: 'connect', id: 'tm', port: 'sel', net: 'TargetSrc' },
    { type: 'place', id: 'tm', at: [2.75, -2.4] });
  built.hardware.tables.main_decoder.columns.forEach((c, k) => { c.values.TargetSrc = DESIGN.hardware.tables.main_decoder.columns[k].values.TargetSrc; });
  const g = designGeometry(built, LIBRARY, { base: CH06 });
  const pm = designPaths(built, LIBRARY, g.geometry, { elementOf: g.elementOf });
  const wire = (signal) => g.geometry.wires.find((w) => w.id.startsWith('dsw-') && w.signal === signal).id;
  const [PC, RS1, BASE] = [wire('pc'), wire('rs1_val'), wire('target_base')];
  const prog = assemble([{ name: 't.s', text: 'addi x1, x0, 12\njalr x2, 0(x1)\naddi x3, x0, 1\nbeq x0, x0, 8\naddi x4, x0, 1\nadd x5, x1, x1\n' }], { profile: 'ch06' });
  assert.ok(prog.ok);
  const d = new DesignSingleCycle(lower(built, LIBRARY), built); d.load(prog);
  const seen = [];
  for (let k = 0; k < 4; k++) {
    const c = d.evaluate();
    const r = pm.active((n) => d.ev.read(n));
    seen.push([c.mnemonic, [PC, RS1, BASE].filter((x) => r.wires.has(x)), r.elements.has('tm')]);
    d.step();
  }
  assert.deepEqual(seen, [['addi', [], false], ['jalr', [RS1, BASE], true], ['beq', [PC, BASE], true], ['add', [], false]]);
});

test('RV32IM with the look-ahead: a store lights its data path in EX and in MEM, an add in MEM does not, bubbles light nothing past the fetch; the stages part the lit connections', () => {
  const d = designFrom(RV32IM);
  const src = 'addi x1, x0, 8\naddi x2, x0, 7\nnop\nnop\nnop\nsw x2, 0(x1)\nnop\nnop\nnop\nnop\nadd x3, x1, x2\nnop\nnop\nnop\nnop\nebreak\n';
  const prog = assemble([{ name: 't.s', text: src }], { profile: 'rv32im' });
  assert.ok(prog.ok);
  const m = d.create({}); m.load(prog);
  const ids = new Set(RV32I.wires.map((w) => w.id));
  const at = [];
  for (let k = 0; k < 40; k++) {
    const s = m.evaluate().signals;
    const r = d.activePaths(m, RV32I);
    for (const w of r.wires) assert.ok(ids.has(w), w);
    const st = stagesOf(RV32I, r.wires);
    const parts = Object.values(st).flatMap((x) => [...x]);
    assert.equal(parts.length, r.wires.size, 'each lit connection in one group');
    assert.equal(new Set(parts).size, r.wires.size);
    at.push({ ex: Number(s.instr_ex) >>> 0, mem: Number(s.instr_mem ?? 0) >>> 0, wires: r.wires, st });
    const x = m.step();
    if (x === 'halt' || x === 'error') break;
  }
  const SW = 0x0020a023; const ADD = 0x002081b3;
  const exSw = at.findIndex((c) => c.ex === SW);
  const exAdd = at.findIndex((c) => c.ex === ADD);
  assert.ok(exSw > 0 && exAdd > exSw);
  assert.ok(at[exSw].wires.has('rs2_fb'), 'sw in EX: the store data enters the forwarding multiplexer');
  assert.ok(at[exSw + 1].wires.has('sd_sa'), 'sw in MEM: the store data goes to the store alignment');
  assert.ok(!at[exAdd + 1].wires.has('sd_sa'), 'add in MEM: no store data');
  assert.ok(at[exAdd].wires.has('rs2_fb'), 'add in EX reads rs2');
  // the first cycle after reset: every stage but IF holds a bubble
  assert.equal(at[0].ex, 0);
  for (const st of ['EX', 'MEM', 'WB']) assert.deepEqual([...at[0].st[st]].filter((x) => /^(rs|fa|fb|bm|alu|exm|xm|sd|rm)/.test(x)), [], `cycle 0, ${st}`);
  assert.ok(at[0].wires.size < at[exSw].wires.size);
});

test('valuesAhead leaves the evaluator as it was', () => {
  const d = designFrom(RV32IM);
  const m = d.create({});
  m.load(assemble([{ name: 't.s', text: 'addi x1, x0, 3\naddi x1, x1, 1\nebreak\n' }], { profile: 'rv32im' }));
  m.step();
  const before = m.ev.snapshot();
  const names = RV32IM.hardware.nets.map((n) => n.name);
  const v = valuesAhead(m.ev, names, 6);
  assert.equal(v.length, 7);
  assert.deepEqual(m.ev.snapshot(), before);
  assert.equal(Number(v[0]('pc_if')), Number(m.ev.read('pc_if')));
  assert.equal(Number(v[1]('pc_if')), Number(m.ev.read('pc_if')) + 4);
});
