// hdl-label-boxes.test.mjs -- the texts of the generated drawings (DS-4 follow-up, roadmap §9.6 step 7 "Not verified": a stub's name
// touched a pin name of the single-cycle processor's result multiplexer when a new multiplexer was left where the editor adds it):
// src/hdl/label-boxes.js estimates where each text stands, and src/hdl/design-geometry.js sets a stub's name where it keeps a gap
// from every other text and stays out of the blocks. The widths are estimates (0.6 em per character in the code face), not the
// browser's own measure; a browser check of the same cases is in tools/hdl-ds4-smoke.mjs.
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { textBox, labelBoxes, textCollisions, signalBox, collide, TEXT_GAP, SCALE } from '../src/hdl/label-boxes.js';
import { descriptor as riscv } from '../src/arch/riscv/index.js';
import { createKit } from '../src/arch/riscv/design-kit.js';
import { createKit as createSap1Kit } from '../src/arch/sap-1/design-kit.js';
import { DesignWorkspace } from '../src/shell/design-workspace.js';
import { parseExercise } from '../src/core/exercise.js';
import { ADD_GAP } from '../src/ui/design-graph-editor.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASE = pathToFileURL(`${ROOT}${ROOT.endsWith('/') || ROOT.endsWith('\\') ? '' : '/'}`);
globalThis.fetch = async (u) => {
  const text = readFileSync(fileURLToPath(u), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
};
const EX = parseExercise(JSON.parse(readFileSync(join(ROOT, 'content/designs/exercises/add-jalr-path.json'), 'utf8')));
const entry = { ...riscv.designs.files.find((f) => f.id === 'riscv-single'), load: () => createKit(BASE, 'riscv-single') };
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) }; };
const round = (v) => +(Math.round(v / 0.05) * 0.05).toFixed(2);

/** The texts the drawing generator set (new symbols' pin names, the stubs' names) that run into another text or come closer than the gap. */
function generatedCollisions(geom, newComponents) {
  const generated = (x) => (x.kind === 'pin' && newComponents.has(x.owner)) || (x.kind === 'wire' && String(x.owner).startsWith('dsw-'))
    || (x.kind === 'control' && geom.control.some((c) => c.signal === x.owner && !c.text && newComponents.has(`ctl:${x.owner}`)));
  return textCollisions(geom).filter((c) => generated(c.a) || generated(c.b)).map((c) => `${c.a.kind} ${c.a.owner} "${c.a.text}" x ${c.b.kind} ${c.b.owner} "${c.b.text}"`);
}

/** The add-jalr-path fix with the new multiplexer at `at` (or where the editor adds it, `gap` cm right of the drawing): its drawing. */
async function jalrFix(at = null, gap = ADD_GAP) {
  const ws = await DesignWorkspace.create(entry, { storage: memory(), fileKind: riscv.designs.fileKind });
  ws.setDesign(ws.fromOverlay(EX.design).design);
  if (!at) { // design-graph-editor.js addForm: the box of the wires' points and the elements' centres
    const g = ws.kit.graph(ws.design).drawing.geometry;
    const P = [...g.wires.flatMap((w) => w.points), ...g.elements.map((e) => e.at)];
    const xs = P.map((p) => p[0]); const ys = P.map((p) => p[1]);
    at = [round(Math.max(...xs) + gap), round((Math.min(...ys) + Math.max(...ys)) / 2)];
  }
  for (const op of [
    { type: 'add-component', id: 'base_mux', componentType: 'mux', params: { width: 32, inputs: 2 }, at },
    { type: 'connect', id: 'base_mux', port: 'in0', net: 'pc' }, { type: 'connect', id: 'base_mux', port: 'in1', net: 'rs1_val' },
    { type: 'connect', id: 'base_mux', port: 'y', net: 'adder_base', create: true }, { type: 'connect', id: 'tadd', port: 'a', net: 'adder_base' },
    { type: 'add-control', id: 'main_decoder', name: 'BaseSel', width: 1, value: 'x', net: 'BaseSel' }, { type: 'connect', id: 'base_mux', port: 'sel', net: 'BaseSel' },
  ]) assert.deepEqual(ws.edit(op), { ok: true }, JSON.stringify(op));
  return ws.kit.graph(ws.design).drawing;
}

