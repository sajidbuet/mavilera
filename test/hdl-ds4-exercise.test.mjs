// hdl-ds4-exercise.test.mjs -- the RISC-V part of DS-4's exit criterion (HDL Design Studio roadmap §9.6 step 6, decision D3; WS-F-156 tier 2):
// the exercise add-jalr-path is a single-cycle design without the target multiplexer and its control column (carried as datapath
// operations on the standard design); its starting design is valid and runs, and fails Check design; the standard design passes; a fix
// made through the design workspace's own operations (a multiplexer, its connections, the target adder's new input, a control column and its
// value for jalr) passes; plausible mistakes fail. Simulation only: Check design compares with the instruction-level simulator.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { DesignWorkspace } from '../src/shell/design-workspace.js';
import { parseExercise } from '../src/core/exercise.js';
import { checkExerciseDesign } from '../src/arch/riscv/design-check.js';
import { buildFiles } from '../tools/make-design-exercise.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => {
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text) };
};
const FILE = JSON.parse(readFileSync(join(ROOT, 'content/designs/exercises/add-jalr-path.json'), 'utf8'));
const EX = parseExercise(FILE);
const entry = { ...riscv.designs.files.find((f) => f.id === 'riscv-single'), load: () => createKit(BASE, 'riscv-single') };
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };

/** A workspace holding the exercise's starting design. */
async function started() {
  const ws = await DesignWorkspace.create(entry, { storage: memory(), fileKind: riscv.designs.fileKind });
  const r = ws.fromOverlay(EX.design);
  assert.ok(r.ok, JSON.stringify(r));
  ws.setDesign(r.design);
  return ws;
}
const jalrColumn = (ws) => ws.kit.tables(ws.design).find((t) => t.id === 'main_decoder').items.findIndex((i) => i.cells.class === 'jalr');
const check = async (design) => checkExerciseDesign(design, EX);

/** The student's work, step by step, as the editor sends it; `mistake` changes one step. */
async function fix(ws, mistake = null) {
  const ops = [
    { type: 'add-component', id: 'base_mux', componentType: 'mux', params: { width: 32, inputs: 2 }, at: [2.75, -2.4] },
    { type: 'connect', id: 'base_mux', port: 'in0', net: mistake === 'swapped' ? 'rs1_val' : 'pc' },
    { type: 'connect', id: 'base_mux', port: 'in1', net: mistake === 'swapped' ? 'pc' : 'rs1_val' },
    { type: 'connect', id: 'base_mux', port: 'y', net: 'adder_base', create: true },
    ...(mistake === 'adder-not-fed' ? [] : [{ type: 'connect', id: 'tadd', port: 'a', net: 'adder_base' }]),
    { type: 'add-control', id: 'main_decoder', name: 'BaseSel', width: 1, value: 'x', net: 'BaseSel' },
    { type: 'connect', id: 'base_mux', port: 'sel', net: 'BaseSel' },
  ];
  for (const op of ops) assert.deepEqual(ws.edit(op), { ok: true }, JSON.stringify(op));
  const cls = ['branch', 'jal', 'auipc'];
  const items = ws.kit.tables(ws.design).find((t) => t.id === 'main_decoder').items;
  for (const [k, it] of items.entries()) {
    if (cls.includes(it.cells.class)) assert.deepEqual(ws.edit({ type: 'set', table: 'main_decoder', item: k, field: 'BaseSel', value: '0' }), { ok: true });
  }
  if (mistake !== 'jalr-left-0') assert.deepEqual(ws.edit({ type: 'set', table: 'main_decoder', item: jalrColumn(ws), field: 'BaseSel', value: '1' }), { ok: true });
}

test('the exercise file is what the generator writes, and carries the operations, no tables', async () => {
  const files = await buildFiles();
  assert.deepEqual(files['add-jalr-path.json'], FILE);
  assert.deepEqual(Object.keys(EX.design).sort(), ['base', 'ops']);
  assert.ok(files['index.json'].exercises.some((e) => e.id === 'add-jalr-path' && e.base === 'riscv-single'));
});

test('the starting design is valid and runs (no error), has no target multiplexer, and fails Check design on both programs', async () => {
  const ws = await started();
  assert.deepEqual(ws.problems.filter((p) => p.severity === 'error'), []);
  assert.equal(ws.design.hardware.components.some((c) => c.id === 'tm'), false);
  const r = await check(ws.design);
  assert.equal(r.checkable, true);
  assert.equal(r.ok, false);
  assert.deepEqual(r.programs.map((p) => p.pass), [false, false]);
});

test('the standard design passes Check design', async () => {
  const kit = await createKit(BASE, 'riscv-single');
  const r = await check(await kit.shipped());
  assert.equal(r.ok, true, JSON.stringify(r.programs.map((p) => p.summary)));
});

test('the fix made through the workspace\'s operations passes; Undo takes it back to the starting design', async () => {
  const ws = await started();
  const startText = ws.kit.serialise(ws.design);
  await fix(ws);
  assert.deepEqual(ws.problems.filter((p) => p.severity === 'error'), []);
  const r = await check(ws.design);
  assert.equal(r.ok, true, JSON.stringify(r.programs.map((p) => p.summary)));
  while (ws.kit.serialise(ws.design) !== startText && ws.undo());
  assert.equal(ws.kit.serialise(ws.design), startText);
});

for (const mistake of ['swapped', 'jalr-left-0', 'adder-not-fed']) {
  test(`a plausible mistake fails Check design: ${mistake}`, async () => {
    const ws = await started();
    await fix(ws, mistake);
    const r = await check(ws.design);
    assert.equal(r.ok, false, mistake);
  });
}
