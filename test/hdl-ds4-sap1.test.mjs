// hdl-ds4-sap1.test.mjs -- SAP-1 in the design workspace (HDL Design Studio roadmap §9.6 steps 5 and 6, decisions D1, D2, D4): the descriptor's
// design entry, the kit (the control matrix as a table, the datapath editor's drawing from the design's own layout), Check design against the
// bus model on the templates, and the exit criterion's SAP-1 part: the exercise build-sap1 starts from the W bus, the memory and the control
// only (an incomplete design, opened with its errors and not checkable), and a student who adds the thirteen units and their connections
// through the workspace's own operations gets a design that passes Check design; plausible mistakes fail. Simulation only.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { descriptor as sap1 } from '../src/arch/sap-1/index.js';
import { validateDescriptor } from '../src/arch/contract.js';
import { createKit } from '../src/arch/sap-1/design-kit.js';
import { checkDesign } from '../src/arch/sap-1/design-check.js';
import { parseExercise } from '../src/arch/sap-1/exercise.js';
import { DesignWorkspace } from '../src/shell/design-workspace.js';
import { serialiseDesign } from '../src/hdl/design.js';
import { buildFiles, TAKEN_OUT } from '../tools/make-sap1-exercise.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
globalThis.fetch = async (u) => {
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
};
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const SHIPPED = read('content/sap-1/designs/sap1.json');
const FILE = read('content/sap-1/design-exercises/build-sap1.json');
const EX = parseExercise(FILE);
const entry = { ...sap1.designs.files[0] };
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const open = () => DesignWorkspace.create(entry, { storage: memory(), fileKind: sap1.designs.fileKind });

async function started() {
  const ws = await open();
  const r = ws.fromOverlay(EX.design);
  assert.equal(r.ok, true, JSON.stringify(r));
  ws.setDesign(r.design);
  return ws;
}

/** The student's work: each taken-out unit added where the shipped layout has it, and each of its ports connected; `mistake` changes one. */
function build(ws, mistake = null) {
  for (const id of TAKEN_OUT) {
    const c = structuredClone(SHIPPED.hardware.components.find((x) => x.id === id));
    if (mistake === 'opcode-bits' && id === 'ir_op') c.params.lsb = 0;
    const tables = c.type === 'alu' ? { alu_ops: SHIPPED.hardware.tables.alu_ops } : undefined;
    const r = ws.edit({ type: 'add-component', id, componentType: c.type, params: c.params, ...(tables ? { tables } : {}), at: SHIPPED.layout.placed[id].at });
    assert.deepEqual(r, { ok: true }, `add ${id}: ${r.message}`);
  }
  for (const id of TAKEN_OUT) {
    const c = SHIPPED.hardware.components.find((x) => x.id === id);
    for (const [port, net] of Object.entries(c.connect)) {
      let n = net;
      if (mistake === 'a-b-loads' && id === 'a' && port === 'en') n = 'Lb';
      if (mistake === 'a-b-loads' && id === 'b' && port === 'en') n = 'La';
      const r = ws.edit({ type: 'connect', id, port, net: n, create: true });
      assert.deepEqual(r, { ok: true }, `connect ${id}.${port} to ${n}: ${r.message}`);
    }
  }
}

test('the descriptor is valid with its design entry on the bus view, and Check design; the exercise file is what the generator writes', () => {
  assert.deepEqual(validateDescriptor(sap1), []);
  assert.deepEqual(sap1.designs.files.map((f) => [f.id, f.view, f.profile]), [['sap1', 'bus', 'sap1']]);
  assert.equal(typeof sap1.exercises.checkDesign, 'function');
  assert.deepEqual(buildFiles()['build-sap1.json'], FILE);
  assert.deepEqual(read('content/sap-1/design-exercises/index.json'), buildFiles()['index.json']);
});

test('the kit: the shipped design has no problem; the control matrix is one editable table; a cell edit and a datapath edit are pure; the drawing places everything', async () => {
  const kit = await createKit();
  const d = await kit.shipped();
  assert.deepEqual(kit.validate(d), []);
  const [t] = kit.tables(d);
  assert.equal(t.id, 'control');
  assert.equal(t.items.length, SHIPPED.hardware.tables.control.length);
  assert.ok(t.fields.some((f) => f.key === 'La' && f.kind === 'bits' && f.width === 1));
  const e = kit.edit(d, { type: 'set', table: 'control', item: 0, field: 'Lm', value: '0' });
  assert.equal(e.hardware.tables.control[0].Lm, '0');
  assert.equal(d.hardware.tables.control[0].Lm, '1', 'the input is not changed');
  assert.throws(() => kit.edit(d, { type: 'set', table: 'control', item: 0, field: 'T', value: '01' }));
  const g = kit.graph(d);
  assert.deepEqual(g.drawing.autoPlaced, []);
  // drawn over the bus view's own drawing (design-drawing.js): its eleven units locked, the parts inside them listed but not drawn
  assert.deepEqual([...g.locked].sort(), ['a', 'alu', 'b', 'control', 'ir', 'mar', 'out', 'pc', 'ram', 'ring', 'run_g', 'w_bus']);
  assert.equal(g.undrawn.length, 13);
  assert.deepEqual(g.drawing.hidden, { elements: [], wires: [], control: [] });
  assert.deepEqual(g.drawing.stubs, []);
  assert.ok(g.palette.some((p) => p.key === 'addsub' && p.tables?.alu_ops));
  assert.ok(g.palette.some((p) => p.type === 'bus'));
  const missing = kit.validate(kit.edit(d, { type: 'rename-net', name: 'A', to: 'acc' }));
  assert.ok(missing.some((p) => p.code === 'missing-net' && p.net === 'A'));
});