test('textBox: the anchor puts the text after, before, above or below the point, with the separation, as datapath.js textAt', () => {
  const f = { size: 10, em: 0.6 }; // 6 px a character
  assert.deepEqual(textBox('abcd', 1, 0, 'west', 2, f), [SCALE + 2, -5, SCALE + 26, 5]);
  assert.deepEqual(textBox('abcd', 1, 0, 'east', 2, f), [SCALE - 26, -5, SCALE - 2, 5]);
  assert.deepEqual(textBox('ab', 0, 1, 'south', 2, f), [-6, -SCALE - 12, 6, -SCALE - 2]);
  assert.deepEqual(textBox('ab', 0, 1, 'north west', 2, f), [2, -SCALE + 2, 14, -SCALE + 12]);
  assert.equal(textBox('a\nbcd', 0, 0, 'center', 0, f)[2] - textBox('a\nbcd', 0, 0, 'center', 0, f)[0], 18); // the longest line
  assert.ok(collide([0, 0, 10, 10], [11, 0, 20, 10], -TEXT_GAP), 'a gap of 1 px is too small');
  assert.ok(!collide([0, 0, 10, 10], [13, 0, 20, 10], -TEXT_GAP));
});

test('labelBoxes: every text of the shipped single-cycle drawing has a box (pin names, wire names, free labels, control names, block names)', async () => {
  const kit = await createKit(BASE, 'riscv-single');
  const g = kit.graph(await kit.shipped()).drawing.geometry;
  const boxes = labelBoxes(g);
  const kinds = new Set(boxes.map((b) => b.kind));
  for (const k of ['pin', 'label', 'control', 'element']) assert.ok(kinds.has(k), k);
  assert.ok(boxes.every((b) => b.box.every(Number.isFinite) && b.box[2] > b.box[0] && b.box[3] > b.box[1]));
});

test('add-jalr-path: the multiplexer where the editor adds it (and where it added it before, 1.5 cm right): no generated text runs into another', async () => {
  for (const gap of [ADD_GAP, 1.5]) {
    const d = await jalrFix(null, gap);
    assert.ok(d.stubs.length >= 3, `gap ${gap}: the connections are named stubs (${d.stubs.length})`);
    assert.deepEqual(generatedCollisions(d.geometry, new Set(['base_mux', 'ctl:BaseSel'])), [], `gap ${gap}`);
  }
});

test('add-jalr-path at 1.5 cm: the name rs1_val, set beyond its stub as before, would touch the result multiplexer\'s pin names; it stands elsewhere now', async () => {
  const d = await jalrFix(null, 1.5);
  const w = d.geometry.wires.find((x) => x.id.startsWith('dsw-rs1_val'));
  const lab = w.labels[0];
  const rm = labelBoxes(d.geometry).filter((b) => b.kind === 'pin' && b.owner === 'rm');
  // the earlier place: the full stub (0.5 cm) and the name beyond its end
  const pin = w.points.at(-1);
  const old = signalBox('rs1_val', [pin[0] - 0.5, pin[1]], 'east');
  assert.ok(rm.some((b) => collide(old, b.box, -TEXT_GAP)), 'the earlier place touched a pin name of rm');
  const now = signalBox('rs1_val', lab.at, lab.anchor ?? { left: 'east', right: 'west', above: 'south', below: 'north' }[lab.place]);
  assert.ok(!rm.some((b) => collide(now, b.box, -TEXT_GAP)), JSON.stringify(lab));
});

test('a stub\'s name that is clear beyond its end stays there: the shipped designs\' drawings keep their stubs as they were', async () => {
  const d = await jalrFix(null, 4); // far from everything
  for (const w of d.geometry.wires.filter((x) => x.id.startsWith('dsw-'))) for (const l of w.labels) assert.ok(l.place && !l.anchor, JSON.stringify(l));
  for (const c of d.geometry.control.filter((x) => x.signal === 'BaseSel')) assert.ok(c.place && !c.anchor, JSON.stringify(c));
});

test('SAP-1: the shipped drawing, and a unit added again away from its place (drawn by its symbol, with stubs): no generated text runs into another', async () => {
  const kit = await createSap1Kit(BASE);
  const shipped = JSON.parse(readFileSync(join(ROOT, 'content/sap-1/designs/sap1.json'), 'utf8'));
  assert.deepEqual(generatedCollisions(kit.graph(shipped).drawing.geometry, new Set()), []);
  for (const id of ['out', 'b', 'mar']) {
    const c = shipped.hardware.components.find((x) => x.id === id);
    let d = kit.edit(shipped, { type: 'remove-component', id });
    d = kit.edit(d, { type: 'add-component', id: `${id}2`, componentType: c.type, params: c.params, at: [30, -2] });
    for (const [port, net] of Object.entries(c.connect)) d = kit.edit(d, { type: 'connect', id: `${id}2`, port, net, create: true }); // removing the unit removed the net it drove
    const g = kit.graph(d).drawing;
    assert.ok(g.stubs.length > 0, `${id}: stubs`);
    assert.deepEqual(generatedCollisions(g.geometry, new Set([`${id}2`])), [], id);
  }
});