test('Check design with no exercise: the shipped design agrees with the bus model on every template; a wrong control cell is found', async () => {
  const kit = await createKit();
  const d = await kit.shipped();
  const r = await checkDesign(d, null);
  assert.equal(r.checkable, true);
  assert.equal(r.ok, true, JSON.stringify(r.programs.filter((p) => !p.pass).map((p) => [p.name, p.summary])));
  assert.ok(r.programs.length >= 4);
  const row = d.hardware.tables.control.findIndex((x) => x.La === '1' && x.op !== 'xxxx' && x.Eu === '1'); // ADD's T6: A takes the sum
  assert.ok(row >= 0);
  const bad = kit.edit(d, { type: 'set', table: 'control', item: row, field: 'La', value: '0' });
  assert.equal((await checkDesign(bad, null)).ok, false);
});

test('build-sap1: the starting design keeps the bus, the memory and the control, has errors by intent, opens, and is not checkable', async () => {
  const ws = await started();
  const ids = ws.design.hardware.components.map((c) => c.id);
  for (const id of ['w_bus', 'ram', 'control']) assert.ok(ids.includes(id), id);
  for (const id of TAKEN_OUT) assert.ok(!ids.includes(id), id);
  assert.ok(ws.problems.some((p) => p.severity === 'error'));
  const r = await checkDesign(ws.design, EX);
  assert.equal(r.checkable, false);
});

test('the drawing over the bus view (design-drawing.js): the exercise start shows the bus, the memory, the controller and the clock; a unit built again under its name and type takes its place; one of another type is drawn by its symbol', async () => {
  const ws = await started();
  const kit = await createKit();
  const g = kit.graph(ws.design);
  assert.deepEqual(g.drawing.geometry.elements.map((e) => e.id).sort(), ['BUS', 'CLKG', 'CTRL', 'RAM']);
  assert.deepEqual(g.drawing.hidden.elements, ['A', 'ALU', 'B', 'IR', 'MAR', 'OUT', 'PC']);
  // the clock lines (fixed) to the hidden units go with them; those between the clock and the controller stay
  const wires = g.drawing.geometry.wires.map((w) => w.id);
  assert.ok(wires.includes('sb-clk.CLK.CTRL') && !wires.some((id) => /^sb-clk\.CLK\.(IR|A|B|OUT)$/.test(id)), wires.join(' '));
  const pc = SHIPPED.hardware.components.find((c) => c.id === 'pc');
  const back = kit.edit(ws.design, { type: 'add-component', id: 'pc', componentType: pc.type, params: pc.params, at: [30, 0] });
  const h = kit.graph(back);
  assert.equal(h.drawing.elementOf.pc, 'PC');
  assert.ok(h.locked.includes('pc'));
  const other = kit.edit(ws.design, { type: 'add-component', id: 'pc', componentType: 'adder', params: { width: 4 }, at: [30, 0] });
  const k = kit.graph(other);
  assert.notEqual(k.drawing.elementOf.pc, 'PC');
  assert.ok(!k.locked.includes('pc'));
});

test('build-sap1: the thirteen units added and connected through the workspace pass Check design, and the hardware equals the shipped design but for order', async () => {
  const ws = await started();
  build(ws);
  assert.deepEqual(ws.problems.filter((p) => p.severity === 'error'), []);
  const r = await checkDesign(ws.design, EX);
  assert.equal(r.ok, true, JSON.stringify(r.programs.map((p) => [p.name, p.summary])));
  const norm = (d) => { const x = structuredClone(d.hardware); x.components.sort((a, b) => (a.id < b.id ? -1 : 1)); x.nets.sort((a, b) => (a.name < b.name ? -1 : 1)); return serialiseDesign(x); };
  assert.equal(norm(ws.design), norm(SHIPPED));
});

for (const mistake of ['a-b-loads', 'opcode-bits']) {
  test(`build-sap1: a plausible mistake fails Check design: ${mistake}`, async () => {
    const ws = await started();
    build(ws, mistake);
    const r = await checkDesign(ws.design, EX);
    assert.equal(r.checkable, true);
    assert.equal(r.ok, false, mistake);
  });
}

test('waveforms and VCD while the design runs (DS-4 follow-up): the export model is the design runner, equal to the bus model on the shipped design, different on a faulty one', async () => {
  const { exportModel } = await import('../src/arch/sap-1/ui/bus-view.js');
  const { designFrom } = await import('../src/arch/sap-1/design-sap1.js');
  const { recordFrames } = await import('../src/shell/vcd.js');
  const { assemble } = await import('../src/arch/sap-1/language.js');
  const { DEFAULT_SOURCE } = await import('../src/arch/sap-1/index.js');
  const p = assemble([{ name: 'm.asm', text: DEFAULT_SOURCE }]);
  const bus = recordFrames(exportModel(p), 1000);
  const shipped = designFrom(SHIPPED);
  const made = [];
  const des = recordFrames(exportModel(p, (q) => { const m = shipped.create(q); made.push(m); return m; }), 1000);
  assert.equal(made.length, 1, 'the design runner made the export model');
  assert.equal(made[0].constructor.name, 'DesignSap1');
  assert.equal(des.stop, 'halt');
  assert.deepEqual(des.frames, bus.frames);
  // the A and B load enables swapped: the frames differ from the bus model's, so they are the design's own
  const bad = structuredClone(SHIPPED);
  const a = bad.hardware.components.find((c) => c.id === 'a'); const b = bad.hardware.components.find((c) => c.id === 'b');
  [a.connect.en, b.connect.en] = [b.connect.en, a.connect.en];
  const wrong = recordFrames(exportModel(p, (q) => designFrom(bad).create(q)), 1000);
  assert.notDeepEqual(wrong.frames, bus.frames);
});
